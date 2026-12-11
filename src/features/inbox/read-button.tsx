"use client";

import { useRouter } from "next/navigation";
import { Check } from "lucide-react";
import { useCommand } from "@/hooks/use-command";

export function MarkRead({ id, version }: { id: string; version: number }) {
  const router = useRouter();
  const command = useCommand();
  return <div>
    <button type="button" className="button secondary" disabled={command.isPending} onClick={async () => {
      if (await command.submit(`/api/v1/notifications/${id}`, "PATCH", { expectedVersion: version })) router.refresh();
    }}><Check size={15} aria-hidden="true" />{command.isPending ? "Saving…" : "Mark read"}</button>
    {command.error && <p className="notice danger" role="alert">{command.error}</p>}
  </div>;
}
