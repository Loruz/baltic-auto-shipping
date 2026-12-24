import { describe, expect, it } from "vitest";
import { sitePasswordAccepted } from "@/lib/site-password";

const basic = (credentials: string) => `Basic ${Buffer.from(credentials).toString("base64")}`;

describe("sitePasswordAccepted", () => {
  it("lets everything through when no password is set", () => {
    expect(sitePasswordAccepted(undefined, "/lt", null)).toBe(true);
  });

  it("asks for the password on pages and API routes", () => {
    expect(sitePasswordAccepted("demo:secret", "/lt", null)).toBe(false);
    expect(sitePasswordAccepted("demo:secret", "/api/auth/session", null)).toBe(false);
  });

  it("accepts only the exact user and password", () => {
    expect(sitePasswordAccepted("demo:secret", "/lt", basic("demo:secret"))).toBe(true);
    expect(sitePasswordAccepted("demo:secret", "/lt", basic("demo:wrong"))).toBe(false);
    expect(sitePasswordAccepted("demo:secret", "/lt", basic("other:secret"))).toBe(false);
    expect(sitePasswordAccepted("demo:secret", "/lt", "Bearer abc")).toBe(false);
  });

  it("keeps webhooks and the health check open", () => {
    expect(sitePasswordAccepted("demo:secret", "/api/webhooks/stripe", null)).toBe(true);
    expect(sitePasswordAccepted("demo:secret", "/api/webhooks/kyc", null)).toBe(true);
    expect(sitePasswordAccepted("demo:secret", "/api/health", null)).toBe(true);
    expect(sitePasswordAccepted("demo:secret", "/api/healthz", null)).toBe(false);
  });
});
