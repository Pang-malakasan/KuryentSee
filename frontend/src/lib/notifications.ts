// Helpers for barangay-only advisory notifications.
// An advisory notification is for the user ONLY when its affected areas list
// the user's saved barangay. Other areas (city, municipality) are ignored.

import { loadUserLocation, type UserLocation } from "./location"

export interface AdvisoryAreaLike {
  cityOrMunicipality?: string
  barangays?: string[]
}

export interface AdvisoryLike {
  _id?: string
  type?: string
  status?: string
  affectedAreas?: AdvisoryAreaLike[]
  rawText?: string
}

// Same cleaning as public/sw.js: case, accents, "Barangay", "(Pob.)", punctuation.
export function normalizeBarangayName(name: string | undefined | null): string {
  return String(name || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\(pob\.?\)/g, "")
    .replace(/\bpob\.?\b/g, "")
    .replace(/\bbarangay\b/g, "")
    .replace(/[^a-z0-9]+/g, "")
}

// True only when the advisory's affected barangays include the saved barangay.
export function advisoryTargetsUserBarangay(
  advisory: AdvisoryLike,
  location: UserLocation | null = loadUserLocation()
): boolean {
  if (!location) return false
  const userKey = normalizeBarangayName(location.barangay)
  if (!userKey) return false

  const areas = Array.isArray(advisory.affectedAreas) ? advisory.affectedAreas : []
  return areas.some((area) =>
    (Array.isArray(area.barangays) ? area.barangays : []).some(
      (barangay) => normalizeBarangayName(barangay) === userKey
    )
  )
}

// Return only the advisories that match the user's barangay.
export function advisoriesForUserBarangay<T extends AdvisoryLike>(
  advisories: T[],
  location: UserLocation | null = loadUserLocation()
): T[] {
  return advisories.filter((advisory) => advisoryTargetsUserBarangay(advisory, location))
}

// Payload to send later with a push message so the service worker shows it
// only to users whose saved barangay matches one of these names.
export function advisoryNotificationPayload(advisory: AdvisoryLike) {
  const barangayNames = new Set<string>()
  for (const area of advisory.affectedAreas || []) {
    for (const barangay of area.barangays || []) {
      if (barangay && barangay.trim()) barangayNames.add(barangay.trim())
    }
  }
  return {
    title: "KuryentSee",
    body: "There is a power advisory for your barangay.",
    url: "/",
    tag: advisory._id || "kuryentsee-advisory",
    barangays: Array.from(barangayNames),
  }
}
