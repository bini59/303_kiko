// Server-only environment parsing (Edge-compatible: no Node-only imports).
if (typeof window !== "undefined" && !process.env.VITEST) {
  throw new Error(
    "env.ts is server-only and must not be imported from client code"
  );
}

export type PolarEnvMode = "sandbox" | "production";

export interface ServerEnv {
  AUTH_ORIGIN: string;
  CLIENT_ID?: string;
  APP_SECRET?: string;
  BASE_URL: string;
  DATABASE_PATH: string;
  POLAR_ACCESS_TOKEN?: string;
  POLAR_WEBHOOK_SECRET?: string;
  POLAR_PRO_MONTHLY_PRODUCT_ID?: string;
  POLAR_PRO_YEARLY_PRODUCT_ID?: string;
  POLAR_ENV: PolarEnvMode;
}

export interface AuthEnv {
  AUTH_ORIGIN: string;
  CLIENT_ID: string;
  APP_SECRET: string;
  BASE_URL: string;
}

export interface BillingEnv {
  POLAR_ACCESS_TOKEN: string;
  POLAR_WEBHOOK_SECRET: string;
  POLAR_PRO_MONTHLY_PRODUCT_ID: string;
  POLAR_PRO_YEARLY_PRODUCT_ID: string;
  POLAR_ENV: PolarEnvMode;
  BASE_URL: string;
}

const DEFAULT_AUTH_ORIGIN = "https://auth.bini59.dev";
const DEFAULT_BASE_URL = "http://localhost:30300";
const DEFAULT_DATABASE_PATH = "data/kiko.db";
const DEFAULT_POLAR_ENV: PolarEnvMode = "sandbox";

function normalizeOptionalString(value: string | undefined): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function parsePolarEnv(rawValue: string | undefined): PolarEnvMode {
  const normalized = normalizeOptionalString(rawValue);
  if (!normalized) return DEFAULT_POLAR_ENV;
  if (normalized === "sandbox" || normalized === "production") {
    return normalized;
  }
  throw new Error(
    "Invalid environment variable POLAR_ENV: must be 'sandbox' or 'production'"
  );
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
  const POLAR_ACCESS_TOKEN = normalizeOptionalString(source.POLAR_ACCESS_TOKEN);
  const POLAR_WEBHOOK_SECRET = normalizeOptionalString(
    source.POLAR_WEBHOOK_SECRET
  );
  const POLAR_PRO_MONTHLY_PRODUCT_ID = normalizeOptionalString(
    source.POLAR_PRO_MONTHLY_PRODUCT_ID
  );
  const POLAR_PRO_YEARLY_PRODUCT_ID = normalizeOptionalString(
    source.POLAR_PRO_YEARLY_PRODUCT_ID
  );
  const POLAR_ENV = parsePolarEnv(source.POLAR_ENV);

  return {
    AUTH_ORIGIN,
    CLIENT_ID,
    APP_SECRET,
    BASE_URL,
    DATABASE_PATH,
    POLAR_ACCESS_TOKEN,
    POLAR_WEBHOOK_SECRET,
    POLAR_PRO_MONTHLY_PRODUCT_ID,
    POLAR_PRO_YEARLY_PRODUCT_ID,
    POLAR_ENV,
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

export function isBillingConfigured(
  source: Record<string, string | undefined> = process.env
): boolean {
  const env = parseEnv(source);
  return Boolean(
    env.POLAR_ACCESS_TOKEN &&
      env.POLAR_WEBHOOK_SECRET &&
      env.POLAR_PRO_MONTHLY_PRODUCT_ID &&
      env.POLAR_PRO_YEARLY_PRODUCT_ID
  );
}

export function getBillingEnv(
  source: Record<string, string | undefined> = process.env
): BillingEnv {
  const env = parseEnv(source);
  if (
    !env.POLAR_ACCESS_TOKEN ||
    !env.POLAR_WEBHOOK_SECRET ||
    !env.POLAR_PRO_MONTHLY_PRODUCT_ID ||
    !env.POLAR_PRO_YEARLY_PRODUCT_ID
  ) {
    throw new Error(
      "Polar billing is not configured: POLAR_ACCESS_TOKEN, POLAR_WEBHOOK_SECRET, POLAR_PRO_MONTHLY_PRODUCT_ID, and POLAR_PRO_YEARLY_PRODUCT_ID are required"
    );
  }
  return {
    POLAR_ACCESS_TOKEN: env.POLAR_ACCESS_TOKEN,
    POLAR_WEBHOOK_SECRET: env.POLAR_WEBHOOK_SECRET,
    POLAR_PRO_MONTHLY_PRODUCT_ID: env.POLAR_PRO_MONTHLY_PRODUCT_ID,
    POLAR_PRO_YEARLY_PRODUCT_ID: env.POLAR_PRO_YEARLY_PRODUCT_ID,
    POLAR_ENV: env.POLAR_ENV,
    BASE_URL: env.BASE_URL,
  };
}
