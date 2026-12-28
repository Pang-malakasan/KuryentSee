import { useMemo, useState, type FormEvent } from "react";
import { MapPin, Building2, Home, ChevronDown, Check } from "lucide-react";
import { mockOutages } from "@/data/outages";
import { LOGO_SVG_URI } from "@/assets/logo";
import { saveUserLocation, type UserLocation } from "@/lib/location";
import { updatePushLocation } from "@/lib/push";

interface BarangayOption {
  id: string;
  name: string;
  city: string;
  coords: [number, number];
}

// KuryentSee is dedicated to Cebu (CEBECO II service area).
const PROVINCE = "Cebu";

// Municipalities and cities in Cebu that have outage data (name before the comma).
const cebuCities: string[] = Array.from(
  new Set(
    mockOutages
      .filter((o) => (o.city.split(",")[1] || "").trim() === PROVINCE)
      .map((o) => (o.city.split(",")[0] || o.city).trim()),
  ),
).sort();

const barangaysByCity: Record<string, BarangayOption[]> = {};
for (const o of mockOutages) {
  const province = (o.city.split(",")[1] || "").trim();
  if (province !== PROVINCE) continue;
  const cityName = (o.city.split(",")[0] || o.city).trim();
  if (!barangaysByCity[cityName]) barangaysByCity[cityName] = [];
  barangaysByCity[cityName].push({
    id: o.id,
    name: o.name,
    city: o.city,
    coords: o.markerOffset,
  });
}
for (const key of Object.keys(barangaysByCity)) {
  barangaysByCity[key].sort((a, b) => a.name.localeCompare(b.name));
}

interface LocationSetupProps {
  onComplete: (location: UserLocation) => void;
  initialLocation?: UserLocation | null;
  onCancel?: () => void;
}

