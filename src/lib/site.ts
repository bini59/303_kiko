export const SERVICE_NAME = "Kiko";
export const SERVICE_URL = "https://kiko.bini59.dev";
export const SUPPORT_EMAIL =
  process.env.NEXT_PUBLIC_SUPPORT_EMAIL?.trim() || "support@bini59.dev";

/**
 * Resolve the canonical site URL from BASE_URL, falling back to SERVICE_URL
 * when unset or invalid (including Vitest's synthetic BASE_URL="/").
 */
export function getSiteUrl(
  source: Record<string, string | undefined> = process.env
): string {
  const raw = source.BASE_URL?.trim();
  if (!raw) return SERVICE_URL;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return SERVICE_URL;
    }
    return raw.replace(/\/+$/, "");
  } catch {
    return SERVICE_URL;
  }
}
