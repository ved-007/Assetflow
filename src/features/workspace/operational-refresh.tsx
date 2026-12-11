"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useTransition } from "react";

export function OperationalRefresh() {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const last = useRef(0);

  useEffect(() => {
    if (pending) return;
    if (!last.current) last.current = Date.now();
    const refresh = () => {
      if (document.visibilityState !== "visible" || !navigator.onLine) return;
      if (Date.now() - last.current < 10_000) return;
      last.current = Date.now();
      startTransition(() => router.refresh());
    };
    const interval = window.setInterval(refresh, 30_000);
    window.addEventListener("focus", refresh);
    window.addEventListener("online", refresh);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("online", refresh);
    };
  }, [pending, router]);
  return null;
}
