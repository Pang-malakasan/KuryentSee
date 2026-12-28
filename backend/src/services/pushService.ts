import { createRequire } from "module";
const require = createRequire(import.meta.url);
const webpush = require("web-push") as typeof import("web-push");
import type { NewOutage } from "../models/Outage.js";
import { getSetting } from "../models/Settings.js";
import {
  clearPushSent,
  deletePushSubscription,
  getSubscriptionsForBarangayKeys,
  markPushSent,
  type StoredPushSubscription,
} from "../models/PushSubscription.js";
import { normalizeBarangayName } from "../utils/barangay.js";

export const VAPID_PUBLIC_KEY_SETTING = "vapid_public_key";
export const VAPID_PRIVATE_KEY_SETTING = "vapid_private_key";
export const VAPID_SUBJECT_SETTING = "vapid_subject";
const DEFAULT_SUBJECT = "mailto:admin@kuryentsee.app";

interface VapidConfig {
  publicKey: string;
  privateKey: string;
  subject: string;
}

let cachedVapid: VapidConfig | null = null;

// VAPID keys come from env vars when set, otherwise from Neon app_settings.
// This way the web app and the scrape run use the same keys.
export async function getVapidConfig(): Promise<VapidConfig | null> {
  if (cachedVapid) return cachedVapid;

  const publicKey = process.env.VAPID_PUBLIC_KEY || (await getSetting(VAPID_PUBLIC_KEY_SETTING));
  const privateKey = process.env.VAPID_PRIVATE_KEY || (await getSetting(VAPID_PRIVATE_KEY_SETTING));
  const subject =
    process.env.VAPID_SUBJECT || (await getSetting(VAPID_SUBJECT_SETTING)) || DEFAULT_SUBJECT;

  if (!publicKey || !privateKey) return null;

  cachedVapid = { publicKey, privateKey, subject };
  return cachedVapid;
}

export async function getVapidPublicKey(): Promise<string | null> {
  const config = await getVapidConfig();
  return config?.publicKey || null;
}

export function resetVapidCache(): void {
  cachedVapid = null;
}

const NOTIFIABLE_TYPES = new Set([
  "RED_ALERT",
  "YELLOW_ALERT",
  "MANUAL_LOAD_DROPPING",
  "SCHEDULED_INTERRUPTION",
  "EMERGENCY_INTERRUPTION",
  "POWER_RESUMED",
]);

const TYPE_LABELS: Record<string, string> = {
  RED_ALERT: "Red alert",
  YELLOW_ALERT: "Yellow alert",
  MANUAL_LOAD_DROPPING: "Manual load dropping",
  SCHEDULED_INTERRUPTION: "Scheduled power interruption",
  EMERGENCY_INTERRUPTION: "Emergency power interruption",
  POWER_RESUMED: "Power restored",
};

function basePostId(sourcePostId: string): string {
  return sourcePostId.replace(/_\d+$/, "");
}

function isNotifiable(outage: NewOutage): boolean {
  if (!NOTIFIABLE_TYPES.has(outage.type)) return false;
  if (outage.type === "POWER_RESUMED") return true;
  return outage.status !== "COMPLETED";
}

function buildBody(outage: NewOutage, barangayName: string, city: string): string {
  const parts: string[] = [];
  if (barangayName) {
    parts.push(city ? `${barangayName}, ${city}` : barangayName);
  } else if (city) {
    parts.push(city);
  }
  if (outage.timeWindow && outage.timeWindow !== "Unknown" && outage.timeWindow !== "None") {
    parts.push(outage.timeWindow);
  }
  if (outage.reason && outage.reason !== "No reason specified") {
    parts.push(outage.reason);
  }
  parts.push("Tap to view details.");
  const body = parts.join(" • ");
  return body.length > 220 ? `${body.slice(0, 217)}...` : body;
}

interface PendingNotification {
  advisoryKey: string;
  barangayKey: string;
  title: string;
  body: string;
  outage: NewOutage;
}

