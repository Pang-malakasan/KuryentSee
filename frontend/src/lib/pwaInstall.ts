// Shared PWA install prompt handling, so the install button and the
// post-location toast use the same deferred prompt.

type BeforeInstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

let deferredPrompt: BeforeInstallPromptEvent | null = null;
const listeners = new Set<() => void>();

function notify() {
  listeners.forEach((cb) => cb());
}

if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (e: Event) => {
    e.preventDefault();
    deferredPrompt = e as BeforeInstallPromptEvent;
    notify();
  });
  window.addEventListener("appinstalled", () => {
    deferredPrompt = null;
    notify();
  });
}

export function getInstallPrompt(): BeforeInstallPromptEvent | null {
  return deferredPrompt;
}

export function subscribeInstallPrompt(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

export function isStandaloneApp(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return (
      window.matchMedia("(display-mode: standalone)").matches ||
      (navigator as any).standalone === true
    );
  } catch {
    return false;
  }
}

export async function promptInstall(): Promise<"accepted" | "dismissed" | "unavailable"> {
  if (!deferredPrompt) return "unavailable";
  const event = deferredPrompt;
  deferredPrompt = null;
  notify();
  try {
    await event.prompt();
    const choice = await event.userChoice;
    return choice.outcome === "accepted" ? "accepted" : "dismissed";
  } catch {
    return "unavailable";
  }
}

// What to tell the user when the browser has no install prompt (e.g. iPhone or in-app browser).
export function installHelpMessage(): string {
  const ua = typeof navigator !== "undefined" ? navigator.userAgent || "" : "";
  const inApp = /FBAN|FBAV|Instagram|Messenger|Line\//i.test(ua);
  const isIOS = /iphone|ipad|ipod/i.test(ua);
  if (inApp) {
    return "Open this page in Chrome or Safari first, then install the app from the browser menu.";
  }
  if (isIOS) {
    return "Tap the Share button, then choose 'Add to Home Screen'.";
  }
  return "Open your browser menu (three dots), then choose 'Install app' or 'Add to Home screen'.";
}
