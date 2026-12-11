import { z } from "zod";

export const configSchema = z.object({
  MAIL_ENABLED: z.enum(["true", "false"]).default("false").transform((value) => value === "true"),
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(20).default(10),
  BETTER_AUTH_URL: z.url({ protocol: /^https?$/ }),
  BETTER_AUTH_SECRET: z.string().min(32),
  STORAGE_ENDPOINT: z.url({ protocol: /^https?$/ }),
  STORAGE_BUCKET: z.string().min(3),
  STORAGE_ACCESS_KEY: z.string().min(1),
  STORAGE_SECRET_KEY: z.string().min(1),
  SMTP_URL: z.url({ protocol: /^smtps?$/ }),
  MAIL_FROM: z.string().min(1),
  JOB_SECRET: z.string().min(32),
  ORGANIZATION_EMAILS: z.string().default("").transform((value) => new Set(
    value.toLowerCase().split(",").map((item) => item.trim()).filter(Boolean),
  )).refine((emails) => [...emails].every((email) => z.email().safeParse(email).success), "Use comma-separated email addresses."),
  ORGANIZATION_DOMAINS: z.string().default("assetflow.com").transform((value) => new Set(
    value.toLowerCase().split(",").map((item) => item.trim()).filter(Boolean),
  )).refine((domains) => [...domains].every((domain) => domain.length <= 253 && domain.includes(".") && domain.split(".").every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))), "Use comma-separated email domains, without @ or URL prefixes."),
});

let parsed: z.infer<typeof configSchema> | undefined;
export function config() {
  return parsed ??= configSchema.parse(process.env);
}
