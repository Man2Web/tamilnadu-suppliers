"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";

/** Deliveries due today or late, for the number beside "Deliveries due" in the menu. */
export function useAlertCount(enabled: boolean): number {
  const [count, setCount] = useState(0);
  const pathname = usePathname();
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    fetch("/api/alerts?countOnly=1", { credentials: "include" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!cancelled && d && typeof d.dueCount === "number") setCount(d.dueCount);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [enabled, pathname]);
  return count;
}
