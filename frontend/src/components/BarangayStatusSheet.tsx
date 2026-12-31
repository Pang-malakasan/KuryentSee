import { useEffect, useMemo } from "react";
import { MapPin, Clock3, RefreshCw, ShieldCheck } from "lucide-react";
import type { OutageLocation } from "@/data/outages";

type Category = "brownout" | "maintenance" | "potential" | "normal";

function getCategory(status: string): Category {
  const s = status.toLowerCase();
  if (s.includes("brownout") || s.includes("emergency") || s.includes("blackout")) return "brownout";
  if (s.includes("potential")) return "potential";
  if (s.includes("maintenance") || s.includes("repair") || s.includes("scheduled")) return "maintenance";
  return "normal";
}

const CEB_DAYS = ["Linggo", "Lunes", "Martes", "Miyerkules", "Huwebes", "Biyernes", "Sabado"];

function parseRemaining(tr?: string): { mins: number; label: string } | null {
  if (!tr) return null;
  const hm = tr.match(/(\d+)\s*h\s*(?:(\d+)\s*m)?/i);
  if (hm && parseInt(hm[1], 10) > 0) {
    const h = parseInt(hm[1], 10);
    const m = hm[2] ? parseInt(hm[2], 10) : 0;
    return { mins: h * 60 + m, label: m > 0 ? `${h}h ${m}m` : `${h}h` };
  }
  const onlyM = tr.match(/(\d+)\s*m\s*left/i);
  if (onlyM) {
    const m = parseInt(onlyM[1], 10);
    return { mins: m, label: `${m}m` };
  }
  return null;
}

function parseUntil(tr?: string): string | null {
  const m = tr?.match(/until\s+([0-9]{1,2}:[0-9]{2}\s*(?:AM|PM))/i);
  return m ? m[1].toUpperCase() : null;
}

function parseDuration(text?: string): number | null {
  if (!text) return null;
  const h = text.match(/(\d+)\s*h/i);
  const m = text.match(/(\d+)\s*m/i);
  if (h || m) return (h ? parseInt(h[1], 10) * 60 : 0) + (m ? parseInt(m[1], 10) : 0);
  return null;
}

function formatTime(d: Date): string {
  return d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
}

function formatDuration(mins: number): string {
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m > 0 ? `${h}h ${m}m` : `${h}h`;
}

const TONE: Record<
  Category,
  { text: string; chipBg: string; chipBorder: string; dot: string; bar: string; title: string; note: string; adTitle: string }
> = {
  brownout: {
    text: "text-red-700",
    chipBg: "bg-red-50",
    chipBorder: "border-red-200",
    dot: "bg-red-500",
    bar: "from-amber-500 to-red-500",
    title: "Emergency interruption",
    note: "Gikumpirma nga advisory",
    adTitle: "Emergency interruption",
  },
  maintenance: {
    text: "text-amber-700",
    chipBg: "bg-amber-50",
    chipBorder: "border-amber-200",
    dot: "bg-amber-500",
    bar: "from-amber-400 to-amber-500",
    title: "Scheduled maintenance",
    note: "Gikumpirma nga advisory",
    adTitle: "Scheduled maintenance",
  },
  potential: {
    text: "text-blue-700",
    chipBg: "bg-blue-50",
    chipBorder: "border-blue-200",
    dot: "bg-blue-500",
    bar: "from-sky-400 to-blue-500",
    title: "Potential outage",
    note: "Gikumpirma nga advisory",
    adTitle: "Potential outage",
  },
  normal: {
    text: "text-emerald-700",
    chipBg: "bg-emerald-50",
    chipBorder: "border-emerald-200",
    dot: "bg-emerald-500",
    bar: "from-emerald-400 to-emerald-500",
    title: "Normal Power",
    note: "Walay aktibong outage",
    adTitle: "",
  },
};

interface BarangayStatusSheetProps {
  outage: OutageLocation;
  onClose: () => void;
}

