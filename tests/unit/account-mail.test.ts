import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const state = vi.hoisted(() => ({
  settings: { MAIL_ENABLED: false, BETTER_AUTH_URL: "https://assetflow.example" },
  handler: vi.fn(async () => Response.json({ ok: true })),
}));
vi.mock("@/server/config", () => ({ config: () => state.settings }));
vi.mock("@/server/auth/auth", () => ({
  auth: async () => ({ handler: state.handler }),
  allowsEnrollment: (email: string) => email.endsWith("@assetflow.com"),
}));
import { POST } from "../../src/app/api/v1/auth/[...path]/route";

function post(path: string, data: object, origin = "https://assetflow.example") {
  return POST(new NextRequest(`https://assetflow.example/api/v1/auth/${path}`, {
    method: "POST", headers: { origin, "Content-Type": "application/json" }, body: JSON.stringify(data),
  }), { params: Promise.resolve({ path: path.split("/") }) });
}

beforeEach(() => { state.settings.MAIL_ENABLED = false; state.handler.mockClear(); });

describe("account email availability", () => {
  it("blocks registration and reset before invoking the auth service when email is off", async () => {
    for (const [path, data] of [
      ["sign-up/email", { name: "Test User", email: "user@assetflow.com", password: "A sufficiently long password" }],
      ["request-password-reset", { email: "user@assetflow.com" }],
    ] as const) {
      const response = await post(path, data);
      expect(response.status).toBe(503);
      expect((await response.json()).error.code).toBe("MAIL_UNAVAILABLE");
    }
    expect(state.handler).not.toHaveBeenCalled();
  });

  it("continues to permit existing account login with email disabled", async () => {
    expect((await post("sign-in/email", { email: "user@assetflow.com", password: "password" })).status).toBe(200);
    expect(state.handler).toHaveBeenCalledOnce();
  });

  it("retains domain restrictions when email is enabled", async () => {
    state.settings.MAIL_ENABLED = true;
    const response = await post("sign-up/email", { name: "Test User", email: "user@outside.com", password: "A sufficiently long password" });
    expect(response.status).toBe(403);
    expect(state.handler).not.toHaveBeenCalled();
  });

  it("retains the origin check", async () => {
    const response = await post("sign-in/email", { email: "user@assetflow.com", password: "password" }, "https://outside.example");
    expect(response.status).toBe(403);
    expect(state.handler).not.toHaveBeenCalled();
  });
});
