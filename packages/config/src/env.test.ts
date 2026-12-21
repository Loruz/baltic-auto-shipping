import { describe, expect, it } from "vitest";
import { DEV_AUTH_SECRET, parseServerEnv } from "./env.ts";

const base = {
  DATABASE_URL: "postgres://u:p@localhost:5432/db",
  REDIS_URL: "redis://localhost:6379",
  BETTER_AUTH_SECRET: "a-test-secret-that-is-at-least-32-chars",
  BETTER_AUTH_URL: "http://localhost:3000",
};

const realProviders = {
  LOT_PROVIDER: "apibara",
  APIBARA_API_KEY: "test-key",
  KYC_PROVIDER: "ondato",
  PAYMENT_PROVIDER: "stripe",
  STRIPE_SECRET_KEY: "sk_live_x",
  STRIPE_WEBHOOK_SECRET: "whsec_x",
  VIES_PROVIDER: "vies",
  BIDDING_PROVIDER: "bidmanager",
  BIDMANAGER_API_KEY: "test-key",
  EMAIL_TRANSPORT: "resend",
};

describe("parseServerEnv", () => {
  it("defaults to the fully offline development setup", () => {
    const env = parseServerEnv(base);
    expect(env).toMatchObject({
      APP_ENV: "development",
      LOT_PROVIDER: "fixtures",
      PAYMENT_PROVIDER: "fake",
    });
  });

  it("refuses stand-in providers in production", () => {
    expect(() => parseServerEnv({ ...base, APP_ENV: "production" })).toThrow(
      /not allowed when APP_ENV=production/,
    );
  });

  it("refuses the development auth secret in production", () => {
    expect(() =>
      parseServerEnv({
        ...base,
        ...realProviders,
        APP_ENV: "production",
        BETTER_AUTH_SECRET: DEV_AUTH_SECRET,
      }),
    ).toThrow(/development BETTER_AUTH_SECRET/);
  });

  it("requires an auth secret of at least 32 characters", () => {
    expect(() => parseServerEnv({ ...base, BETTER_AUTH_SECRET: "short" })).toThrow(
      /BETTER_AUTH_SECRET/,
    );
  });

  it("requires the apibara key when LOT_PROVIDER=apibara", () => {
    expect(() => parseServerEnv({ ...base, LOT_PROVIDER: "apibara" })).toThrow(/APIBARA_API_KEY/);
  });

  it("requires the Stripe keys, and refuses a live key outside production", () => {
    expect(() => parseServerEnv({ ...base, PAYMENT_PROVIDER: "stripe" })).toThrow(
      /STRIPE_SECRET_KEY is required/,
    );
    const stripe = { ...base, PAYMENT_PROVIDER: "stripe", STRIPE_WEBHOOK_SECRET: "whsec_x" };
    expect(parseServerEnv({ ...stripe, STRIPE_SECRET_KEY: "sk_test_x" }).PAYMENT_PROVIDER).toBe(
      "stripe",
    );
    expect(() => parseServerEnv({ ...stripe, STRIPE_SECRET_KEY: "sk_live_x" })).toThrow(
      /live Stripe key/,
    );
  });

  it("accepts production with real providers", () => {
    const env = parseServerEnv({ ...base, ...realProviders, APP_ENV: "production" });
    expect(env.APP_ENV).toBe("production");
  });
});
