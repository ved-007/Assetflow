"use client";

import { useSyncExternalStore } from "react";
import { Monitor, Moon, Sun } from "lucide-react";
import { useHydrated } from "@/hooks/use-hydrated";

type Theme = "light" | "dark" | "system";
const key = "assetflow-theme";
const change = "assetflow-theme-change";

function getTheme(): Theme {
  return document.documentElement.dataset.theme as Theme || "system";
}

function subscribe(callback: () => void) {
  window.addEventListener(change, callback);
  return () => window.removeEventListener(change, callback);
}

export function ThemePicker() {
  const hydrated = useHydrated();
  const mode = useSyncExternalStore(subscribe, getTheme, () => "system" as const);
  const Icon = mode === "system" ? Monitor : mode === "dark" ? Moon : Sun;
  return <label className="theme-picker">
    <Icon size={15} aria-hidden="true" />
    <select aria-label="Color theme" value={mode} disabled={!hydrated} onChange={(event) => {
      const value = event.target.value;
      document.documentElement.dataset.theme = value;
      try { localStorage.setItem(key, value); } catch {}
      window.dispatchEvent(new Event(change));
    }}>
      <option value="system">System</option><option value="light">Light</option><option value="dark">Dark</option>
    </select>
  </label>;
}
