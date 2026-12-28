import { query } from "../db.js";

// Save the result of one scrape run. A run is healthy only when it returns at least one post.
export async function recordScrapeRun(input: { postsFound: number; error?: string }) {
  const ok = !input.error && input.postsFound > 0;
  const errorText = ok
    ? ""
    : input.error || "No posts were found. The cookies may be expired, or Facebook changed the page.";

  await query(
    `INSERT INTO scraper_status
       (id, last_run_at, last_success_at, posts_last_run, consecutive_failures, last_error, updated_at)
     VALUES
       (1, now(), CASE WHEN $1 THEN now() ELSE NULL END, $2, CASE WHEN $1 THEN 0 ELSE 1 END, $3, now())
     ON CONFLICT (id) DO UPDATE SET
       last_run_at = now(),
       last_success_at = CASE WHEN $1 THEN now() ELSE scraper_status.last_success_at END,
       posts_last_run = $2,
       consecutive_failures = CASE WHEN $1 THEN 0 ELSE scraper_status.consecutive_failures + 1 END,
       last_error = $3,
       updated_at = now()`,
    [ok, input.postsFound, errorText]
  );

  return ok;
}

export async function getScraperStatus() {
  const result = await query(
    `SELECT last_run_at, last_success_at, posts_last_run, consecutive_failures, last_error
     FROM scraper_status WHERE id = 1`
  );
  const row = result.rows[0];

  if (!row) {
    return {
      healthy: false,
      status: "not_run",
      cookiesLikelyValid: false,
      postsLastRun: 0,
      consecutiveFailures: 0,
      lastRunAt: null,
      lastSuccessAt: null,
      lastError: "",
      message: "The scraper has not run yet.",
    };
  }

  const healthy = row.consecutive_failures === 0 && row.posts_last_run > 0;

  return {
    healthy,
    status: healthy ? "working" : "failing",
    cookiesLikelyValid: healthy,
    postsLastRun: row.posts_last_run,
    consecutiveFailures: row.consecutive_failures,
    lastRunAt: row.last_run_at,
    lastSuccessAt: row.last_success_at,
    lastError: row.last_error,
    message: healthy
      ? `The scraper is working. The last run got ${row.posts_last_run} posts.`
      : `The scraper is not working: ${row.last_error} Get new cookies and save them with \`npm run set:cookies -- cookies.json\`.`
  };
}
