import { query } from "../db.js";
import { normalizeBarangayName } from "../utils/barangay.js";

export interface PushSubscriptionKeys {
  p256dh: string;
  auth: string;
}

export interface StoredPushSubscription {
  endpoint: string;
  p256dh: string;
  auth: string;
  barangay_key: string;
  barangay_id: string;
  barangay_name: string;
  city: string;
  province: string;
}

// Save a new subscription, or update its saved barangay when the user changes area.
export async function savePushSubscription(input: {
  endpoint: string;
  p256dh: string;
  auth: string;
  barangay: string;
  barangayId?: string;
  city?: string;
  province?: string;
}): Promise<void> {
  const barangayKey = normalizeBarangayName(input.barangay);
  if (!barangayKey) {
    throw new Error("Invalid barangay name.");
  }

  await query(
    `INSERT INTO push_subscriptions
       (endpoint, p256dh, auth, barangay_key, barangay_id, barangay_name, city, province, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, now())
     ON CONFLICT (endpoint) DO UPDATE SET
       p256dh = EXCLUDED.p256dh,
       auth = EXCLUDED.auth,
       barangay_key = EXCLUDED.barangay_key,
       barangay_id = EXCLUDED.barangay_id,
       barangay_name = EXCLUDED.barangay_name,
       city = EXCLUDED.city,
       province = EXCLUDED.province,
       updated_at = now()`,
    [
      input.endpoint,
      input.p256dh,
      input.auth,
      barangayKey,
      input.barangayId || "",
      input.barangay,
      input.city || "",
      input.province || "Cebu",
    ]
  );
}

export async function deletePushSubscription(endpoint: string): Promise<void> {
  await query(`DELETE FROM push_subscriptions WHERE endpoint = $1`, [endpoint]);
}

// Return only subscriptions whose saved barangay matches one of the given keys.
export async function getSubscriptionsForBarangayKeys(
  barangayKeys: string[]
): Promise<StoredPushSubscription[]> {
  if (barangayKeys.length === 0) return [];
  const result = await query(
    `SELECT endpoint, p256dh, auth, barangay_key, barangay_id, barangay_name, city, province
     FROM push_subscriptions
     WHERE barangay_key = ANY($1)`,
    [barangayKeys]
  );
  return result.rows as StoredPushSubscription[];
}

// Returns true only the first time an advisory is marked as sent for one barangay.
export async function markPushSent(
  advisoryKey: string,
  barangayKey: string
): Promise<boolean> {
  const result = await query(
    `INSERT INTO push_notifications_sent (advisory_key, barangay_key)
     VALUES ($1, $2)
     ON CONFLICT (advisory_key, barangay_key) DO NOTHING
     RETURNING advisory_key`,
    [advisoryKey, barangayKey]
  );
  return result.rowCount !== null && result.rowCount > 0;
}

export async function clearPushSent(advisoryKey: string, barangayKey: string): Promise<void> {
  await query(
    `DELETE FROM push_notifications_sent WHERE advisory_key = $1 AND barangay_key = $2`,
    [advisoryKey, barangayKey]
  );
}
