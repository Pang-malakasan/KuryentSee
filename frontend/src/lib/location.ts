// Saves the user's chosen province / city / barangay in localStorage.
// The same location is copied to IndexedDB so the service worker can read it
// and show notifications only for the user's barangay.

export interface UserLocation {
  province: string
  city: string
  barangay: string
  barangayId?: string
  savedAt: string
}

export const LOCATION_STORAGE_KEY = "kuryentsee_user_location"

const IDB_NAME = "kuryentsee"
const IDB_STORE = "settings"
const IDB_LOCATION_KEY = "location"

export function loadUserLocation(): UserLocation | null {
  try {
    const raw = localStorage.getItem(LOCATION_STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    if (
      parsed &&
      typeof parsed.province === "string" &&
      typeof parsed.city === "string" &&
      typeof parsed.barangay === "string"
    ) {
      return parsed as UserLocation
    }
  } catch {
    // Ignore bad or blocked storage
  }
  return null
}

// Copy the location to IndexedDB for the service worker (best effort).
function saveLocationToIndexedDb(location: UserLocation): void {
  try {
    if (typeof indexedDB === "undefined") return
    const req = indexedDB.open(IDB_NAME, 1)
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(IDB_STORE)) {
        req.result.createObjectStore(IDB_STORE)
      }
    }
    req.onsuccess = () => {
      try {
        const db = req.result
        db.transaction(IDB_STORE, "readwrite")
          .objectStore(IDB_STORE)
          .put(location, IDB_LOCATION_KEY)
      } catch {
        // Ignore
      }
    }
  } catch {
    // Ignore
  }
}

export function saveUserLocation(location: UserLocation): void {
  try {
    localStorage.setItem(LOCATION_STORAGE_KEY, JSON.stringify(location))
  } catch {
    // Ignore blocked storage
  }
  saveLocationToIndexedDb(location)
}

// Users who saved their area before notifications existed have localStorage only.
// Copy the saved location into IndexedDB on startup so the service worker can
// read it and match push alerts to their barangay.
export function ensureLocationInIndexedDb(): void {
  const location = loadUserLocation()
  if (location) {
    saveLocationToIndexedDb(location)
  }
}
