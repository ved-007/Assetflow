"use client";

import { sendRequest } from "@/client/request";
import { useState, type FormEvent } from "react";
import { useHydrated } from "@/hooks/use-hydrated";
import { ArrowRight, Eye, EyeOff } from "lucide-react";
import Link from "next/link";

type Mode = "login" | "signup" | "forgot" | "reset";
type Props = { mode: Mode; destination?: string; verificationError?: boolean; verified?: boolean; token?: string; enrollment?: boolean; emailEnabled?: boolean };
const forms = {
  login: { title: "Sign in", intro: "Enter your workspace account details.", button: "Sign in", endpoint: "sign-in/email" },
  signup: { title: "Create an account", intro: "New accounts start with Employee access. Use your organization’s email address.", button: "Create account", endpoint: "sign-up/email" },
  forgot: { title: "Reset your password", intro: "Enter the email address associated with your account.", button: "Send reset link", endpoint: "request-password-reset" },
  reset: { title: "Set a new password", intro: "Use at least 12 characters.", button: "Save password", endpoint: "reset-password" },
} as const;

export function AccessForm({ mode, destination = "/dashboard", verificationError, verified, token, enrollment = false, emailEnabled = false }: Props) {
  const [reveal, setReveal] = useState(false);
  const hydrated = useHydrated();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(verificationError ? "This verification link is invalid or expired. Request a new link." : "");
  const [notice, setNotice] = useState(verified ? "Email verified. You can sign in." : "");
  const info = forms[mode];
  const hasPassword = mode !== "forgot";

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    const resend = (event.nativeEvent as SubmitEvent).submitter?.getAttribute("value") === "resend";
    const data = Object.fromEntries(new FormData(event.currentTarget));
    if (resend) {
      delete data.password;
      if (!event.currentTarget.querySelector<HTMLInputElement>("[name=email]")?.reportValidity()) { setBusy(false); return; }
    }
    if (mode === "reset") data.token = token ?? "";
    try {
      const response = await sendRequest(`/api/v1/auth/${resend ? "send-verification-email" : info.endpoint}`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data),
      });
      const result = await response.json();
      if (!response.ok) {
        setError(result.error?.message ?? result.message ?? "We couldn’t complete that action. Try again.");
        return;
      }
      if (resend) { setNotice("If your account needs verification, check your inbox for a new link."); return; }
      if (mode === "login") window.location.assign(destination);
      if (mode === "signup") setNotice("Check your inbox for a verification link, then sign in.");
      if (mode === "forgot") setNotice(result.message);
      if (mode === "reset") setNotice("Your password is saved. Sign in with your new password.");
    } catch (error) {
      setError(error instanceof DOMException && error.name === "TimeoutError"
        ? "The server took too long to respond. Reload to check your session before trying again."
        : "The connection was interrupted. Try again.");
    }
    finally { setBusy(false); }
  }

  return <div className="access-form">
    <h1>{info.title}</h1>
    <p className="page-intro">{info.intro}</p>
    <p role="status" className={notice ? "notice" : "sr-only"}>{notice}</p>
    {error && <p role="alert" className="notice danger">{error}</p>}
    {mode === "reset" && !token ? <p className="notice danger">This reset link is missing or expired. <Link href="/forgot-password">Request a new link</Link>.</p> :
      <form method="post" onSubmit={submit} className="form-stack">
        {mode === "signup" && <label>Full name<input name="name" required minLength={2} maxLength={100} autoComplete="name" /></label>}
        {mode !== "reset" && <label>Email address<input name="email" type="email" placeholder="you@company.com" autoComplete="email" spellCheck={false} required maxLength={254} /></label>}
        {hasPassword && <div>
          <div className="label-row"><label htmlFor="password">{mode === "reset" ? "New password" : "Password"}</label>
            {mode === "login" && emailEnabled && <Link href="/forgot-password">Forgot password?</Link>}</div>
          <div className="password-input"><input id="password" name={mode === "reset" ? "newPassword" : "password"} type={reveal ? "text" : "password"}
            autoComplete={mode === "login" ? "current-password" : "new-password"} minLength={mode === "login" ? undefined : 12} maxLength={128} required />
            <button type="button" className="icon-control" aria-label={reveal ? "Hide password" : "Show password"} aria-pressed={reveal} onClick={() => setReveal(!reveal)}>
              {reveal ? <EyeOff size={17} /> : <Eye size={17} />}
            </button>
          </div>
        </div>}
        <button className="button primary" type="submit" disabled={!hydrated || busy}>{busy ? "Please wait…" : info.button}<ArrowRight size={16} aria-hidden="true" /></button>
        {mode === "login" && emailEnabled && <button className="button secondary" type="submit" disabled={!hydrated || busy} value="resend" formNoValidate>Resend verification email</button>}
      </form>}
    {mode === "login" ? <>
      {enrollment && <p className="access-links">New to AssetFlow? <Link href="/signup">Create an account</Link></p>}
    </> : <p className="access-links"><Link href="/login">Back to sign in</Link></p>}
  </div>;
}
