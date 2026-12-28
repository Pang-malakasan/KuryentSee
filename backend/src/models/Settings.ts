import { query } from "../db.js";

export const FACEBOOK_COOKIES_KEY = "facebook_cookies";

export async function getSetting(key: string): Promise<string | null> {
  try {
    const result = await query(`SELECT value FROM app_settings WHERE key = $1`, [key]);
    const value = result.rows[0]?.value;
    return typeof value === "string" && value.trim() ? value.trim() : null;
  } catch (error: any) {
    console.error(`Could not read "${key}" from Neon app_settings:`, error?.message || error);
    return null;
  }
}

export async function setSetting(key: string, value: string): Promise<void> {
  await query(
    `INSERT INTO app_settings (key, value, updated_at)
     VALUES ($1, $2, now())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
    [key, value]
  );
}

// The value must be a JSON array of cookie objects, like the export from Cookie-Editor.
export function parseCookies(text: string): any[] {
  let cookies: any;
  try {
    cookies = JSON.parse(text);
  } catch (error: any) {
    throw new Error(`Cookies are not valid JSON: ${error.message}`);
  }
  if (!Array.isArray(cookies) || cookies.length === 0) {
    throw new Error("Cookies must be a non-empty JSON array.");
  }
  for (const cookie of cookies) {
    if (!cookie || typeof cookie !== "object" || typeof cookie.name !== "string" || typeof cookie.value !== "string") {
      throw new Error("Each cookie must be an object with a name and a value.");
    }
  }
  return cookies;
}

export interface FacebookCookies {
  cookies: any[];
  source: "neon" | "env";
}

// Read the cookies from Neon first. Fall back to the FACEBOOK_COOKIES env var if the table has no row.
export async function loadFacebookCookies(): Promise<FacebookCookies | null> {
  const fromDb = await getSetting(FACEBOOK_COOKIES_KEY);
  if (fromDb) {
    try {
      return { cookies: parseCookies(fromDb), source: "neon" };
    } catch (error: any) {
      console.error("Cookies in Neon are invalid, trying FACEBOOK_COOKIES env var:", error.message);
    }
  }

  const fromEnv = process.env.FACEBOOK_COOKIES?.trim();
  if (fromEnv) {
    try {
      return { cookies: parseCookies(fromEnv), source: "env" };
    } catch (error: any) {
      console.error("Failed to parse FACEBOOK_COOKIES from env:", error.message);
    }
  }

  return null;
}
