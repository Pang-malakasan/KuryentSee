// Same cleaning as frontend/src/lib/notifications.ts and public/sw.js.
// Used to match advisory barangay names with saved push subscriptions.
export function normalizeBarangayName(name: string | undefined | null): string {
  return String(name || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\(pob\.?\)/g, "")
    .replace(/\bpob\.?\b/g, "")
    .replace(/\bbarangay\b/g, "")
    .replace(/[^a-z0-9]+/g, "");
}
