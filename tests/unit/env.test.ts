// @vitest-environment node
import { describe, it, expect } from "vitest";
import {
  getAuthEnv,
  getBillingEnv,
  getEnv,
  isAuthConfigured,
  isBillingConfigured,
  parseEnv,
} from "@/lib/env";

describe("env", () => {
  it("provides safe defaults when SSO and Polar variables are unset", () => {
    const env = parseEnv({});
    expect(env).toEqual({
      AUTH_ORIGIN: "https://auth.bini59.dev",
      CLIENT_ID: undefined,
      APP_SECRET: undefined,
      BASE_URL: "http://localhost:30300",
      DATABASE_PATH: "data/kiko.db",
      POLAR_ACCESS_TOKEN: undefined,
      POLAR_WEBHOOK_SECRET: undefined,
      POLAR_PRO_MONTHLY_PRODUCT_ID: undefined,
      POLAR_PRO_YEARLY_PRODUCT_ID: undefined,
      POLAR_ENV: "sandbox",
    });
    expect(isAuthConfigured({})).toBe(false);
    expect(isBillingConfigured({})).toBe(false);
  });

  it("strips trailing slashes and trims whitespace on URLs and optional fields", () => {
    const env = getEnv({
      AUTH_ORIGIN: " https://auth.example.com/// ",
      BASE_URL: "https://kiko.example.com/",
      CLIENT_ID: "  kiko  ",
      APP_SECRET: "  secret-123  ",
      DATABASE_PATH: " /tmp/kiko.db ",
      POLAR_ACCESS_TOKEN: " polar_oat_123 ",
      POLAR_WEBHOOK_SECRET: " whsec_123 ",
      POLAR_PRO_MONTHLY_PRODUCT_ID: " prod_m ",
      POLAR_PRO_YEARLY_PRODUCT_ID: " prod_y ",
      POLAR_ENV: " production ",
    });

    expect(env).toEqual({
      AUTH_ORIGIN: "https://auth.example.com",
      BASE_URL: "https://kiko.example.com",
      CLIENT_ID: "kiko",
      APP_SECRET: "secret-123",
      DATABASE_PATH: "/tmp/kiko.db",
      POLAR_ACCESS_TOKEN: "polar_oat_123",
      POLAR_WEBHOOK_SECRET: "whsec_123",
      POLAR_PRO_MONTHLY_PRODUCT_ID: "prod_m",
      POLAR_PRO_YEARLY_PRODUCT_ID: "prod_y",
      POLAR_ENV: "production",
    });
    expect(isAuthConfigured({ CLIENT_ID: "kiko", APP_SECRET: "s" })).toBe(true);
    expect(isAuthConfigured({ CLIENT_ID: "kiko", APP_SECRET: "   " })).toBe(
      false
    );
  });

  it("prefers DATABASE_PATH over TRANSCRIPT_CACHE_PATH and falls back cleanly", () => {
    expect(
      parseEnv({
        DATABASE_PATH: "/data/primary.db",
        TRANSCRIPT_CACHE_PATH: "/data/legacy.db",
      }).DATABASE_PATH
    ).toBe("/data/primary.db");

    expect(
      parseEnv({
        TRANSCRIPT_CACHE_PATH: "/data/legacy.db",
      }).DATABASE_PATH
    ).toBe("/data/legacy.db");
  });

  it("rejects invalid URLs or non-HTTP(S) protocols", () => {
    expect(() => parseEnv({ AUTH_ORIGIN: "not-a-url" })).toThrow(
      /AUTH_ORIGIN/
    );
    expect(() => parseEnv({ BASE_URL: "ftp://example.com" })).toThrow(
      /BASE_URL/
    );
    expect(() => parseEnv({ BASE_URL: "/" })).toThrow(/BASE_URL/);
  });

  it("getAuthEnv throws when CLIENT_ID or APP_SECRET is missing and returns AuthEnv when set", () => {
    expect(() => getAuthEnv({ CLIENT_ID: "kiko" })).toThrow(
      /321_auth SSO is not configured/
    );

    expect(
      getAuthEnv({
        AUTH_ORIGIN: "https://auth.bini59.dev/",
        CLIENT_ID: "kiko",
        APP_SECRET: "secret",
        BASE_URL: "https://kiko.bini59.dev/",
      })
    ).toEqual({
      AUTH_ORIGIN: "https://auth.bini59.dev",
      CLIENT_ID: "kiko",
      APP_SECRET: "secret",
      BASE_URL: "https://kiko.bini59.dev",
    });
  });

  it("validates POLAR_ENV, isBillingConfigured, and getBillingEnv", () => {
    expect(parseEnv({}).POLAR_ENV).toBe("sandbox");
    expect(parseEnv({ POLAR_ENV: "production" }).POLAR_ENV).toBe("production");
    expect(() => parseEnv({ POLAR_ENV: "staging" })).toThrow(/POLAR_ENV/);

    expect(
      isBillingConfigured({
        POLAR_ACCESS_TOKEN: "tok",
        POLAR_WEBHOOK_SECRET: "sec",
        POLAR_PRO_MONTHLY_PRODUCT_ID: "pm",
        POLAR_PRO_YEARLY_PRODUCT_ID: "   ",
      })
    ).toBe(false);

    expect(
      isBillingConfigured({
        POLAR_ACCESS_TOKEN: "tok",
        POLAR_WEBHOOK_SECRET: "sec",
        POLAR_PRO_MONTHLY_PRODUCT_ID: "pm",
        POLAR_PRO_YEARLY_PRODUCT_ID: "py",
      })
    ).toBe(true);

    expect(() =>
      getBillingEnv({
        POLAR_ACCESS_TOKEN: "tok",
      })
    ).toThrow(/Polar billing is not configured/);

    expect(
      getBillingEnv({
        BASE_URL: "https://kiko.bini59.dev/",
        POLAR_ACCESS_TOKEN: " tok ",
        POLAR_WEBHOOK_SECRET: " sec ",
        POLAR_PRO_MONTHLY_PRODUCT_ID: " pm ",
        POLAR_PRO_YEARLY_PRODUCT_ID: " py ",
      })
    ).toEqual({
      POLAR_ACCESS_TOKEN: "tok",
      POLAR_WEBHOOK_SECRET: "sec",
      POLAR_PRO_MONTHLY_PRODUCT_ID: "pm",
      POLAR_PRO_YEARLY_PRODUCT_ID: "py",
      POLAR_ENV: "sandbox",
      BASE_URL: "https://kiko.bini59.dev",
    });
  });
});
