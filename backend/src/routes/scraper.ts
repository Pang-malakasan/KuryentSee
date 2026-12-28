import { Router, Request, Response } from "express";
import { scrapeFacebookPage } from "../services/scraperService.js";
import { getScraperStatus, recordScrapeRun } from "../models/ScraperStatus.js";

const router = Router();

// GET /api/scraper/status
// Reports if the last scrape worked. If not, the cookies likely need to be updated.
router.get("/status", async (_req: Request, res: Response) => {
  try {
    const status = await getScraperStatus();
    res.json({ success: true, ...status });
  } catch (error: any) {
    res.status(500).json({
      success: false,
      message: error.message || "Failed to read scraper status",
    });
  }
});

// GET /api/scraper/facebook
// Example usage: /api/scraper/facebook?url=https://www.facebook.com/cebeco2.official
router.get("/facebook", async (req: Request, res: Response) => {
  const url = req.query.url as string;

  if (!url) {
    res.status(400).json({ success: false, message: "Missing 'url' query parameter" });
    return;
  }

  let pageName = url;
  if (url.includes("facebook.com/")) {
    pageName = url.split("facebook.com/")[1].replace(/\/$/, "");
  }

  let posts: any[];
  try {
    console.log(`Starting scraper for Page: ${pageName}`);
    posts = await scrapeFacebookPage(pageName);
  } catch (error: any) {
    const message = error.message || "Failed to scrape";
    await recordScrapeRun({ postsFound: 0, error: message }).catch(() => {});
    res.status(500).json({ success: false, message });
    return;
  }

  await recordScrapeRun({ postsFound: posts.length }).catch(() => {});

  try {
    // Also run the AI parser immediately so we can test it!
    const { processPostsWithAI } = await import('../services/aiParserService.js');
    await processPostsWithAI(posts);

    res.json({
      success: true,
      message: "Scraping completed, parsed by AI, and saved to Neon Postgres!",
      data: posts,
    });
  } catch (error: any) {
    res.status(500).json({
      success: false,
      message: error.message || "Posts were scraped, but AI parsing failed",
      data: posts,
    });
  }
});

export default router;
