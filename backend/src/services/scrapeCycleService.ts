import { scrapeFacebookPage } from "./scraperService.js";
import { processPostsWithAI } from "./aiParserService.js";
import { recordScrapeRun } from "../models/ScraperStatus.js";
import { updateOutageStatuses } from "./statusUpdaterService.js";
import { notifyUsersForOutages } from "./pushService.js";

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
    await refreshOutageStatuses();
    return { postsFound: 0, scrapeError: message };
  }

  await recordScrapeRun({ postsFound: posts.length }).catch((e: any) =>
    console.error("Could not save scraper status:", e.message)
  );
  console.log(`[Scrape] Successfully scraped ${posts.length} posts for ${pageId}.`);

  try {
    const { savedOutages } = await processPostsWithAI(posts);
    // Send barangay-only push alerts for newly parsed advisories.
    try {
      await notifyUsersForOutages(savedOutages);
    } catch (error: any) {
      console.error(`[Push] Notification step failed:`, error?.message || error);
    }
  } catch (error: any) {
    console.error(`[Scrape] AI parser failed:`, error.message);
    await refreshOutageStatuses();
    return { postsFound: posts.length, aiError: error?.message || "AI parser failed" };
  }

  await refreshOutageStatuses();
  return { postsFound: posts.length };
}

// Status changes run once per scrape cycle (every 30 minutes) so the Neon free plan
// compute stays asleep between cycles and does not use up its monthly CU-hours.
async function refreshOutageStatuses() {
  try {
    await updateOutageStatuses();
  } catch (error: any) {
    console.error("[Scrape] Status update failed:", error?.message || error);
  }
}
