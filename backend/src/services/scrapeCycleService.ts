import { scrapeFacebookPage } from "./scraperService.js";
import { processPostsWithAI } from "./aiParserService.js";
import { recordScrapeRun } from "../models/ScraperStatus.js";

export interface ScrapeCycleResult {
  postsFound: number;
  scrapeError?: string;
  aiError?: string;
}

// One full cycle: scrape the page, save the run status, then parse new posts with AI and save them to Neon.
export async function runScrapeCycle(): Promise<ScrapeCycleResult> {
  const pageId = process.env.FACEBOOK_PAGE_ID || "cebeco2.official";

  let posts: any[];
  try {
    posts = await scrapeFacebookPage(pageId);
  } catch (error: any) {
    const message = error?.message || "Failed to scrape";
    console.error(`[Scrape] Scraper failed:`, message);
    await recordScrapeRun({ postsFound: 0, error: message }).catch((e: any) =>
      console.error("Could not save scraper status:", e.message)
    );
    return { postsFound: 0, scrapeError: message };
  }

  await recordScrapeRun({ postsFound: posts.length }).catch((e: any) =>
    console.error("Could not save scraper status:", e.message)
  );
  console.log(`[Scrape] Successfully scraped ${posts.length} posts for ${pageId}.`);

  try {
    await processPostsWithAI(posts);
  } catch (error: any) {
    console.error(`[Scrape] AI parser failed:`, error.message);
    return { postsFound: posts.length, aiError: error?.message || "AI parser failed" };
  }

  return { postsFound: posts.length };
}
