import "server-only";
import { randomUUID } from "node:crypto";
import { betterAuth } from "better-auth";
import { APIError } from "better-auth/api";
import { sql } from "drizzle-orm";
import nodemailer from "nodemailer";
import { config } from "../config";
import { database, runtimePool } from "../db/client";
import { withWorkspace } from "../db/scope";

export function allowsEnrollment(email: string) {
  const normalized = email.toLowerCase();
  return config().MAIL_ENABLED && (config().ORGANIZATION_EMAILS.has(normalized) || config().ORGANIZATION_DOMAINS.has(normalized.split("@").at(-1) ?? ""));
}

async function sendAccountMail(to: string, subject: string, text: string) {
  if (!config().MAIL_ENABLED) throw new Error("Account email is disabled.");
  const transport = nodemailer.createTransport(config().SMTP_URL);
  await transport.sendMail({ from: config().MAIL_FROM, to, subject, text });
}

async function makeAuth() {
  const settings = config();
  return betterAuth({
    database: runtimePool(),
    baseURL: settings.BETTER_AUTH_URL,
    basePath: "/api/v1/auth",
    secret: settings.BETTER_AUTH_SECRET,
    trustedOrigins: [new URL(settings.BETTER_AUTH_URL).origin],
    user: { modelName: "auth_users" },
    account: { modelName: "auth_accounts" },
    session: { modelName: "auth_sessions", expiresIn: 60 * 60 * 12, updateAge: 60 * 30 },
    verification: { modelName: "auth_verifications" },
    advanced: {
      useSecureCookies: new URL(settings.BETTER_AUTH_URL).protocol === "https:",
      database: { generateId: () => randomUUID() },
    },
    rateLimit: {
      enabled: true,
      window: 60,
      max: 60,
      customRules: {
        "/sign-in/email": { window: 60, max: 12 },
        "/send-verification-email": { window: 300, max: 3 },
        "/sign-up/email": { window: 60, max: 8 },
        "/request-password-reset": { window: 300, max: 6 },
      },
    },
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: true,
      minPasswordLength: 12,
      maxPasswordLength: 128,
      resetPasswordTokenExpiresIn: 30 * 60,
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: async ({ user, url }) => {
        await sendAccountMail(user.email, "Reset your AssetFlow password", `Set a new password within 30 minutes.\n\n${url}`)
          .catch(() => {
            // Preserve the same public reset response for known and unknown accounts.
            console.error(JSON.stringify({ error: "PASSWORD_MAIL_DELIVERY_FAILED" }));
          });
      },
    },
    emailVerification: {
      sendOnSignUp: true,
      autoSignInAfterVerification: false,
      expiresIn: 60 * 60,
      sendVerificationEmail: async ({ user, url }) => {
        await sendAccountMail(user.email, "Verify your AssetFlow email", `Verify your email address within one hour.\n\n${url}`)
          .catch(() => {
            console.error(JSON.stringify({ error: "VERIFICATION_MAIL_DELIVERY_FAILED" }));
            throw new APIError("SERVICE_UNAVAILABLE", { message: "Email delivery is unavailable. Try again later." });
          });
      },
    },
    databaseHooks: {
      session: {
        create: {
          before: async (session) => {
            const db = database();
            const { rows: [identity] } = await db.execute<{ email: string; name: string; verified: boolean; workspace_id: string }>(sql`
              SELECT email, name, "emailVerified" AS verified, real_workspace() AS workspace_id
              FROM auth_users WHERE id = ${session.userId}
            `);
            if (!identity?.verified || !identity.workspace_id) {
              throw new APIError("FORBIDDEN", { message: "A verified workspace account is required." });
            }
            const enabled = await withWorkspace(db, identity.workspace_id, async (tx) => {
              if (allowsEnrollment(identity.email)) {
                await tx.execute(sql`
                  INSERT INTO memberships (workspace_id, user_id, display_name, role)
                  VALUES (${identity.workspace_id}, ${session.userId}, ${identity.name}, 'employee')
                  ON CONFLICT (workspace_id, user_id) DO NOTHING
                `);
              }
              const result = await tx.execute<{ active: boolean }>(sql`
                SELECT active FROM memberships WHERE workspace_id = ${identity.workspace_id} AND user_id = ${session.userId}
              `);
              return result.rows[0]?.active === true;
            });
            if (!enabled) throw new APIError("FORBIDDEN", { message: "Your workspace membership is unavailable." });
            return { data: session };
          },
        },
      },
    },
  });
}

let instance: ReturnType<typeof makeAuth> | undefined;
export function auth() {
  return instance ??= makeAuth();
}
