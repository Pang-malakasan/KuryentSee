import "dotenv/config";
import { initDb, pool } from "../db.js";
import { runScrapeCycle } from "../services/scrapeCycleService.js";

// One-shot job for Render Cron Jobs: scrape, parse with AI, save to Neon, then exit.
async function main() {
  const startedAt = Date.now();
  console.log(`[ScrapeOnce] ${new Date().toISOString()} - Starting scrape run...`);

  await initDb();

  // Scrapes the page, parses with AI, then updates outage statuses.
  const result = await runScrapeCycle();

  const seconds = ((Date.now() - startedAt) / 1000).toFixed(1);

  if (result.scrapeError) {
    console.error(`[ScrapeOnce] Failed after ${seconds}s: ${result.scrapeError}`);
    process.exitCode = 1;
    return;
  }

  console.log(`[ScrapeOnce] Done in ${seconds}s. Posts found: ${result.postsFound}.`);

  if (result.postsFound === 0) {
    console.error(`[ScrapeOnce] No posts found. The cookies may be expired, or Facebook blocked the page.`);
    process.exitCode = 1;
  }

  if (result.aiError) {
    console.error(`[ScrapeOnce] AI parse failed: ${result.aiError}`);
    process.exitCode = 1;
  }
}

main()
  .catch((error: any) => {
    console.error(`[ScrapeOnce] Fatal error:`, error?.message || error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end().catch(() => {});
    process.exit(Number(process.exitCode ?? 0));
  });
