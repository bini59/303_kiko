// Server-only environment parsing (Edge-compatible: no Node-only imports).
if (typeof window !== "undefined" && !process.env.VITEST) {
  throw new Error(
    "env.ts is server-only and must not be imported from client code"
  );
}

export interface ServerEnv {
  AUTH_ORIGIN: string;
  CLIENT_ID?: string;
  APP_SECRET?: string;
  BASE_URL: string;
  DATABASE_PATH: string;
}

export interface AuthEnv {
  AUTH_ORIGIN: string;
  CLIENT_ID: string;
  APP_SECRET: string;
  BASE_URL: string;
}

const DEFAULT_AUTH_ORIGIN = "https://auth.bini59.dev";
const DEFAULT_BASE_URL = "http://localhost:30300";
const DEFAULT_DATABASE_PATH = "data/kiko.db";

function normalizeOptionalString(value: string | undefined): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function parseHttpUrl(
  name: string,
  rawValue: string | undefined,
  fallback: string
): string {
  const value = normalizeOptionalString(rawValue) ?? fallback;
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error(`Invalid environment variable ${name}: must be a valid URL`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(
      `Invalid environment variable ${name}: protocol must be http or https`
    );
  }
  return value.replace(/\/+$/, "");
}

export function parseEnv(
  source: Record<string, string | undefined> = process.env
): ServerEnv {
  // Vite/Vitest injects BASE_URL="/" into process.env by default; treat that synthetic value as unset.
  const rawBaseUrl =
    source === process.env &&
    process.env.VITEST &&
    source.BASE_URL === "/"
      ? undefined
      : source.BASE_URL;

  const AUTH_ORIGIN = parseHttpUrl(
    "AUTH_ORIGIN",
    source.AUTH_ORIGIN,
    DEFAULT_AUTH_ORIGIN
  );
  const BASE_URL = parseHttpUrl("BASE_URL", rawBaseUrl, DEFAULT_BASE_URL);
  const CLIENT_ID = normalizeOptionalString(source.CLIENT_ID);
  const APP_SECRET = normalizeOptionalString(source.APP_SECRET);
  const DATABASE_PATH =
    normalizeOptionalString(source.DATABASE_PATH) ??
    normalizeOptionalString(source.TRANSCRIPT_CACHE_PATH) ??
    DEFAULT_DATABASE_PATH;

  return {
    AUTH_ORIGIN,
    CLIENT_ID,
    APP_SECRET,
    BASE_URL,
    DATABASE_PATH,
  };
}

export function getEnv(
  source: Record<string, string | undefined> = process.env
): ServerEnv {
  return parseEnv(source);
}

export function isAuthConfigured(
  source: Record<string, string | undefined> = process.env
): boolean {
  const env = parseEnv(source);
  return Boolean(env.CLIENT_ID && env.APP_SECRET);
}

export function getAuthEnv(
  source: Record<string, string | undefined> = process.env
): AuthEnv {
  const env = parseEnv(source);
  if (!env.CLIENT_ID || !env.APP_SECRET) {
    throw new Error(
      "321_auth SSO is not configured: CLIENT_ID and APP_SECRET are required"
    );
  }
  return {
    AUTH_ORIGIN: env.AUTH_ORIGIN,
    CLIENT_ID: env.CLIENT_ID,
    APP_SECRET: env.APP_SECRET,
    BASE_URL: env.BASE_URL,
  };
}
