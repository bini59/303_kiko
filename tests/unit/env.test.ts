// @vitest-environment node
import { describe, it, expect } from "vitest";
import { getAuthEnv, getEnv, isAuthConfigured, parseEnv } from "@/lib/env";

describe("env", () => {
  it("provides safe defaults when SSO variables are unset", () => {
    const env = parseEnv({});
    expect(env).toEqual({
      AUTH_ORIGIN: "https://auth.bini59.dev",
      CLIENT_ID: undefined,
      APP_SECRET: undefined,
      BASE_URL: "http://localhost:30300",
      DATABASE_PATH: "data/kiko.db",
    });
    expect(isAuthConfigured({})).toBe(false);
  });

  it("strips trailing slashes and trims whitespace on URLs and optional fields", () => {
    const env = getEnv({
      AUTH_ORIGIN: " https://auth.example.com/// ",
      BASE_URL: "https://kiko.example.com/",
      CLIENT_ID: "  kiko  ",
      APP_SECRET: "  secret-123  ",
      DATABASE_PATH: " /tmp/kiko.db ",
    });

    expect(env).toEqual({
      AUTH_ORIGIN: "https://auth.example.com",
      BASE_URL: "https://kiko.example.com",
      CLIENT_ID: "kiko",
      APP_SECRET: "secret-123",
      DATABASE_PATH: "/tmp/kiko.db",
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
});
