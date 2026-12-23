import { NextRequest, NextResponse } from "next/server";
import { auth, allowsEnrollment } from "@/server/auth/auth";
import { config } from "@/server/config";
import { authForms, type AuthForm } from "@/server/auth/forms";
import { HttpError, commandOrigin, handle, parseBody } from "@/server/http";

type Context = { params: Promise<{ path: string[] }> };

export function GET(request: NextRequest, context: Context) {
  return handle(async () => {
    const path = (await context.params).path.join("/");
    if (path !== "verify-email" && !/^reset-password\/[\w-]+$/.test(path)) {
      throw new HttpError(404, "NOT_FOUND", "That account action is unavailable.");
    }

    const url = new URL(request.url);
    url.searchParams.set("callbackURL", new URL(path === "verify-email" ? "/login?verified=1" : "/reset-password", config().BETTER_AUTH_URL).href);
    return (await auth()).handler(new Request(url, { headers: request.headers }));
  });
}

export function POST(request: NextRequest, context: Context) {
  return handle(async () => {
    commandOrigin(request);
    const path = (await context.params).path.join("/") as AuthForm;
    if (!Object.hasOwn(authForms, path)) {
      throw new HttpError(404, "NOT_FOUND", "That account action is unavailable.");
    }
    const data = await parseBody(request, authForms[path]);
    if (!config().MAIL_ENABLED && (path === "sign-up/email" || path === "send-verification-email" || path === "request-password-reset")) {
      throw new HttpError(503, "MAIL_UNAVAILABLE", "Account email is unavailable. Contact your administrator.");
    }
    if (path === "sign-up/email" && "email" in data && !allowsEnrollment(data.email)) {
      throw new HttpError(403, "ENROLLMENT_RESTRICTED", "Use an email address from your organization.");
    }
    if (path === "sign-up/email" || path === "send-verification-email") Object.assign(data, { callbackURL: "/login?verified=1" });
    if (path === "request-password-reset") Object.assign(data, { redirectTo: "/reset-password" });
    const headers = new Headers(request.headers);
    headers.delete("content-length");
    const response = await (await auth()).handler(new Request(request.url, {
      method: "POST", headers, body: JSON.stringify(data),
    }));
    if (response.ok && path === "request-password-reset") {
      return NextResponse.json({ message: "If an account matches that address, you’ll receive a password reset link." });
    }
    return response;
  });
}
