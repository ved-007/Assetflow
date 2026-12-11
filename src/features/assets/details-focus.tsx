"use client";

import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { X } from "lucide-react";

const focusKey = "assetflow-close-details";

export function CloseDetails({ assetId, href }: { assetId: string; href: string }) {
  const router = useRouter();
  const closeButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    closeButton.current?.focus({ preventScroll: true });
    function close(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.defaultPrevented || document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      try { sessionStorage.setItem(focusKey, assetId); } catch {}
      router.replace(href, { scroll: false });
    }
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [assetId, href, router]);

  return <button className="icon-control" type="button" aria-label="Close asset details" ref={closeButton} onClick={() => {
    try { sessionStorage.setItem(focusKey, assetId); } catch {}
    router.replace(href, { scroll: false });
  }}><X size={20} /></button>;
}

export function RestoreAssetFocus() {
  useEffect(() => {
    try {
      const id = sessionStorage.getItem(focusKey);
      if (!id) return;
      sessionStorage.removeItem(focusKey);
      document.getElementById(`asset-trigger-${id}`)?.focus({ preventScroll: true });
    } catch {}
  }, []);
  return null;
}
