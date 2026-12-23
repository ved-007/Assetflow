import { z } from "zod";

const email = z.email().max(254).transform((value) => value.toLowerCase());
const password = z.string().min(12, "Use at least 12 characters.").max(128);

export const authForms = {
  "sign-in/email": z.strictObject({ email, password: z.string().min(1).max(128) }),
  "sign-up/email": z.strictObject({ name: z.string().trim().min(2).max(100), email, password }),
  "request-password-reset": z.strictObject({ email }),
  "reset-password": z.strictObject({ newPassword: password, token: z.string().min(8).max(250) }),
  "send-verification-email": z.strictObject({ email }),
  "sign-out": z.strictObject({}),
};

export type AuthForm = keyof typeof authForms;