// Send push messages ONLY to subscriptions whose saved barangay is listed in the outage.
export async function notifyUsersForOutages(
  outages: NewOutage[]
): Promise<{ sent: number; failed: number; skipped: number }> {
  const stats = { sent: 0, failed: 0, skipped: 0 };
  if (!outages || outages.length === 0) return stats;

  const vapid = await getVapidConfig();
  if (!vapid) {
    console.warn("[Push] VAPID keys are not set. Skipping notifications. Run `npm run set:vapid`.");
    return stats;
  }

  // Group per post + barangay so one post sends at most one notification per user.
  const pending = new Map<string, PendingNotification>();

  for (const outage of outages) {
    if (!isNotifiable(outage)) continue;
    const postId = basePostId(outage.sourcePostId);
    for (const area of outage.affectedAreas || []) {
      for (const barangay of area.barangays || []) {
        const barangayKey = normalizeBarangayName(barangay);
        if (!barangayKey) continue;
        const mapKey = `${postId}|${barangayKey}`;
        if (!pending.has(mapKey)) {
          pending.set(mapKey, {
            advisoryKey: postId,
            barangayKey,
            title: TYPE_LABELS[outage.type] || "KuryentSee alert",
            body: buildBody(outage, barangay, area.cityOrMunicipality || ""),
            outage,
          });
        }
      }
    }
  }

  if (pending.size === 0) return stats;

  const barangayKeys = Array.from(new Set(Array.from(pending.values()).map((p) => p.barangayKey)));
  const subscriptions = await getSubscriptionsForBarangayKeys(barangayKeys);
  if (subscriptions.length === 0) {
    console.log("[Push] No matching barangay subscriptions for this run.");
    return stats;
  }

  webpush.setVapidDetails(vapid.subject, vapid.publicKey, vapid.privateKey);

  const subsByBarangay = new Map<string, StoredPushSubscription[]>();
  for (const sub of subscriptions) {
    const list = subsByBarangay.get(sub.barangay_key) || [];
    list.push(sub);
    subsByBarangay.set(sub.barangay_key, list);
  }

  const expiredEndpoints = new Set<string>();

  for (const item of pending.values()) {
    const targets = subsByBarangay.get(item.barangayKey) || [];
    if (targets.length === 0) continue;

    // Skip if this advisory was already sent for this barangay.
    let isNew = false;
    try {
      isNew = await markPushSent(item.advisoryKey, item.barangayKey);
    } catch (error: any) {
      console.error("[Push] Could not write push log:", error?.message || error);
      continue;
    }
    if (!isNew) {
      stats.skipped++;
      continue;
    }

    const payload = JSON.stringify({
      title: item.title,
      body: item.body,
      url: "/",
      tag: `${item.advisoryKey}-${item.barangayKey}`,
      barangays: [item.barangayKey],
    });

    let anySent = false;
    for (const sub of targets) {
      if (expiredEndpoints.has(sub.endpoint)) continue;
      try {
        await webpush.sendNotification(
          {
            endpoint: sub.endpoint,
            keys: { p256dh: sub.p256dh, auth: sub.auth },
          },
          payload,
          { TTL: 12 * 60 * 60, urgency: "high" }
        );
        stats.sent++;
        anySent = true;
      } catch (error: any) {
        const status = error?.statusCode;
        if (status === 404 || status === 410) {
          expiredEndpoints.add(sub.endpoint);
          await deletePushSubscription(sub.endpoint).catch(() => {});
          console.log(`[Push] Removed expired subscription for ${sub.barangay_key}.`);
        } else {
          stats.failed++;
          console.error(`[Push] Send failed (${status || "no status"}):`, error?.message || error);
        }
      }
    }

    // If every send failed, allow a later attempt to notify this advisory again.
    if (!anySent) {
      await clearPushSent(item.advisoryKey, item.barangayKey).catch(() => {});
    }
  }

  console.log(
    `[Push] Sent: ${stats.sent} | Failed: ${stats.failed} | Already sent: ${stats.skipped} | Subscriptions matched: ${subscriptions.length}`
  );
  return stats;
}
