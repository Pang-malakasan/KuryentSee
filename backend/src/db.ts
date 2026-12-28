import pg from "pg";

const { Pool } = pg;

const connectionString = process.env.DATABASE_URL;

export const pool = new Pool({
  connectionString,
  // Neon requires SSL. Use the sslmode from the URL when it is set.
  ssl:
    connectionString && !/sslmode=/i.test(connectionString)
      ? { rejectUnauthorized: false }
      : undefined,
});

export async function query(text: string, params?: any[]) {
  return pool.query(text, params);
}

export async function withTransaction<T>(
  fn: (client: pg.PoolClient) => Promise<T>
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function initDb() {
  if (!connectionString) {
    throw new Error(
      "DATABASE_URL is not set. Add your Neon connection string to backend/.env."
    );
  }

  await query(`
    CREATE TABLE IF NOT EXISTS outages (
      id text PRIMARY KEY DEFAULT gen_random_uuid()::text,
      source_post_id text NOT NULL UNIQUE,
      type text NOT NULL,
      status text NOT NULL,
      affected_areas jsonb NOT NULL DEFAULT '[]'::jsonb,
      time_window text NOT NULL DEFAULT 'Unknown',
      date_posted timestamptz NOT NULL,
      date_effective timestamptz NOT NULL,
      reason text NOT NULL DEFAULT '',
      raw_text text NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    )
  `);

  await query(
    `CREATE INDEX IF NOT EXISTS outages_status_idx ON outages (status)`
  );

  await query(`
    CREATE TABLE IF NOT EXISTS scraper_status (
      id integer PRIMARY KEY,
      last_run_at timestamptz,
      last_success_at timestamptz,
      posts_last_run integer NOT NULL DEFAULT 0,
      consecutive_failures integer NOT NULL DEFAULT 0,
      last_error text NOT NULL DEFAULT '',
      updated_at timestamptz NOT NULL DEFAULT now()
    )
  `);

  await query(`
    CREATE TABLE IF NOT EXISTS app_settings (
      key text PRIMARY KEY,
      value text NOT NULL,
      updated_at timestamptz NOT NULL DEFAULT now()
    )
  `);

  await query(`
    CREATE TABLE IF NOT EXISTS push_subscriptions (
      endpoint text PRIMARY KEY,
      p256dh text NOT NULL,
      auth text NOT NULL,
      barangay_key text NOT NULL,
      barangay_id text NOT NULL DEFAULT '',
      barangay_name text NOT NULL,
      city text NOT NULL DEFAULT '',
      province text NOT NULL DEFAULT 'Cebu',
      updated_at timestamptz NOT NULL DEFAULT now()
    )
  `);

  await query(
    `CREATE INDEX IF NOT EXISTS push_subscriptions_barangay_idx ON push_subscriptions (barangay_key)`
  );

  await query(`
    CREATE TABLE IF NOT EXISTS push_notifications_sent (
      advisory_key text NOT NULL,
      barangay_key text NOT NULL,
      sent_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (advisory_key, barangay_key)
    )
  `);
}
