import { describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  sendMail: vi.fn(),
  betterAuth: vi.fn((options: unknown) => ({ options })),
}));
vi.mock("server-only", () => ({}));
vi.mock("better-auth", () => ({ betterAuth: mocks.betterAuth }));
vi.mock("nodemailer", () => ({ default: { createTransport: () => ({ sendMail: mocks.sendMail }) } }));
vi.mock("@/server/config", () => ({ config: () => ({
  MAIL_ENABLED: true, SMTP_URL: "smtp://localhost:1025", MAIL_FROM: "assetflow@example.test",
  BETTER_AUTH_URL: "https://assetflow.example", BETTER_AUTH_SECRET: "a".repeat(64),
  ORGANIZATION_DOMAINS: new Set(["assetflow.com"]),
  ORGANIZATION_EMAILS: new Set(["person@example.test"]),
}) }));
vi.mock("@/server/db/client", () => ({ database: vi.fn(), runtimePool: vi.fn() }));
import { allowsEnrollment, auth } from "../../src/server/auth/auth";

type Send = (input: { user: { email: string }; url: string }) => Promise<void>;
type Options = { emailAndPassword: { sendResetPassword: Send }; emailVerification: { sendVerificationEmail: Send } };

describe("serverless account mail", () => {
  it("allows an individual address without allowing its entire domain", () => {
    expect(allowsEnrollment("PERSON@example.test")).toBe(true);
    expect(allowsEnrollment("other@example.test")).toBe(false);
    expect(allowsEnrollment("user@assetflow.com")).toBe(true);
  });

  it("waits for verification and reset delivery before completing the hook", async () => {
    const options = (await auth() as unknown as { options: Options }).options;
    for (const send of [options.emailVerification.sendVerificationEmail, options.emailAndPassword.sendResetPassword]) {
      let complete!: () => void;
      mocks.sendMail.mockReturnValueOnce(new Promise<void>((resolve) => { complete = resolve; }));
      let finished = false;
      const pending = send({ user: { email: "user@assetflow.com" }, url: "https://assetflow.example/verify-email?token=test" }).then(() => { finished = true; });
      await Promise.resolve();
      await Promise.resolve();
      expect(finished).toBe(false);
      complete();
      await pending;
      expect(finished).toBe(true);
    }
  });

  it("keeps reset responses generic when transport delivery fails", async () => {
    const options = (await auth() as unknown as { options: Options }).options;
    mocks.sendMail.mockRejectedValueOnce(new Error("private SMTP diagnostics"));
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await expect(options.emailAndPassword.sendResetPassword({ user: { email: "user@assetflow.com" }, url: "https://assetflow.example/reset-password" })).resolves.toBeUndefined();
      expect(JSON.stringify(log.mock.calls)).not.toContain("private SMTP diagnostics");
    } finally { log.mockRestore(); }
  });

  it("surfaces a delivery failure without exposing transport details", async () => {
    const options = (await auth() as unknown as { options: Options }).options;
    mocks.sendMail.mockRejectedValueOnce(new Error("private SMTP diagnostics"));
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await expect(options.emailVerification.sendVerificationEmail({ user: { email: "user@assetflow.com" }, url: "https://assetflow.example/verify-email" })).rejects.toMatchObject({ status: "SERVICE_UNAVAILABLE" });
      expect(JSON.stringify(log.mock.calls)).not.toContain("private SMTP diagnostics");
    } finally { log.mockRestore(); }
  });
});
