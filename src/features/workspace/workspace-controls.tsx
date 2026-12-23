"use client";

import { sendRequest } from "@/client/request";
import { usePathname } from "next/navigation";
import { useState, useEffect, useRef } from "react";
import { ChevronDown, Menu, X } from "lucide-react";
import { Dialog, DropdownMenu } from "radix-ui";
import { roleLabels, type Role } from "@/features/organization/roles";
import { useHydrated } from "@/hooks/use-hydrated";

type Member = { name: string; role: Role };

export function WorkspaceControls({ actor }: { actor: Member }) {
  const hydrated = useHydrated();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const initials = actor.name.split(/\s+/).slice(0, 2).map((word) => word[0]).join("");

  async function signOut() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const response = await sendRequest("/api/v1/auth/sign-out", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: "{}",
      });
      const result = await response.json();
      if (response.ok) window.location.replace(result.destination ?? "/login");
      else setError(result.error?.message ?? result.message ?? "We couldn’t complete that action. Try again.");
    } catch (error) {
      setError(error instanceof DOMException && error.name === "TimeoutError"
        ? "The server took too long to respond. Reload to check your session before trying again."
        : "The connection was interrupted. Try again.");
    }
    finally { setBusy(false); }
  }

  return <div className="workspace-controls">
    <DropdownMenu.Root>
      <DropdownMenu.Trigger className="actor-button" disabled={!hydrated || busy} aria-label={`Account menu for ${actor.name} ${roleLabels[actor.role]}`}>
        <span className="avatar" aria-hidden="true" data-initials={initials} />
        <span className="actor-text"><strong>{actor.name}</strong>{" "}<small>{roleLabels[actor.role]}</small></span>
        <ChevronDown size={15} aria-hidden="true" />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal><DropdownMenu.Content className="popover" align="end" sideOffset={8} collisionPadding={12}>
        <DropdownMenu.Item className="menu-item" onSelect={() => void signOut()}>Sign out</DropdownMenu.Item>
      </DropdownMenu.Content></DropdownMenu.Portal>
    </DropdownMenu.Root>
    {error && <p className="toolbar-error notice danger" role="alert">{error}</p>}
  </div>;
}

export function WorkspaceDrawer({ children }: { children: React.ReactNode }) {
  const hydrated = useHydrated();
  const path = usePathname();
  const [open, setOpen] = useState(false);
  const destination = useRef<string | null>(null);
  useEffect(() => {
    if (open || !destination.current || destination.current !== path) return;
    destination.current = null;
    const frame = requestAnimationFrame(() => {
      const heading = document.querySelector<HTMLElement>("main h1") ?? document.getElementById("main");
      if (heading) { heading.tabIndex = -1; heading.focus({ preventScroll: true }); }
    });
    return () => cancelAnimationFrame(frame);
  }, [open, path]);
  return <Dialog.Root key={path} open={open} onOpenChange={setOpen}>
    <Dialog.Trigger className="icon-control sidebar-toggle" aria-label="Open navigation" disabled={!hydrated}><Menu size={21} /></Dialog.Trigger>
    <Dialog.Portal>
      <Dialog.Overlay className="dialog-overlay" />
      <Dialog.Content className="workspace-drawer" onClick={event => {
        const link = (event.target as Element).closest("a");
        if (link && !event.ctrlKey && !event.metaKey) {
          destination.current = link.pathname;
          setOpen(false);
        }
      }}>
        <header><Dialog.Title>Navigation</Dialog.Title><Dialog.Close className="icon-control" aria-label="Close navigation"><X size={20} /></Dialog.Close></header>
        <Dialog.Description className="sr-only">AssetFlow workspace pages</Dialog.Description>
        {children}
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
