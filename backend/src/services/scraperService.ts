import { createRequire } from 'module';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const require = createRequire(import.meta.url);
const puppeteer = require('puppeteer-extra');
const StealthPlugin = require('puppeteer-extra-plugin-stealth');
import { loadFacebookCookies } from '../models/Settings.js';

puppeteer.use(StealthPlugin());

// Chrome downloaded into the project during the deploy build (for example on Heroku).
// Puppeteer looks in PUPPETEER_CACHE_DIR or the home cache if this is not set.
const bundledChromeCache = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../.cache/puppeteer');
if (!process.env.PUPPETEER_CACHE_DIR && fs.existsSync(bundledChromeCache)) {
  process.env.PUPPETEER_CACHE_DIR = bundledChromeCache;
}

const TARGET_POSTS = 15;

interface StoryTime {
  text: string;
  creationTime: number;
  postId: string;
  pfbid?: string;
}

interface ScrapedPost {
  text: string;
  timePosted: string;
  hrefs: string[];
}

// Walk through a JSON object and collect every story that has a post_id and a creation_time.
function collectStoryTimes(value: any, out: StoryTime[]) {
  if (!value || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    for (const item of value) collectStoryTimes(item, out);
    return;
  }
  if (value.post_id && typeof value.creation_time === 'number') {
    const text = value.message?.text || value.comet_sections?.content?.story?.message?.text || '';
    const permalink = value.permalink_url || value.url || '';
    const pfbidMatch = typeof permalink === 'string' ? permalink.match(/pfbid[0-9A-Za-z]+/) : null;
    out.push({
      text: typeof text === 'string' ? text : '',
      creationTime: value.creation_time,
      postId: String(value.post_id),
      pfbid: pfbidMatch ? pfbidMatch[0] : undefined,
    });
  }
  for (const key of Object.keys(value)) {
    collectStoryTimes(value[key], out);
  }
}

// Compare post text without emoji, spaces or punctuation so the DOM text can be matched to the story data.
function normalizeTextKey(text: string): string {
  return text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '').slice(0, 100);
}

function resolveCreationTime(postText: string, hrefs: string[], storyTimes: StoryTime[]): number | undefined {
  // First try the post links in the post box (they contain the pfbid or the post id).
  const pfbidTokens = new Set<string>();
  const numericIds = new Set<string>();
  for (const href of hrefs) {
    for (const token of href.match(/pfbid[0-9A-Za-z]+/g) || []) pfbidTokens.add(token);
    for (const match of href.matchAll(/(?:story_fbid=|\/posts\/|fbid=|pcb\.)(\d{8,})/g)) numericIds.add(match[1]);
  }
  for (const story of storyTimes) {
    if (story.pfbid && pfbidTokens.has(story.pfbid)) return story.creationTime;
    if (numericIds.has(story.postId)) return story.creationTime;
  }
  return findPostCreationTime(postText, storyTimes);
}

function findPostCreationTime(postText: string, storyTimes: StoryTime[]): number | undefined {
  const key = normalizeTextKey(postText);
  if (key.length < 10) return undefined;

  let prefixMatch: number | undefined;
  for (const story of storyTimes) {
    const storyKey = normalizeTextKey(story.text);
    if (storyKey.length < 10) continue;
    if (storyKey === key) return story.creationTime;

    // Compare at a few prefix lengths so a post cut off by "… See more" still matches.
    let matched = storyKey.startsWith(key) || key.startsWith(storyKey);
    if (!matched) {
      for (const len of [100, 60, 40, 25]) {
        if (key.length < len || storyKey.length < len) continue;
        if (key.slice(0, len) === storyKey.slice(0, len)) {
          matched = true;
          break;
        }
      }
    }
    if (matched && prefixMatch === undefined) {
      prefixMatch = story.creationTime;
    }
  }
  return prefixMatch;
}

