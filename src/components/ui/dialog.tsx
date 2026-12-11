"use client";

import { X } from "lucide-react";
import { Dialog } from "radix-ui";
import { useEffect, useRef } from "react";

export function Modal({ label, description, trigger, open, onOpenChange, children }: {
  label: string; description: string; trigger: React.ReactElement; open: boolean; onOpenChange: (open: boolean) => void; children: React.ReactNode;
}) {
  const content = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open || !CSS.supports("selector(select:open)")) return;

    function dismissPickerFirst(event: KeyboardEvent) {
      // Keep Radix from dismissing the dialog and leave the browser's default picker action intact.
      if (event.key === "Escape" && content.current?.querySelector("select:open")) event.stopPropagation();
    }

    window.addEventListener("keydown", dismissPickerFirst, true);
    return () => window.removeEventListener("keydown", dismissPickerFirst, true);
  }, [open]);

  return <Dialog.Root open={open} onOpenChange={onOpenChange}>
    <Dialog.Trigger asChild>{trigger}</Dialog.Trigger>
    <Dialog.Portal>
      <Dialog.Overlay className="dialog-overlay" />
      <Dialog.Content className="dialog-card form-dialog" ref={content}>
        <header className="modal-header"><Dialog.Title>{label}</Dialog.Title><Dialog.Close className="icon-control" aria-label="Close dialog"><X size={19} /></Dialog.Close></header>
        <Dialog.Description>{description}</Dialog.Description>
        {children}
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
