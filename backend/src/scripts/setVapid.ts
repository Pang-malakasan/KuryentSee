import "dotenv/config";
import { createRequire } from "module";
const require = createRequire(import.meta.url);
const webpush = require("web-push") as typeof import("web-push");
import { initDb, pool } from "../db.js";
import { getSetting, setSetting } from "../models/Settings.js";
import {
  VAPID_PRIVATE_KEY_SETTING,
  VAPID_PUBLIC_KEY_SETTING,
  VAPID_SUBJECT_SETTING,
} from "../services/pushService.js";

// Create VAPID keys once and save them in Neon app_settings.
// The web API and the scrape job both read from there, so no extra env vars are needed.
// Usage (from backend folder): npm run set:vapid [-- --force]
async function main() {
  const force = process.argv.includes("--force");

  await initDb();

  const existingPublic = await getSetting(VAPID_PUBLIC_KEY_SETTING);
  const existingPrivate = await getSetting(VAPID_PRIVATE_KEY_SETTING);

  if (existingPublic && existingPrivate && !force) {
    console.log("[SetVapid] VAPID keys already exist in Neon. Use --force to make new keys.");
    return;
  }

  const keys = webpush.generateVAPIDKeys();
  const subject = (await getSetting(VAPID_SUBJECT_SETTING)) || "mailto:admin@kuryentsee.app";

  await setSetting(VAPID_PUBLIC_KEY_SETTING, keys.publicKey);
  await setSetting(VAPID_PRIVATE_KEY_SETTING, keys.privateKey);
  await setSetting(VAPID_SUBJECT_SETTING, subject);

  console.log("[SetVapid] Saved new VAPID keys to Neon app_settings.");
  console.log(`[SetVapid] Public key: ${keys.publicKey}`);
  console.log("[SetVapid] Private key is saved in Neon and not printed.");
}

main()
  .catch((error: any) => {
    console.error("[SetVapid] Failed:", error?.message || error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end().catch(() => {});
    process.exit(Number(process.exitCode ?? 0));
  });
