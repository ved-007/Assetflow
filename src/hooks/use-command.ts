"use client";

import { sendRequest } from "@/client/request";
import { useRef, useState } from "react";

export function useCommand() {
  const last = useRef<{ id: string; payload: string } | null>(null);
  const lock = useRef(false);
  const [isPending, pending] = useState(false);
  const [error, setError] = useState("");
  const [details, setDetails] = useState<Record<string, unknown> | null>(null);

  async function submit<T>(url: string, method: "POST" | "PATCH" | "PUT", payload: object | FormData): Promise<T | null> {
    if (lock.current) return null;
    const multipart = payload instanceof FormData;
    const fingerprint = JSON.stringify(multipart ? [...payload].map(([key, value]) => [
      key,
      value instanceof File ? [value.name, value.size, value.type, value.lastModified] : value,
    ]) : payload);
    if (last.current?.payload !== fingerprint) last.current = { id: crypto.randomUUID(), payload: fingerprint };
    lock.current = true;
    pending(true);
    setError("");
    setDetails(null);
    try {
      const headers: Record<string, string> = { "Idempotency-Key": last.current.id };
      if (!multipart) headers["Content-Type"] = "application/json";
      const response = await sendRequest(url, { method, headers, body: multipart ? payload : fingerprint });
      const result = await response.json();
      if (!response.ok) {
        setError(result.error?.message ?? "The action failed. Try again.");
        setDetails(result.error?.details ?? null);
        if (response.status < 500) last.current = null;
        return null;
      }
      last.current = null;
      return result as T;
    } catch {
      setError("The connection was interrupted. Retry to check whether the change was saved.");
      return null;
    } finally { lock.current = false; pending(false); }
  }
  return { isPending, error, details, setError, submit };
}
