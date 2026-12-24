/**
 * Server environment schema (IMPLEMENTATION-PLAN §6 "Secrets" and "Local and demo environment").
 * Parse once at process start: `const env = parseServerEnv(process.env)`.
 */
import { z } from "zod";

export const APP_ENVS = ["production", "staging", "demo", "development", "test"] as const;
export type AppEnv = (typeof APP_ENVS)[number];

const optional = z.string().trim().min(1).optional().catch(undefined);

/** The secret in .env.example. Fine on a laptop, refused in production. */
export const DEV_AUTH_SECRET = "dev-only-insecure-secret-change-me-0123456789";

export const serverEnvSchema = z
  .object({
    APP_ENV: z.enum(APP_ENVS).default("development"),
    LOT_PROVIDER: z.enum(["apibara", "fixtures"]).default("fixtures"),
    KYC_PROVIDER: z.enum(["ondato", "fake"]).default("fake"),
    PAYMENT_PROVIDER: z.enum(["stripe", "fake"]).default("fake"),
    /** Company VAT numbers (plan §4.2): the EU VIES service, or the offline stand-in. */
    VIES_PROVIDER: z.enum(["vies", "fake"]).default("fake"),
    /** Customers' bidding accounts (plan §4.4): the BidManager API, or the offline stand-in. */
    BIDDING_PROVIDER: z.enum(["bidmanager", "fake"]).default("fake"),
    EMAIL_TRANSPORT: z.enum(["resend", "smtp"]).default("smtp"),

    DATABASE_URL: z.url(),
    REDIS_URL: z.url(),
    SMTP_URL: z.url().default("smtp://localhost:1025"),

    BETTER_AUTH_SECRET: z.string().min(32),
    BETTER_AUTH_URL: z.url(),
    GOOGLE_CLIENT_ID: optional,
    GOOGLE_CLIENT_SECRET: optional,
    STRIPE_SECRET_KEY: optional,
    STRIPE_WEBHOOK_SECRET: optional,
    APIBARA_API_KEY: optional,
    APIBARA_BASE_URL: optional,
    /** Server-side only: the key can read the broker's account holders' personal data. */
    BIDMANAGER_API_KEY: optional,
    BIDMANAGER_BASE_URL: optional,
    /**
     * Requests each 15-minute `sync.refresh` run may spend (plan §4.1). 25 suits apibara Pro
     * (100k a month); about 6 keeps the 30k plan inside its quota. 0 turns the refresh off.
     */
    SYNC_REFRESH_REQUESTS_PER_RUN: z.coerce.number().int().min(0).default(25),
    ONDATO_CLIENT_ID: optional,
    ONDATO_CLIENT_SECRET: optional,
    ONDATO_WEBHOOK_SECRET: optional,
    RESEND_API_KEY: optional,
    EMAIL_FROM: optional,
    TURNSTILE_SECRET_KEY: optional,
    SENTRY_DSN: optional,
    BETTERSTACK_HEARTBEAT_URL: optional,
    /**
     * "user:password": a browser password on the whole site, for a private demo. Webhooks and
     * /api/health stay open. Read by apps/web/src/proxy.ts.
     */
    SITE_BASIC_AUTH: optional,
  })
  .superRefine((env, ctx) => {
    if (env.LOT_PROVIDER === "apibara" && !env.APIBARA_API_KEY) {
      ctx.addIssue({
        code: "custom",
        path: ["APIBARA_API_KEY"],
        message: "APIBARA_API_KEY is required when LOT_PROVIDER=apibara",
      });
    }
    if (env.BIDDING_PROVIDER === "bidmanager" && !env.BIDMANAGER_API_KEY) {
      ctx.addIssue({
        code: "custom",
        path: ["BIDMANAGER_API_KEY"],
        message: "BIDMANAGER_API_KEY is required when BIDDING_PROVIDER=bidmanager",
      });
    }
    if (env.PAYMENT_PROVIDER === "stripe") {
      for (const key of ["STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET"] as const) {
        if (!env[key]) {
          ctx.addIssue({
            code: "custom",
            path: [key],
            message: `${key} is required when PAYMENT_PROVIDER=stripe`,
          });
        }
      }
      // Live keys move real money: only production may use them.
      const live = /^(sk|rk)_live_/.test(env.STRIPE_SECRET_KEY ?? "");
      if (live && env.APP_ENV !== "production") {
        ctx.addIssue({
          code: "custom",
          path: ["STRIPE_SECRET_KEY"],
          message: "a live Stripe key is allowed only when APP_ENV=production; use a test key",
        });
      }
    }
    // §6 "Safety": stand-ins refuse to start in production.
    if (env.APP_ENV !== "production") return;
    const standIns: [keyof typeof env, string][] = [
      ["LOT_PROVIDER", "fixtures"],
      ["KYC_PROVIDER", "fake"],
      ["PAYMENT_PROVIDER", "fake"],
      ["VIES_PROVIDER", "fake"],
      ["BIDDING_PROVIDER", "fake"],
      ["EMAIL_TRANSPORT", "smtp"],
    ];
    for (const [key, standIn] of standIns) {
      if (env[key] === standIn) {
        ctx.addIssue({
          code: "custom",
          path: [key],
          message: `${key}=${standIn} is not allowed when APP_ENV=production`,
        });
      }
    }
    if (env.BETTER_AUTH_SECRET === DEV_AUTH_SECRET) {
      ctx.addIssue({
        code: "custom",
        path: ["BETTER_AUTH_SECRET"],
        message: "the development BETTER_AUTH_SECRET is not allowed when APP_ENV=production",
      });
    }
  });

export type ServerEnv = z.infer<typeof serverEnvSchema>;

export function parseServerEnv(
  source: Record<string, string | undefined> = process.env,
): ServerEnv {
  const result = serverEnvSchema.safeParse(source);
  if (!result.success) {
    throw new Error(`Invalid server environment:\n${z.prettifyError(result.error)}`);
  }
  return result.data;
}
