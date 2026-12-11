// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { getSiteUrl, SERVICE_URL } from "@/lib/site";
import robots from "@/app/robots";
import sitemap, { PUBLIC_SITEMAP_ENTRIES } from "@/app/sitemap";
import { metadata as layoutMetadata } from "@/app/layout";
import { metadata as accountMetadata } from "@/app/account/page";
import { metadata as adminMetadata } from "@/app/admin/page";
import { metadata as termsMetadata } from "@/app/terms/page";
import { metadata as privacyMetadata } from "@/app/privacy/page";
import { metadata as refundMetadata } from "@/app/refund/page";

vi.mock("next/font/google", () => ({}));
vi.mock("@/app/globals.css", () => ({}));
vi.mock("@/lib/require-admin", () => ({ verifyAdminBySid: vi.fn() }));
vi.mock("@/lib/admin-users", () => ({ listAdminUsers: vi.fn() }));

const ORIGINAL_BASE_URL = process.env.BASE_URL;

afterEach(() => {
  if (ORIGINAL_BASE_URL === undefined) {
    delete process.env.BASE_URL;
  } else {
    process.env.BASE_URL = ORIGINAL_BASE_URL;
  }
});

describe("SEO helpers, robots, sitemap, and page metadata", () => {
  it("resolves getSiteUrl with BASE_URL validation and SERVICE_URL fallback", () => {
    expect(getSiteUrl({})).toBe(SERVICE_URL);
    expect(getSiteUrl({ BASE_URL: "/" })).toBe(SERVICE_URL);
    expect(getSiteUrl({ BASE_URL: "not-a-url" })).toBe(SERVICE_URL);
    expect(getSiteUrl({ BASE_URL: "ftp://kiko.bini59.dev" })).toBe(SERVICE_URL);
    expect(getSiteUrl({ BASE_URL: "https://staging.bini59.dev/" })).toBe(
      "https://staging.bini59.dev"
    );
  });

  it("generates robots.txt rules disallowing private routes and pointing to sitemap", () => {
    delete process.env.BASE_URL;
    const defaultRobots = robots();
    expect(defaultRobots).toEqual({
      rules: [
        {
          userAgent: "*",
          allow: "/",
          disallow: ["/account", "/admin", "/api"],
        },
      ],
      sitemap: "https://kiko.bini59.dev/sitemap.xml",
    });

    process.env.BASE_URL = "https://kiko-staging.bini59.dev/";
    expect(robots().sitemap).toBe(
      "https://kiko-staging.bini59.dev/sitemap.xml"
    );
  });

  it("generates sitemap.xml containing only public pages", () => {
    delete process.env.BASE_URL;
    const entries = sitemap();
    const urls = entries.map((entry) => entry.url);

    expect(urls).toEqual([
      "https://kiko.bini59.dev/",
      "https://kiko.bini59.dev/terms",
      "https://kiko.bini59.dev/privacy",
      "https://kiko.bini59.dev/refund",
    ]);
    expect(entries).toHaveLength(PUBLIC_SITEMAP_ENTRIES.length);
    for (const excluded of ["/account", "/admin", "/api"]) {
      expect(urls.some((u) => u.includes(excluded))).toBe(false);
    }

    process.env.BASE_URL = "https://kiko-staging.bini59.dev";
    expect(sitemap().map((e) => e.url)).toEqual([
      "https://kiko-staging.bini59.dev/",
      "https://kiko-staging.bini59.dev/terms",
      "https://kiko-staging.bini59.dev/privacy",
      "https://kiko-staging.bini59.dev/refund",
    ]);
  });

  it("configures root layout metadata, legal canonicals, and private noindex", () => {
    expect(layoutMetadata.metadataBase?.toString()).toBe(
      "https://kiko.bini59.dev/"
    );
    expect(layoutMetadata.alternates?.canonical).toBe("/");
    expect(layoutMetadata.openGraph).toMatchObject({
      type: "website",
      locale: "ko_KR",
      siteName: "Kiko",
      url: "/",
    });
    expect(layoutMetadata.twitter).toMatchObject({
      card: "summary",
    });

    expect(termsMetadata.alternates?.canonical).toBe("/terms");
    expect(termsMetadata.openGraph).toMatchObject({ url: "/terms" });
    expect(privacyMetadata.alternates?.canonical).toBe("/privacy");
    expect(privacyMetadata.openGraph).toMatchObject({ url: "/privacy" });
    expect(refundMetadata.alternates?.canonical).toBe("/refund");
    expect(refundMetadata.openGraph).toMatchObject({ url: "/refund" });

    expect(accountMetadata.alternates?.canonical).toBeNull();
    expect(accountMetadata.robots).toEqual({ index: false, follow: false });
    expect(adminMetadata.alternates?.canonical).toBeNull();
    expect(adminMetadata.robots).toEqual({ index: false, follow: false });
  });
});
