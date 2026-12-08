"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { clearNavigationPending, getBusyState, subscribeBusy, trackSidebarNavigation, withBusyTracking, withNavigationTracking } from "@/lib/busy-indicator";

const SHOW_DELAY_MS = 250;
const idle = { saving: false, navigating: false };

export function BusyOverlay() {
  const pathname = usePathname();
  const search = useSearchParams().toString();
  const router = useRouter();
  const busy = useSyncExternalStore(subscribeBusy, getBusyState, () => idle);
  const active = busy.saving || busy.navigating;
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const original = window.fetch;
    window.fetch = withBusyTracking(original.bind(window));
    return () => { window.fetch = original; };
  }, []);

  useEffect(() => {
    const handleClick = (event: MouseEvent) => trackSidebarNavigation(event, window.location.href);
    document.addEventListener("click", handleClick, true);
    return () => document.removeEventListener("click", handleClick, true);
  }, []);

  // Every client component shares this router instance, so wrapping it here covers each
  // form that navigates to the saved document after its write finishes.
  useEffect(() => {
    const { push, replace } = router;
    router.push = withNavigationTracking(push);
    router.replace = withNavigationTracking(replace);
    return () => { router.push = push; router.replace = replace; };
  }, [router]);

  useEffect(() => { clearNavigationPending(); }, [pathname, search]);
  useEffect(() => {
    if (!active) { setVisible(false); return; }
    const timer = setTimeout(() => setVisible(true), SHOW_DELAY_MS);
    return () => clearTimeout(timer);
  }, [active]);

  if (!active || !visible) return null;
  return (
    <div className="busy-overlay fixed inset-0 z-[1000] grid place-items-center bg-black/30 p-4" aria-busy="true">
      <style>{`@media print { .busy-overlay { display:none!important; } }`}</style>
      <div role="status" aria-live="polite" className="flex items-center gap-3 rounded-lg bg-white px-6 py-4 text-sm font-semibold text-[#17211b] shadow-lg">
        <span className="h-5 w-5 animate-spin rounded-full border-2 border-[#ccd5cd] border-t-[#0866ff]" aria-hidden="true" />
        {busy.saving ? "กำลังบันทึกข้อมูล กรุณารอสักครู่..." : "กำลังเปิดหน้า กรุณารอสักครู่..."}
      </div>
    </div>
  );
}
