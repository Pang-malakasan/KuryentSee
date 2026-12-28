import { useEffect } from "react";
import { Download, X } from "lucide-react";
import type { UserLocation } from "@/lib/location";
import { enablePush, isPushSupported } from "@/lib/push";
import { installHelpMessage, promptInstall } from "@/lib/pwaInstall";

interface InstallPromptToastProps {
  location: UserLocation;
  onClose: () => void;
}

// Small popup shown for 3 seconds after the user picks their area.
// Lets them install the app and then asks to allow barangay alerts.
export default function InstallPromptToast({ location, onClose }: InstallPromptToastProps) {
  useEffect(() => {
    const timer = window.setTimeout(onClose, 3000);
    return () => window.clearTimeout(timer);
  }, [onClose]);

  const handleInstall = async () => {
    onClose();
    const outcome = await promptInstall();
    if (outcome === "unavailable") {
      window.alert(installHelpMessage());
    }
    if (outcome !== "dismissed" && isPushSupported()) {
      try {
        await enablePush(location);
      } catch {
        // Notification permission or push setup can fail; ignore here.
      }
    }
  };

  return (
    <div className="fixed bottom-24 md:bottom-6 left-1/2 -translate-x-1/2 z-[60] w-[calc(100%-1.5rem)] max-w-sm pointer-events-auto animate-in fade-in slide-in-from-bottom-3 duration-300">
      <div className="flex items-center gap-2.5 rounded-2xl bg-slate-900/95 text-white shadow-2xl shadow-slate-900/30 border border-white/10 backdrop-blur-md pl-3.5 pr-2 py-2.5">
        <div className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-blue-600 text-white">
          <Download className="size-4" />
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-[13px] font-bold leading-tight">Install KuryentSee</p>
          <p className="text-[11px] text-slate-300 leading-tight mt-0.5">
            Get alerts only for your barangay.
          </p>
        </div>
        <button
          type="button"
          onClick={handleInstall}
          className="shrink-0 rounded-xl bg-blue-500 hover:bg-blue-400 active:scale-95 px-3 py-2 text-[12px] font-bold text-white transition-all"
        >
          Install app
        </button>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close install prompt"
          className="shrink-0 flex items-center justify-center size-7 rounded-full text-slate-400 hover:text-white hover:bg-white/10"
        >
          <X className="size-3.5" />
        </button>
      </div>
    </div>
  );
}