export function BarangayStatusSheet({ outage, onClose }: BarangayStatusSheetProps) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const info = useMemo(() => {
    const cat = getCategory(outage.status);
    const remaining = outage.isUpcoming ? null : parseRemaining(outage.timeRemaining);
    const rawDate = outage.dateEffective ? new Date(outage.dateEffective) : null;
    const started = rawDate && !Number.isNaN(rawDate.getTime()) ? rawDate : null;
    const dayName = started ? CEB_DAYS[started.getDay()] : "";
    const startedTime = started ? formatTime(started) : null;

    const durationMins =
      parseDuration(outage.duration) ??
      (remaining ? remaining.mins : null) ??
      null;

    let returnTime = parseUntil(outage.timeRemaining);
    if (!returnTime && started && durationMins) {
      returnTime = formatTime(new Date(started.getTime() + durationMins * 60000));
    }

    const progress =
      remaining && durationMins && durationMins > 0
        ? Math.min(0.96, Math.max(0.06, 1 - remaining.mins / durationMins))
        : 0.45;

    const statusLabel =
      outage.isUpcoming
        ? "Scheduled"
        : cat === "brownout"
          ? "Brownout"
          : cat === "maintenance"
            ? "Maintenance"
            : cat === "potential"
              ? "Potential Outage"
              : outage.status || "Normal Power";

    return {
      cat,
      tone: TONE[cat],
      remaining,
      started,
      dayName,
      startedTime,
      durationMins,
      returnTime,
      progress,
      statusLabel,
    };
  }, [outage]);

  const { cat, tone, remaining, dayName, startedTime, durationMins, returnTime, progress, statusLabel } = info;
  const shortName = outage.name.replace(/^Barangay\s+/i, "");
  const isNormal = cat === "normal";

  return (
    <>
      {/* Backdrop */}
      <div
        className="fixed inset-0 z-[60] bg-slate-900/50 backdrop-blur-sm animate-in fade-in duration-200 md:hidden"
        onClick={onClose}
        aria-hidden="true"
      />

      {/* Bottom sheet */}
      <section
        role="dialog"
        aria-modal="true"
        aria-label={`${outage.name} status`}
        className="fixed inset-x-0 bottom-0 z-[61] mx-auto w-full max-w-md animate-in slide-in-from-bottom duration-300 md:hidden"
      >
        <div className="max-h-[84vh] overflow-y-auto overscroll-contain rounded-t-[28px] bg-white px-[18px] pb-5 pt-3 shadow-[0_-30px_60px_rgba(0,0,0,0.45)]">
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="mx-auto block h-1.5 w-11 rounded-full bg-slate-300 transition-colors hover:bg-slate-400"
          />

          {/* Header */}
          <div className="mt-3.5 flex items-center gap-2.5">
            <MapPin className="size-[22px] shrink-0 text-blue-600" strokeWidth={2.4} />
            <div className="min-w-0 flex-1">
              <h2 className="truncate text-[17px] font-extrabold leading-tight tracking-tight text-slate-900">
                {outage.name}
              </h2>
              <p className="mt-0.5 text-[12.5px] font-semibold leading-tight text-slate-500">{outage.city}</p>
            </div>
            <span
              className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11.5px] font-extrabold ${tone.chipBg} ${tone.chipBorder} ${tone.text}`}
            >
              <span className={`size-[7px] rounded-full ${tone.dot}`} />
              {statusLabel}
            </span>
          </div>

          {isNormal ? (
            <div className="mt-4 rounded-2xl border border-emerald-200 bg-emerald-50/70 px-4 py-3.5">
              <div className="text-[10px] font-extrabold uppercase tracking-[0.12em] text-emerald-700/80">
                Status sa kuryente
              </div>
              <div className="mt-0.5 text-[28px] font-extrabold leading-tight tracking-tight text-emerald-800">
                Normal Power
              </div>
              <p className="mt-1 text-[12.5px] font-semibold leading-snug text-emerald-800/80">
                Walay aktibong outage karon sa barangay nga ito.
              </p>
            </div>
          ) : (
            <div className="mt-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-[10px] font-extrabold uppercase tracking-[0.12em] text-slate-500">
                    Nahabilin nga oras
                  </div>
                  <div className="mt-0.5 flex items-baseline gap-1.5">
                    {remaining ? (
                      <>
                        <span className="text-[36px] font-extrabold leading-none tracking-tight text-slate-900">
                          {remaining.label}
                        </span>
                        <span className="text-[13px] font-bold text-slate-400">left</span>
                      </>
                    ) : (
                      <span className="text-[22px] font-extrabold leading-tight tracking-tight text-slate-900">
                        {outage.isUpcoming ? "Scheduled" : statusLabel}
                      </span>
                    )}
                  </div>
                </div>
                <span
                  className={`mt-1 rounded-full border px-2.5 py-1 text-[10.5px] font-extrabold ${tone.chipBg} ${tone.chipBorder} ${tone.text}`}
                >
                  {statusLabel}
                </span>
              </div>

              <div className="mt-2.5 h-2 overflow-hidden rounded-full bg-slate-200">
                <div
                  className={`h-full rounded-full bg-gradient-to-r ${tone.bar}`}
                  style={{ width: `${progress * 100}%` }}
                />
              </div>

              <div className="mt-2 flex items-end justify-between gap-2">
                <div>
                  <div className="text-[9.5px] font-extrabold uppercase tracking-[0.1em] text-slate-400">
                    Nagsugod
                  </div>
                  <div className="text-[13.5px] font-extrabold text-slate-700">{startedTime ?? "—"}</div>
                </div>
                <div className="text-right">
                  <div className="text-[9.5px] font-extrabold uppercase tracking-[0.1em] text-slate-400">
                    Mobalik
                  </div>
                  <div className={`text-[13.5px] font-extrabold ${tone.text}`}>
                    {returnTime ? `~${returnTime}` : "—"}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Detail rows */}
          <div className="mt-4 space-y-3">
            {!isNormal && (
              <div className="flex items-center gap-3 border-b border-slate-100 pb-3">
                <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-amber-50 text-amber-600">
                  <Clock3 className="size-[17px]" />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="text-[10.5px] font-bold uppercase tracking-[0.08em] text-slate-400">
                    Nagsugod
                  </div>
                  <div className="text-[13.5px] font-bold leading-snug text-slate-900">
                    {startedTime ? `${startedTime} · ${dayName}` : "Wala pa mahibaloi"}
                  </div>
                </div>
              </div>
            )}

            {!isNormal && (
              <div className="flex items-center gap-3 border-b border-slate-100 pb-3">
                <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-blue-600">
                  <RefreshCw className="size-[17px]" />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="text-[10.5px] font-bold uppercase tracking-[0.08em] text-slate-400">
                    Tingali mobalik
                  </div>
                  <div className="text-[13.5px] font-bold leading-snug text-slate-900">
                    {returnTime ?? "—"}
                  </div>
                  {durationMins ? (
                    <div className="text-[10.5px] font-semibold text-slate-400">
                      {formatDuration(durationMins)} gikan sa nagsugod
                    </div>
                  ) : null}
                </div>
              </div>
            )}

            <div className="flex items-center gap-3">
              <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600">
                <ShieldCheck className="size-[17px]" />
              </span>
              <div className="min-w-0 flex-1">
                <div className="text-[10.5px] font-bold uppercase tracking-[0.08em] text-slate-400">
                  Tinubdan
                </div>
                <div className="text-[13.5px] font-bold leading-snug text-slate-900">CEBECO II Official</div>
                <div className="text-[10.5px] font-semibold text-slate-400">{tone.note}</div>
              </div>
            </div>
          </div>

          {/* Advisory */}
          {!isNormal && (
            <div className="mt-3 rounded-2xl border border-amber-200 bg-amber-50/70 px-3.5 py-2.5">
              <div className="text-[10px] font-extrabold uppercase tracking-[0.08em] text-amber-800">
                Advisory
              </div>
              <div className="mt-0.5 text-[12.5px] font-bold leading-snug text-amber-900">
                {tone.adTitle} · {shortName}
              </div>
              {outage.reason ? (
                <div className="mt-0.5 text-[11px] font-medium leading-snug text-amber-900/80">{outage.reason}</div>
              ) : null}
              <div className="mt-0.5 text-[10.5px] font-semibold text-amber-700">
                Gipahibalo sa CEBECO II
                {startedTime ? ` · ${dayName}, ${startedTime}` : ""}
              </div>
            </div>
          )}

          {/* Primary action */}
          <button
            type="button"
            onClick={onClose}
            className="mt-4 flex h-12 w-full items-center justify-center rounded-xl bg-blue-600 text-[14.5px] font-bold text-white shadow-[0_14px_24px_-14px_rgba(37,99,235,0.9)] transition-colors active:bg-blue-700"
          >
            Tan-awa sa mapa
          </button>
        </div>
      </section>
    </>
  );
}
