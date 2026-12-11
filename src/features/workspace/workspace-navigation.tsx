"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ArrowLeftRight, BarChart3, Boxes, Building2, CalendarClock, ClipboardList, History, LayoutGrid, Radio, Search, Wrench } from "lucide-react";
import { Modal } from "@/components/ui/dialog";
import type { Role } from "@/features/organization/roles";

export function WorkspaceNavigation({ role }: { role: Role }) {
  const path = usePathname();
  return <nav aria-label="Workspace">
    <p className="nav-label">Overview</p>
    <Link href="/workspace" className="nav-link" aria-current={path === "/workspace" ? "page" : undefined}><LayoutGrid size={17} aria-hidden="true" /> Workspace</Link>
    <Link href="/dashboard" className="nav-link" aria-current={path === "/dashboard" ? "page" : undefined}><Radio size={17} aria-hidden="true" /> Dashboard</Link>
    <Link href="/activity" className="nav-link" aria-current={path === "/activity" ? "page" : undefined}><History size={17} aria-hidden="true" /> Activity</Link>
    {role !== "employee" && <Link href="/reports" className="nav-link" aria-current={path === "/reports" ? "page" : undefined}><BarChart3 size={17} aria-hidden="true" /> Reports</Link>}
    <p className="nav-label">Operations</p>
    <Link href="/assets" className="nav-link" aria-current={path.startsWith("/assets") ? "page" : undefined}><Boxes size={17} aria-hidden="true" /> Assets</Link>
    <Link href="/custody" className="nav-link" aria-current={path === "/custody" ? "page" : undefined}><ArrowLeftRight size={17} aria-hidden="true" /> Custody</Link>
    <Link href="/bookings" className="nav-link" aria-current={path === "/bookings" ? "page" : undefined}><CalendarClock size={17} aria-hidden="true" /> Bookings</Link>
    <Link href="/maintenance" className="nav-link" aria-current={path === "/maintenance" ? "page" : undefined}><Wrench size={17} aria-hidden="true" /> Maintenance</Link>
    <Link href="/audits" className="nav-link" aria-current={path.startsWith("/audits") ? "page" : undefined}><ClipboardList size={17} aria-hidden="true" /> Audits</Link>
    {role === "admin" && <><p className="nav-label">Administration</p>
      <Link href="/organization" className="nav-link" aria-current={path === "/organization" ? "page" : undefined}><Building2 size={17} aria-hidden="true" /> Organization</Link></>}
  </nav>;
}

export function GlobalSearch() {
  const [open, setOpen] = useState(false);
  const router = useRouter();
  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setOpen((value) => !value);
      }
    }
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, []);
  return <Modal label="Search assets" description="Find an asset by tag, serial or name." open={open} onOpenChange={setOpen}
    trigger={<button className="button secondary universal-search" type="button" aria-label="Search assets Ctrl K" aria-keyshortcuts="Control+K Meta+K">
      <Search size={16} aria-hidden="true" /><span>Search assets</span>{" "}<kbd aria-hidden="true">Ctrl K</kbd>
    </button>}>
    <form className="form-stack" onSubmit={(event) => {
      event.preventDefault();
      const q = String(new FormData(event.currentTarget).get("q") ?? "").trim();
      setOpen(false);
      router.push(`/assets?${new URLSearchParams({ q })}`);
    }}>
      <label>Tag, serial or name<input name="q" type="search" required maxLength={160} /></label>
      <button className="button primary" type="submit">Search assets</button>
    </form>
  </Modal>;
}