export async function scrapeFacebookPage(urlOrPageName: string): Promise<any[]> {
  const url = urlOrPageName.includes('facebook.com') ? urlOrPageName : `https://www.facebook.com/${urlOrPageName}`;

  console.log(`Starting headless browser for: ${url}`);
  const browser = await puppeteer.launch({
    headless: true,
    // Use this when Chrome is installed by the system (for example on an Oracle ARM VM).
    executablePath: process.env.PUPPETEER_EXECUTABLE_PATH || undefined,
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-notifications', '--disable-dev-shm-usage', '--disable-gpu'],
  });

  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1280, height: 2000 });

    // Load cookies from Neon first, then from the FACEBOOK_COOKIES env var
    const cookieData = await loadFacebookCookies();
    if (cookieData) {
      const sourceLabel = cookieData.source === 'neon' ? 'Neon app_settings' : 'FACEBOOK_COOKIES env var';
      try {
        console.log(`Injecting Facebook cookies from ${sourceLabel}...`);
        await page.setCookie(...cookieData.cookies);
      } catch (e: any) {
        console.error(`Failed to inject cookies from ${sourceLabel}:`, e.message);
      }
    } else {
      console.warn('⚠️ No valid FACEBOOK_COOKIES found in Neon or env. Facebook will likely block this request.');
    }

    // The time shown on the page is often missing or garbled, but Facebook's own
    // feed data still carries each story's creation_time. Capture it from the
    // GraphQL responses while the page loads and scrolls.
    const storyTimes: StoryTime[] = [];
    const pendingResponses: Promise<void>[] = [];
    page.on('response', (response: any) => {
      const responseUrl = response.url();
      if (!responseUrl.includes('/api/graphql') || response.status() !== 200) return;
      pendingResponses.push((async () => {
        try {
          const body = await response.text();
          if (!body.includes('creation_time')) return;
          // Facebook streams several JSON objects in one response, one per line.
          for (const line of body.split(/\r?\n/)) {
            const trimmed = line.trim();
            if (!trimmed.startsWith('{')) continue;
            try {
              collectStoryTimes(JSON.parse(trimmed), storyTimes);
            } catch { /* partial JSON line, skip */ }
          }
        } catch { /* response body not available */ }
      })());
    });

    console.log('Navigating to Facebook...');
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 }).catch((e: any) => console.log('Timeout caught, continuing...', e.message));

    console.log('Waiting for initial page load...');
    await new Promise(r => setTimeout(r, 5000));
    
    // Wait for at least one post wrapper to appear before we start scrolling, otherwise we might just be scrolling a loading screen or a login wall
    const foundPosts = await page.waitForSelector('div[aria-posinset], div[role="article"]', { timeout: 10000 })
        .then(() => true)
        .catch(() => false);

    if (!foundPosts) {
      const loginWall = await page.evaluate(() => {
        const hasLoginForm = !!document.querySelector('input[name="email"], input[name="pass"], form[action*="login"]');
        const bodyText = (document.body?.innerText || '').toLowerCase();
        return hasLoginForm || location.pathname.includes('/login') || bodyText.includes('log in to facebook') || bodyText.includes('you must log in');
      }).catch(() => false);

      try {
        await page.screenshot({ path: 'facebook_debug.png', fullPage: false });
        fs.writeFileSync('debug_html.html', await page.content());
      } catch { /* ignore debug save error */ }

      if (loginWall) {
        throw new Error('Facebook login wall found. The FACEBOOK_COOKIES session is expired or invalid. Get new cookies and save them with `npm run set:cookies -- cookies.json` (or update the FACEBOOK_COOKIES env var).');
      }
      console.log('⚠️ Warning: No posts found after 15s. Facebook might be blocking us with a login wall or captcha. Check facebook_debug.png!');
    }

    // Facebook lazy-unloads old posts as you scroll, so we must extract DURING each scroll
    const allPosts: ScrapedPost[] = [];
    const MAX_SCROLLS = 50;

    for (let i = 0; i < MAX_SCROLLS; i++) {
      // Click any "See more" buttons currently visible
      await page.evaluate(() => {
        document.querySelectorAll('div[role="button"], span, a').forEach((el: any) => {
          const t = el.textContent?.trim().toLowerCase();
          if (t === 'see more' || t === '…see more' || t === '… see more' || t === 'see more…') {
            el.click();
          }
        });
      });
      await new Promise(r => setTimeout(r, 1000)); // Give it a second to expand the text

      // Extract post body and time
      const currentPosts: ScrapedPost[] = await page.evaluate(() => {
        // Find all posts on the page, avoiding reliance on a specific feed container
        let postWrappers = Array.from(document.querySelectorAll('div[aria-posinset]'));
        if (postWrappers.length === 0) {
            postWrappers = Array.from(document.querySelectorAll('div[role="article"]'));
        }

        // Filter out comments (which are nested inside the main post articles)
        postWrappers = postWrappers.filter(wrapper => {
            let parent = wrapper.parentElement;
            while (parent) {
                if (parent.getAttribute('role') === 'article' || parent.hasAttribute('aria-posinset')) {
                    return false; // It's a nested comment, skip it
                }
                parent = parent.parentElement;
            }
            return true;
        });

        const results: { text: string, timePosted: string, hrefs: string[] }[] = [];

        postWrappers.forEach(wrapper => {
          // Skip if we already extracted this post in a previous scroll
          if (wrapper.getAttribute('data-extracted') === 'true') {
            return;
          }

          let text = "";
          
          // Strategy 1: Look for the dedicated message container (most reliable for text posts)
          const messageDiv = wrapper.querySelector('div[data-ad-preview="message"]');
          if (messageDiv) {
            text = (messageDiv as HTMLElement).innerText?.trim() || "";
          } 
          // Strategy 2: Fallback for Photo/Shared posts that don't use the standard message container
          else {
            const rawText = (wrapper as HTMLElement).innerText || "";
            const lines = rawText.split('\n').map(l => l.trim()).filter(l => l.length > 0);
            const validLines: string[] = [];
            
            for (let i = 0; i < lines.length; i++) {
                const line = lines[i];
                
                // Ignore standard Facebook UI buttons
                const isJunk = line === 'Like' || line === 'Reply' || line === 'Share' || line === 'Comment' || line === 'Send' || line.includes('See original') || line.includes('Rate this translation') || line.includes('LikeReply');
                
                // Ignore headers, author names, and timestamps that Facebook puts above the post
                const absoluteDateRegex = /^(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|oct|nov|dec)\s+\d+(,\s*\d{4})?(\s*at\s*\d{1,2}:\d{2}\s*[ap]m)?$/i;
                const isHeader = line.includes('Cebu II Electric') || line.includes('Cebeco II') || line === 'Follow' || line.includes('Just now') || line.includes('Yesterday') || /^\d+[mhdwy]$/.test(line) || /^\d+ (hr|min|day)s? ago/.test(line) || absoluteDateRegex.test(line) || line.includes('Shared with Public') || line.includes('Suggested for you');
                
                // Ignore engagement numbers (e.g., 92, 1.2k, 42 Comments, 10 Shares)
                const isEngagement = /^\d+(?:\.\d+)?[km]?(\s*(comments?|shares?|likes?))?$/i.test(line) || /^\d+$/.test(line);

                if (!isJunk && !isHeader && !isEngagement) {
                    validLines.push(line);
                }
            }
            text = validLines.join('\n').trim();
          }

          // Extract the time
          let timePosted = "Unknown";
          // We define robust regexes to extract the time from the text, instead of relying on strict start/end matches
          const timeRegexes = [
              /\b\d+\s*(m|h|d|w|y|min|mins|minute|minutes|hr|hrs|hour|hours|day|days|week|weeks|month|months|year|years)\s*ago\b/i,
              /\byesterday(\s+at\s+\d{1,2}:\d{2}\s*[ap]m)?\b/i,
              /\b(monday|tuesday|wednesday|thursday|friday|saturday|sunday)(\s+at\s+\d{1,2}:\d{2}\s*[ap]m)?\b/i,
              /\bjust now\b/i,
              /\b(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec)\s+([1-9]|[12]\d|3[01])\b(,\s*\d{4}|\s+\d{4})?(\s*at\s*\d{1,2}:\d{2}\s*[ap]m)?/i,
              /\b([1-9]|[12]\d|3[01])\s+(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec)\b(,\s*\d{4}|\s+\d{4})?(\s*at\s*\d{1,2}:\d{2}\s*[ap]m)?/i,
              /(?:^|\s)(\d+[mhdwy])\b/i // matches "45m"
          ];

          // Facebook timestamps are sometimes a link, sometimes a span with aria-label, sometimes just plain text.
          // Skip comment elements so a comment time is never used as the post time.
          const elements = Array.from(wrapper.querySelectorAll('a, span')).filter(el => !el.closest('[aria-label^="Comment by"]'));
          for (const el of elements) {
             const ariaLabel = el.getAttribute('aria-label');
             const inner = (el as HTMLElement).innerText?.trim();
             
             // Check aria-label first, it's often more accurate
             const textToTest = (ariaLabel || inner || "").split('\n')[0].trim();
             if (!textToTest || textToTest.length > 60) continue;
             
             const lower = textToTest.toLowerCase();
             
             for (const regex of timeRegexes) {
                 const match = lower.match(regex);
                 if (match) {
                     let extracted = match[1] && regex.toString().includes('mhdwy') ? match[1] : match[0];
                     timePosted = extracted.trim();
                     timePosted = timePosted.charAt(0).toUpperCase() + timePosted.slice(1);
                     break;
                 }
             }
             if (timePosted !== "Unknown") break;
          }

          // Fallback: If still unknown, scan the raw text lines of the entire wrapper from top to bottom
          if (timePosted === "Unknown") {
              const rawLines = ((wrapper as HTMLElement).innerText || "").split('\n').map(l => l.trim());
              for (const line of rawLines) {
                  const lower = line.toLowerCase();
                  if (lower.length > 60) continue; // Skip long paragraphs to avoid false positives
                  
                  for (const regex of timeRegexes) {
                      const match = lower.match(regex);
                      if (match) {
                          let extracted = match[1] && regex.toString().includes('mhdwy') ? match[1] : match[0];
                          timePosted = extracted.trim();
                          timePosted = timePosted.charAt(0).toUpperCase() + timePosted.slice(1);
                          break;
                      }
                  }
                  if (timePosted !== "Unknown") break;
              }
          }

          
          if (text && text.length > 20) {
            // Normalize text to convert Facebook's special bold/unicode fonts into standard text
            const normalizedText = text.normalize("NFKD").toLowerCase();
            
            console.log("DEBUG POST FOUND:", text.substring(0, 100).replace(/\n/g, ' '));

            // Check if the post contains any of the required keywords
            const isRelevant = normalizedText.includes('power advisory') || 
                               normalizedText.includes('manual load dropping') ||
                               normalizedText.includes('mld') ||
                               normalizedText.includes('power update') ||
                               normalizedText.includes('scheduled power interruption') ||
                               normalizedText.includes('emergency power interruption') ||
                               normalizedText.includes('power interruption') ||
                               normalizedText.includes('grid status');
                               
            if (isRelevant) {
                // Mark it as extracted so we don't process it again on the next scroll tick
                wrapper.setAttribute('data-extracted', 'true');
                const hrefs = Array.from(wrapper.querySelectorAll('a[href]'))
                    .filter(a => !a.closest('[aria-label^="Comment by"]'))
                    .map(a => a.getAttribute('href') || '');
                results.push({ text, timePosted, hrefs });
            } else {
                // Also mark irrelevant posts as extracted so we don't keep checking them
                wrapper.setAttribute('data-extracted', 'true');
            }
          }
        });

        return results;
      });

      // Add posts while checking for text duplicates
      for (const post of currentPosts) {
        const isDuplicate = allPosts.some(p => p.text === post.text);
        if (!isDuplicate) {
          allPosts.push(post);
        }
      }

      console.log(`Scroll ${i + 1}/${MAX_SCROLLS} — collected ${allPosts.length} unique posts so far...`);

      if (allPosts.length >= TARGET_POSTS) {
        console.log(`✅ Reached ${allPosts.length} posts, stopping!`);
        break;
      }

      // Scroll down for next batch
      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
      await new Promise(r => setTimeout(r, 2500));
    }

    // Also read the inline page JSON (the first feed batch is server-rendered).
    try {
      const inlineBlocks: string[] = await page.evaluate(() =>
        Array.from(document.querySelectorAll('script[type="application/json"]'))
          .map((script) => script.textContent || '')
          .filter((text) => text.includes('creation_time'))
      );
      for (const block of inlineBlocks) {
        try {
          collectStoryTimes(JSON.parse(block), storyTimes);
        } catch { /* ignore malformed block */ }
      }
    } catch (e: any) {
      console.log('Could not read inline page JSON:', e.message);
    }

    await Promise.race([
      Promise.allSettled(pendingResponses),
      new Promise((resolve) => setTimeout(resolve, 15000)),
    ]);
    console.log(`Collected ${storyTimes.length} story timestamps from Facebook page data.`);

    console.log('Taking debug screenshot...');
    await page.screenshot({ path: 'facebook_debug.png', fullPage: false });
    const html = await page.content();
    fs.writeFileSync('debug_html.html', html);

    console.log(`Final count: ${allPosts.length} unique posts extracted.`);

    // Map into structured JSON objects
    const structuredPosts = allPosts.slice(0, TARGET_POSTS).map((post) => {
      // Clean up random Facebook junk text that sometimes gets scraped (like "Facebook\nFacebook\n·")
      let cleanText = post.text.replace(/(Facebook\s*)+/gi, '').replace(/^·\s*/, '').trim();
      
      // Create a deterministic ID by hashing the cleaned text. This prevents duplicate insertions on subsequent scrapes.
      const textHash = crypto.createHash('md5').update(cleanText).digest('hex');
      // Use the real creation time from Facebook's feed data when we have it.
      const creationTime = resolveCreationTime(cleanText, post.hrefs || [], storyTimes);
      const timePosted = creationTime !== undefined
        ? new Date(creationTime * 1000).toISOString()
        : post.timePosted;

      return {
        id: `fb_post_${textHash}`,
        source: urlOrPageName,
        timePosted,
        text: cleanText, // Save the cleaned text
        scrapedAt: new Date().toISOString()
      };
    });

    return structuredPosts;
  } catch (error: any) {
    console.error('Error scraping Facebook:', error);
    throw new Error(`Failed to scrape Facebook: ${error.message}`);
  } finally {
    await browser.close();
  }
}
