import "dotenv/config";
import express from "express";
import cors from "cors";
import cron from "node-cron";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import outagesRouter from "./routes/outages.js";
import advisoriesRouter from "./routes/advisories.js";
import reportsRouter from "./routes/reports.js";
import scraperRouter from "./routes/scraper.js";
import pushRouter from "./routes/push.js";
import { initDb } from "./db.js";
import { runScrapeCycle } from "./services/scrapeCycleService.js";

const app = express();
const PORT = process.env.PORT || 3001;

// Middleware
app.use(cors({ origin: true, credentials: true }));
app.use(express.json({ limit: "10mb" }));

// Healthcheck
app.get("/api/health", (_req, res) => {
  res.json({
    status: "ok",
    app: "KuryentSee API",
    version: "1.0.0",
    timestamp: new Date().toISOString(),
  });
});

// Routes
app.use("/api/outages", outagesRouter);
app.use("/api/advisories", advisoriesRouter);
app.use("/api/reports", reportsRouter);
app.use("/api/scraper", scraperRouter);
app.use("/api/push", pushRouter);

// Serve the built frontend when it exists (production: one dyno serves API and UI)
const currentDir = path.dirname(fileURLToPath(import.meta.url));
const frontendDist = path.resolve(currentDir, "../../frontend/dist");
if (fs.existsSync(path.join(frontendDist, "index.html"))) {
  app.use(express.static(frontendDist));
  app.get("*", (req, res, next) => {
    if (req.path.startsWith("/api/")) {
      next();
      return;
    }
    res.sendFile(path.join(frontendDist, "index.html"));
  });
}

// Connect to Neon Postgres and make sure the tables exist
initDb()
  .then(() => console.log('✅ Connected to Neon Postgres'))
  .catch(err => console.error('❌ Database Connection Error:', err.message));

// Start Background Jobs
// On a host that runs the scraper as a separate cron job (for example Render), set
// DISABLE_CRON=true on the web service. The cron job runs `npm run scrape:once` instead.
const cronDisabled = /^(1|true|yes)$/i.test(process.env.DISABLE_CRON || "");

if (cronDisabled) {
  console.log("⏸️ Built-in cron is OFF (DISABLE_CRON=true). Run the scraper with `npm run scrape:once`.");
} else {
  console.log('⏳ Scheduling background Facebook scraper (runs every 30 minutes)...');

  cron.schedule("*/30 * * * *", async () => {
    console.log(`[CRON] ${new Date().toISOString()} - Running scheduled Facebook scraper...`);
    const result = await runScrapeCycle();
    if (result.scrapeError) {
      console.error(`[CRON] Scraper failed:`, result.scrapeError);
    } else {
      console.log(`[CRON] Successfully scraped ${result.postsFound} posts.`);
    }
    if (result.aiError) {
      console.error(`[CRON] AI parser failed:`, result.aiError);
    }
  });

  // Outage status updates run inside runScrapeCycle (every 30 minutes).
}

// Start server
app.listen(PORT, () => {
  console.log(`⚡ KuryentSee Backend API running at http://localhost:${PORT}`);
  console.log(`   - Advisories: http://localhost:${PORT}/api/advisories`);
  console.log(`   - Outages: http://localhost:${PORT}/api/outages`);
  console.log(`   - Reports: http://localhost:${PORT}/api/reports`);
  console.log(`   - Scraper status: http://localhost:${PORT}/api/scraper/status`);
  console.log(`   - Push public key: http://localhost:${PORT}/api/push/public-key`);
  console.log(`   - Health:  http://localhost:${PORT}/api/health`);
});
