// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { toAnalyticsPlan, trackEvent } from "@/lib/analytics";

afterEach(() => {
  delete window.gtag;
  vi.restoreAllMocks();
});

describe("analytics", () => {
  it("no-ops safely when window.gtag is absent or not a function", () => {
    delete window.gtag;
    expect(() => trackEvent("pricing_view")).not.toThrow();

    (window as unknown as { gtag: unknown }).gtag = "not-a-function";
    expect(() =>
      trackEvent("checkout_click", { interval: "month", source: "pricing" })
    ).not.toThrow();
  });

  it("calls window.gtag('event', name) when params are omitted or all undefined", () => {
    const gtag = vi.fn();
    window.gtag = gtag;

    trackEvent("pricing_view");
    expect(gtag).toHaveBeenNthCalledWith(1, "event", "pricing_view");

    trackEvent("checkout_success", { interval: undefined });
    expect(gtag).toHaveBeenNthCalledWith(2, "event", "checkout_success");
  });

  it("strips undefined params and forwards defined values to window.gtag", () => {
    const gtag = vi.fn();
    window.gtag = gtag;

    trackEvent("checkout_click", {
      interval: "year",
      source: "pricing",
      extra: undefined,
    });

    expect(gtag).toHaveBeenCalledTimes(1);
    expect(gtag).toHaveBeenCalledWith("event", "checkout_click", {
      interval: "year",
      source: "pricing",
    });
  });

  it("ignores blank event names and swallows errors thrown by gtag", () => {
    const gtag = vi.fn(() => {
      throw new Error("gtag failed");
    });
    window.gtag = gtag;

    trackEvent("   ");
    expect(gtag).not.toHaveBeenCalled();

    expect(() =>
      trackEvent("verify_attempt", { plan: "free" })
    ).not.toThrow();
    expect(gtag).toHaveBeenCalledTimes(1);
  });

  it("maps UsagePlan values to analytics plan buckets", () => {
    expect(toAnalyticsPlan(undefined)).toBe("trial");
    expect(toAnalyticsPlan("trial")).toBe("trial");
    expect(toAnalyticsPlan("free")).toBe("free");
    expect(toAnalyticsPlan("pro")).toBe("pro");
    expect(toAnalyticsPlan("pro_grace")).toBe("pro");
  });
});
