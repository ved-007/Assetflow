import { randomUUID, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { config } from "./config";

export class HttpError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: Record<string, unknown>) {
    super(message);
  }
}

export function commandOrigin(request: Request) {
  if (request.headers.get("origin") !== new URL(config().BETTER_AUTH_URL).origin) {
    throw new HttpError(403, "INVALID_ORIGIN", "Open AssetFlow in its own tab and try again.");
  }
}

export async function parseBody<S extends z.ZodType>(request: Request, schema: S): Promise<z.infer<S>> {
  if (!request.headers.get("content-type")?.match(/^application\/json(?:;|$)/i)) {
    throw new HttpError(422, "INVALID_INPUT", "Send a JSON request.");
  }
  const data = await request.json().catch(() => null);
  const result = schema.safeParse(data);
  if (!result.success) throw new HttpError(422, "INVALID_INPUT", result.error.issues[0].message);
  return result.data;
}

export async function handle(work: () => Promise<Response>) {
  const requestId = randomUUID();
  const started = performance.now();
  try {
    const response = await work();
    response.headers.set("X-Request-Id", requestId);
    if (process.env.NODE_ENV === "production") console.info(JSON.stringify({
      requestId, status: response.status, elapsedMs: Math.round(performance.now() - started),
    }));
    return response;
  } catch (error) {
    const known = error instanceof HttpError;
    const status = known ? error.status : 500;
    if (!known || status === 403 || process.env.NODE_ENV === "production") console[known ? "warn" : "error"](JSON.stringify({
      requestId, status, error: known ? error.code : "UNEXPECTED", elapsedMs: Math.round(performance.now() - started),
    }));
    return NextResponse.json({
      error: {
        code: known ? error.code : "UNEXPECTED",
        message: known ? error.message : "We couldn’t complete that action. Try again.",
        requestId,
        retryable: !known,
        ...(known && error.details ? { details: error.details } : {}),
      },
    }, { status, headers: { "Cache-Control": "private, no-store", "X-Request-Id": requestId } });
  }
}

export function safeEquals(left: string, right: string) {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function safeDestination(value: string | undefined | null, fallback = "/workspace") {
  if (!value || !/^\/(?!\/)[^\\\u0000-\u0020]*$/.test(value)) return fallback;
  const base = "https://assetflow.invalid";
  const target = new URL(value, base);
  if (target.origin !== base) return fallback;
  const first = target.pathname.split("/")[1];
  return ["workspace", "dashboard", "assets", "organization", "custody", "bookings", "maintenance", "audits", "reports", "inbox", "activity"].includes(first)
    ? `${target.pathname}${target.search}`
    : fallback;
}
