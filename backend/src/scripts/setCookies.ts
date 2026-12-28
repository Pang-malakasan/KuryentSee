import "dotenv/config";
import fs from "fs";
import path from "path";
import { initDb, pool } from "../db.js";
import { FACEBOOK_COOKIES_KEY, parseCookies, setSetting } from "../models/Settings.js";

// Save a cookie export file to Neon so the API and the cron job both use the same cookies.
// Usage (from backend folder): npm run set:cookies -- cookies.json
async function main() {
  const fileArg = process.argv[2] || "cookies.json";
  const filePath = path.resolve(process.cwd(), fileArg);

  if (!fs.existsSync(filePath)) {
    throw new Error(`Cookie file not found: ${filePath}`);
  }

  const cookies = parseCookies(fs.readFileSync(filePath, "utf8"));
  const names = new Set(cookies.map((c: any) => c.name));

  await initDb();
  await setSetting(FACEBOOK_COOKIES_KEY, JSON.stringify(cookies));

  console.log(`[SetCookies] Saved ${cookies.length} cookies to Neon (app_settings.${FACEBOOK_COOKIES_KEY}).`);
  if (!names.has("c_user") || !names.has("xs")) {
    console.warn("[SetCookies] Warning: c_user or xs is missing. The export may not be a logged-in Facebook session.");
  }
}

main()
  .catch((error: any) => {
    console.error(`[SetCookies] Failed:`, error?.message || error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end().catch(() => {});
    process.exit(Number(process.exitCode ?? 0));
  });