export default function LocationSetup({ onComplete, initialLocation, onCancel }: LocationSetupProps) {
  const [city, setCity] = useState(initialLocation?.city || "");
  const [barangayId, setBarangayId] = useState(() => {
    if (!initialLocation) return "";
    if (initialLocation.barangayId) return initialLocation.barangayId;
    const match = (barangaysByCity[initialLocation.city] || []).find(
      (b) => b.name === initialLocation.barangay,
    );
    return match?.id || "";
  });
  const [error, setError] = useState("");
  const isEditing = Boolean(initialLocation && onCancel);

  const barangays = useMemo(() => (city ? barangaysByCity[city] || [] : []), [city]);
  const selectedBarangay = barangays.find((b) => b.id === barangayId) || null;
  const canContinue = Boolean(city && selectedBarangay);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!city || !selectedBarangay) return;

    const location: UserLocation = {
      province: PROVINCE,
      city,
      barangay: selectedBarangay.name,
      barangayId: selectedBarangay.id,
      savedAt: new Date().toISOString(),
    };

    try {
      localStorage.setItem(
        "kuryentsee_home_barangay",
        JSON.stringify({
          coords: selectedBarangay.coords,
          barangayId: selectedBarangay.id,
          barangayName: selectedBarangay.name,
          cityName: selectedBarangay.city,
        }),
      );
    } catch {
      setError("Your browser blocked local storage. Please allow it and try again.");
      return;
    }

    saveUserLocation(location);
    // If alerts are already on, point them to the new barangay.
    updatePushLocation(location).catch(() => {});
    window.dispatchEvent(
      new CustomEvent("kuryentsee:location-changed", { detail: { barangayId: selectedBarangay.id } }),
    );
    onComplete(location);
  };

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-slate-900/45 backdrop-blur-lg flex items-center justify-center px-4 py-6">
      <div className="w-full max-w-md my-auto">
        <form
          onSubmit={handleSubmit}
          className="bg-white/95 backdrop-blur-2xl border border-white/80 rounded-3xl shadow-2xl shadow-slate-950/30 overflow-hidden"
        >
          {/* Header */}
          <div className="bg-gradient-to-br from-blue-600 via-blue-600 to-sky-500 px-6 pt-6 pb-5 text-white">
            <div className="flex items-center justify-between gap-3">
              <img
                src={LOGO_SVG_URI}
                alt="KuryentSee Logo"
                className="h-11 w-auto object-contain drop-shadow-sm"
              />
              <span className="inline-flex items-center gap-1.5 rounded-full bg-white/20 px-3 py-1 text-[11px] font-bold uppercase tracking-wider backdrop-blur-sm">
                <MapPin className="size-3.5" />
                Cebu
              </span>
            </div>
            <h1 className="mt-4 text-[22px] leading-tight font-extrabold tracking-tight">
              {isEditing ? "Change your area" : "Where are you located?"}
            </h1>
            <p className="mt-1.5 text-[13px] leading-relaxed text-blue-50/95">
              KuryentSee is available in Cebu for now, with other areas coming soon. Pick your
              municipality and barangay so we can show power updates for your area and send
              alerts only for your barangay.
            </p>
          </div>

          {/* Body */}
          <div className="p-5 sm:p-6 space-y-5">
            {/* 1. Municipality */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label htmlFor="city" className="flex items-center gap-2 text-[13px] font-bold text-slate-800">
                  <span className="flex size-6 items-center justify-center rounded-full bg-blue-100 text-blue-700">
                    <Building2 className="size-3.5" />
                  </span>
                  Municipality / City
                </label>
                <span className="text-[11px] font-semibold text-slate-400">Step 1 of 2</span>
              </div>
              <div className="relative">
                <select
                  id="city"
                  value={city}
                  onChange={(e) => {
                    setCity(e.target.value);
                    setBarangayId("");
                  }}
                  className="w-full h-12 appearance-none rounded-xl border border-slate-300 bg-white pl-3.5 pr-10 text-[15px] font-medium text-slate-900 outline-none transition-colors focus:border-blue-500 focus:ring-4 focus:ring-blue-100"
                >
                  <option value="">Select municipality or city</option>
                  {cebuCities.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
                <ChevronDown className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 size-4 text-slate-400" />
              </div>
            </div>

            {/* 2. Barangay */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label htmlFor="barangay" className="flex items-center gap-2 text-[13px] font-bold text-slate-800">
                  <span className="flex size-6 items-center justify-center rounded-full bg-blue-100 text-blue-700">
                    <Home className="size-3.5" />
                  </span>
                  Barangay
                </label>
                <span className="text-[11px] font-semibold text-slate-400">Step 2 of 2</span>
              </div>
              <div className="relative">
                <select
                  id="barangay"
                  value={barangayId}
                  disabled={!city}
                  onChange={(e) => setBarangayId(e.target.value)}
                  className="w-full h-12 appearance-none rounded-xl border border-slate-300 bg-white pl-3.5 pr-10 text-[15px] font-medium text-slate-900 outline-none transition-colors focus:border-blue-500 focus:ring-4 focus:ring-blue-100 disabled:bg-slate-100 disabled:text-slate-400 disabled:border-slate-200 disabled:cursor-not-allowed"
                >
                  <option value="">
                    {city ? "Select barangay" : "Choose a municipality or city first"}
                  </option>
                  {barangays.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
                <ChevronDown className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 size-4 text-slate-400" />
              </div>
              {!city && (
                <p className="text-[12px] text-slate-500">
                  Pick a municipality or city above to see its barangays.
                </p>
              )}
            </div>

            {/* Selected summary */}
            {selectedBarangay && (
              <div className="flex items-start gap-2.5 rounded-2xl border border-emerald-200 bg-emerald-50 px-3.5 py-3">
                <span className="mt-0.5 flex size-5 items-center justify-center rounded-full bg-emerald-500 text-white shrink-0">
                  <Check className="size-3.5" />
                </span>
                <div className="min-w-0">
                  <p className="text-[11px] font-bold uppercase tracking-wide text-emerald-700">
                    Your area
                  </p>
                  <p className="text-[13px] font-semibold text-emerald-900 leading-snug">
                    {selectedBarangay.name}, {city}, Cebu
                  </p>
                </div>
              </div>
            )}

            {error && (
              <p className="text-[12px] text-red-700 bg-red-50 border border-red-200 rounded-xl px-3 py-2.5">
                {error}
              </p>
            )}

            <div className="flex items-center gap-2 pt-0.5">
              {onCancel && (
                <button
                  type="button"
                  onClick={onCancel}
                  className="h-12 px-5 rounded-xl border border-slate-300 bg-white text-slate-700 text-sm font-bold hover:bg-slate-50 active:scale-[0.99] transition-all"
                >
                  Cancel
                </button>
              )}
              <button
                type="submit"
                disabled={!canContinue}
                className="flex-1 h-12 rounded-xl bg-blue-600 text-white text-sm font-bold flex items-center justify-center gap-2 shadow-lg shadow-blue-600/30 transition-all hover:bg-blue-700 active:scale-[0.99] disabled:bg-slate-200 disabled:text-slate-400 disabled:shadow-none disabled:cursor-not-allowed"
              >
                <MapPin className="size-4" />
                {isEditing ? "Save Location" : "Continue to Map"}
              </button>
            </div>

            <p className="text-[11px] text-center leading-relaxed text-slate-500">
              Saved on this device only. Alerts will be sent only for your barangay. Use
              "Change area" in the map header to update it later.
            </p>
          </div>
        </form>
      </div>
    </div>
  );
}
