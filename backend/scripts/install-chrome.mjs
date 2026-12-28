// Download the Chrome build that Puppeteer expects into backend/.cache/puppeteer.
// The folder is inside the project so it ships with the Heroku slug.
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const backendDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const cacheDir = path.join(backendDir, ".cache", "puppeteer");
const cli = path.join(backendDir, "node_modules", "puppeteer", "lib", "puppeteer", "node", "cli.js");

const result = spawnSync(process.execPath, [cli, "browsers", "install", "chrome"], {
  cwd: backendDir,
  stdio: "inherit",
  env: { ...process.env, PUPPETEER_CACHE_DIR: cacheDir },
});

process.exit(result.status ?? 1);
