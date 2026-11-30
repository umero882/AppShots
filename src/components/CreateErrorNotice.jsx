import { useEffect, useRef } from "react";
import { Link } from "react-router-dom";
import { AlertTriangle, Crown } from "lucide-react";

/**
 * Why a new project didn't open. Every create path (template, blank, screenshot
 * drop, duplicate, A/B variant) used to swallow its error, so a free account
 * with full storage clicked "New project" and nothing happened — no reason, no
 * way forward. A storage block on the free plan comes with the upgrade; any other
 * failure at least says what went wrong.
 */
export default function CreateErrorNotice({ error, onDismiss }) {
  const ref = useRef(null);
  // The notice sits at the top of the page, but the click that failed may be a
  // long scroll down a gallery — off-screen would be silent all over again.
  useEffect(() => {
    if (error) ref.current?.scrollIntoView?.({ behavior: "smooth", block: "nearest" });
  }, [error]);

  if (!error) return null;
  const storageFull = error.code === "storage-quota-exceeded";
  const offerUpgrade = storageFull && error.plan === "free";
  const title = offerUpgrade
    ? "Your free plan’s storage is full"
    : storageFull
      ? "Your storage is full"
      : "Couldn’t create the project";

  return (
    <div
      ref={ref}
      role="alert"
      className="mb-6 scroll-mt-24 flex flex-wrap items-center gap-3 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-200"
    >
      <AlertTriangle size={18} className="shrink-0 text-red-300" />
      <span className="min-w-0 flex-1">
        <span className="block font-semibold text-white">{title}</span>
        <span className="block text-red-200/90">{error.message || "Something went wrong. Please try again."}</span>
      </span>
      <span className="flex shrink-0 items-center gap-3">
        {offerUpgrade && (
          <Link to="/pricing" className="btn-primary px-3 py-1.5 text-sm">
            <Crown size={14} /> Upgrade to Pro
          </Link>
        )}
        <button type="button" onClick={onDismiss} className="text-red-300/70 hover:text-red-100">
          Dismiss
        </button>
      </span>
    </div>
  );
}
