// Browser push subscription helpers (barangay-only alerts).
// Keeps the server subscription fresh after restarts, offline periods, and
// when the browser changes the push endpoint.
import { loadUserLocation, type UserLocation } from "./location";

export type PushState = "unsupported" | "off" | "on" | "denied";

const SYNC_INTERVAL_MS = 6 * 60 * 60 * 1000;
let lastSyncedAt = 0;
let connectivityWatched = false;

// In-app browsers (Messenger, Facebook, Instagram, LINE) have no push service.
export function isInAppBrowser(): boolean {
  const ua = typeof navigator !== "undefined" ? navigator.userAgent || "" : "";
  return /FBAN|FBAV|FB_IAB|FB4A|Instagram|Messenger|Line\//i.test(ua);
}

export function isPushSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    window.isSecureContext !== false &&
    !isInAppBrowser() &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window
  );
}

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(base64);
  const output = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) output[i] = raw.charCodeAt(i);
  return output;
}

async function postSubscription(sub: PushSubscription, location: UserLocation): Promise<void> {
  const res = await fetch("/api/push/subscribe", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ subscription: sub.toJSON(), location }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.message || "Could not save alerts on the server.");
  }
}

async function getPublicKey(): Promise<string | null> {
  try {
    const keyRes = await fetch("/api/push/public-key");
    const keyData = await keyRes.json().catch(() => ({}));
    if (!keyRes.ok || !keyData.publicKey) return null;
    return keyData.publicKey as string;
  } catch {
    return null;
  }
}

export async function getPushState(): Promise<PushState> {
  if (!isPushSupported()) return "unsupported";
  try {
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    if (sub) return "on";
    if (Notification.permission === "denied") return "denied";
    return "off";
  } catch {
    return "unsupported";
  }
}

// Ask for notification permission, subscribe this browser, and save the barangay.
export async function enablePush(location: UserLocation | null): Promise<PushState> {
  if (!location) throw new Error("Pick your area first.");
  if (!isPushSupported()) return "unsupported";

  const permission = await Notification.requestPermission();
  if (permission === "denied") return "denied";
  if (permission !== "granted") return "off";

  const publicKey = await getPublicKey();
  if (!publicKey) {
    throw new Error("Push alerts are not set up on the server yet.");
  }

  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    try {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey) as BufferSource,
      });
    } catch (error: any) {
      const raw = error?.message || String(error);
      if (/push service|Registration failed|AbortError|not supported|denied/i.test(raw)) {
        throw new Error(
          "This browser cannot receive push alerts. Open the site in Chrome on Android, or add it to the Home Screen on iPhone, allow notifications, then turn alerts on again."
        );
      }
      throw error;
    }
  }

  await postSubscription(sub, location);
  lastSyncedAt = Date.now();
  return "on";
}

export async function disablePush(): Promise<PushState> {
  if (!isPushSupported()) return "unsupported";
  try {
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    if (sub) {
      const endpoint = sub.endpoint;
      await fetch("/api/push/unsubscribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ endpoint }),
      }).catch(() => {});
      await sub.unsubscribe().catch(() => {});
    }
    lastSyncedAt = 0;
  } catch {
    // Ignore
  }
  return "off";
}

// If alerts are on, send the new barangay to the server after the user changes location.
export async function updatePushLocation(location: UserLocation): Promise<void> {
  if (!isPushSupported()) return;
  try {
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    if (sub) {
      await postSubscription(sub, location);
      lastSyncedAt = Date.now();
    }
  } catch {
    // Ignore
  }
}

// Make sure the browser still has a subscription and the server knows it.
// Runs on app start, when the device comes back online, and when the tab wakes,
// so pushes keep working after an offline period or a phone restart.
export async function syncPushSubscription(force = false): Promise<void> {
  if (!isPushSupported()) return;
  if (Notification.permission !== "granted") return;
  const location = loadUserLocation();
  if (!location) return;

  try {
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    let created = false;

    // Permission is granted but the browser lost the subscription (storage cleared,
    // browser update, etc.). Recreate it silently.
    if (!sub) {
      const publicKey = await getPublicKey();
      if (!publicKey) return;
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey) as BufferSource,
      });
      created = true;
    }

    if (force || created || !lastSyncedAt || Date.now() - lastSyncedAt > SYNC_INTERVAL_MS) {
      await postSubscription(sub, location);
      lastSyncedAt = Date.now();
    }
  } catch {
    // The next start or online event retries.
  }
}

// Push services queue messages while the device is offline and deliver them
// when it gets network again. Re-post the subscription when connectivity returns,
// because browsers can rotate the push endpoint while the phone was offline.
export function watchPushConnectivity(): void {
  if (connectivityWatched || typeof window === "undefined") return;
  connectivityWatched = true;
  window.addEventListener("online", () => {
    syncPushSubscription(true).catch(() => {});
  });
}
