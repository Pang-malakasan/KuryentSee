// KuryentSee service worker: app-shell cache for install support and
// barangay-targeted push notifications.
const CACHE_NAME = "kuryentsee-v2";
const APP_SHELL = [
  "/",
  "/index.html",
  "/manifest.webmanifest",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_SHELL))
      .catch(() => {})
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);
  // Do not touch API calls or other origins (map tiles, fonts).
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/")) return;

  if (req.mode === "navigate") {
    event.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put("/index.html", copy)).catch(() => {});
          return res;
        })
        .catch(() => caches.match("/index.html"))
    );
    return;
  }

  event.respondWith(
    caches.match(req).then((cached) => {
      if (cached) return cached;
      return fetch(req).then((res) => {
        if (res.ok && (url.pathname.startsWith("/assets/") || url.pathname.startsWith("/icons/"))) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => {});
        }
        return res;
      });
    })
  );
});

// Same barangay name cleaning as src/lib/notifications.ts
function normalizeBarangay(name) {
  return String(name || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\(pob\.?\)/g, "")
    .replace(/\bpob\.?\b/g, "")
    .replace(/\bbarangay\b/g, "")
    .replace(/[^a-z0-9]+/g, "");
}

// Read the location saved by the app (written to IndexedDB by src/lib/location.ts).
function getSavedLocation() {
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open("kuryentsee", 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains("settings")) {
          req.result.createObjectStore("settings");
        }
      };
      req.onerror = () => resolve(null);
      req.onsuccess = () => {
        const db = req.result;
        try {
          const getReq = db.transaction("settings", "readonly").objectStore("settings").get("location");
          getReq.onsuccess = () => resolve(getReq.result || null);
          getReq.onerror = () => resolve(null);
        } catch {
          resolve(null);
        }
      };
    } catch {
      resolve(null);
    }
  });
}

// A notification is shown ONLY when the payload lists the user's saved barangay.
// Payload shape: { title, body, url, barangays: ["Anonang Norte", ...] } or { barangay: "..." }
// The push service keeps the message while the phone is offline or powered off and
// delivers it when the device gets network again.
self.addEventListener("push", (event) => {
  event.waitUntil(
    (async () => {
      let data = {};
      try {
        data = event.data ? event.data.json() : {};
      } catch {
        data = { title: "KuryentSee", body: event.data ? event.data.text() : "" };
      }

      const targetList = Array.isArray(data.barangays)
        ? data.barangays
        : data.barangay
        ? [data.barangay]
        : [];
      const targetKeys = targetList.map(normalizeBarangay).filter(Boolean);

      const saved = await getSavedLocation();
      const savedKey = saved && saved.barangay ? normalizeBarangay(saved.barangay) : "";

      // No target barangay in the message, or no saved location, or not this barangay: do not show.
      if (targetKeys.length === 0 || !savedKey || !targetKeys.includes(savedKey)) {
        return;
      }

      await self.registration.showNotification(data.title || "KuryentSee", {
        body: data.body || "",
        icon: new URL("/icons/icon-192.png", self.location.origin).href,
        badge: new URL("/icons/icon-192.png", self.location.origin).href,
        tag: data.tag || "kuryentsee-advisory",
        renotify: true,
        requireInteraction: false,
        vibrate: [120, 60, 120],
        data: { url: data.url || "/" },
      });
    })()
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const targetUrl = new URL(
    (event.notification.data && event.notification.data.url) || "/",
    self.location.origin
  ).href;

  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if (new URL(client.url).origin === self.location.origin) {
          if ("navigate" in client) client.navigate(targetUrl).catch(() => {});
          if ("focus" in client) return client.focus();
        }
      }
      if (self.clients.openWindow) return self.clients.openWindow(targetUrl);
    })
  );
});

function urlBase64ToUint8Array(base64String) {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(base64);
  const output = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) output[i] = raw.charCodeAt(i);
  return output;
}

// The browser can replace the push subscription (for example after a long offline
// period or an app restart). Re-subscribe and save the new one with the same barangay.
self.addEventListener("pushsubscriptionchange", (event) => {
  event.waitUntil(
    (async () => {
      try {
        const saved = await getSavedLocation();
        if (!saved || !saved.barangay) return;

        const keyRes = await fetch("/api/push/public-key", {
          headers: { Accept: "application/json" },
        });
        if (!keyRes.ok) return;
        const keyData = await keyRes.json();
        if (!keyData.publicKey) return;

        const subscription =
          event.newSubscription ||
          (await self.registration.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: urlBase64ToUint8Array(keyData.publicKey),
          }));

        await fetch("/api/push/subscribe", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            subscription: subscription.toJSON(),
            location: saved,
          }),
        });
      } catch {
        // The next app start or online event re-syncs the subscription.
      }
    })()
  );
});
