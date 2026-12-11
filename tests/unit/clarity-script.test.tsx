// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import {
  ClarityScript,
  buildClaritySnippet,
  resolveClarityId,
} from "@/components/ClarityScript";

const mockNoStore = vi.fn();
vi.mock("next/cache", () => ({
  unstable_noStore: () => mockNoStore(),
}));

vi.mock("next/script", () => ({
  default: ({
    id,
    strategy,
    children,
  }: {
    id?: string;
    strategy?: string;
    children?: string;
  }) => (
    <script data-testid="clarity-script" id={id} data-strategy={strategy}>
      {children}
    </script>
  ),
}));

const ORIGINAL_NODE_ENV = process.env.NODE_ENV;
const ORIGINAL_CLARITY_ID = process.env.NEXT_PUBLIC_CLARITY_ID;

afterEach(() => {
  cleanup();
  mockNoStore.mockClear();
  vi.stubEnv("NODE_ENV", ORIGINAL_NODE_ENV ?? "test");
  if (ORIGINAL_CLARITY_ID === undefined) {
    delete process.env.NEXT_PUBLIC_CLARITY_ID;
  } else {
    process.env.NEXT_PUBLIC_CLARITY_ID = ORIGINAL_CLARITY_ID;
  }
});

describe("ClarityScript", () => {
  it("renders nothing outside production even when clarityId is valid", () => {
    const { container } = render(
      <ClarityScript clarityId="proj_12345" isProduction={false} />
    );
    expect(container.firstChild).toBeNull();
  });

  it.each([undefined, "", "   ", 'abc";alert(1)//', "id with spaces", "a/b"])(
    "renders nothing when clarityId is missing or unsafe (%s)",
    (badId) => {
      const { container } = render(
        <ClarityScript clarityId={badId} isProduction={true} />
      );
      expect(container.firstChild).toBeNull();
    }
  );

  it("renders Clarity loader script in production when clarityId is valid", () => {
    const { getByTestId } = render(
      <ClarityScript clarityId="  kiko_clarity-1  " isProduction={true} />
    );
    const script = getByTestId("clarity-script");
    expect(script).toHaveAttribute("id", "microsoft-clarity");
    expect(script).toHaveAttribute("data-strategy", "afterInteractive");
    expect(script.textContent).toContain("https://www.clarity.ms/tag/");
    expect(script.textContent).toContain('"kiko_clarity-1"');
  });

  it("reads NODE_ENV and NEXT_PUBLIC_CLARITY_ID dynamically with unstable_noStore()", () => {
    vi.stubEnv("NODE_ENV", "production");
    process.env["NEXT_PUBLIC_CLARITY_ID"] = "env_clarity_99";

    const { getByTestId, unmount } = render(<ClarityScript />);
    expect(mockNoStore).toHaveBeenCalledTimes(1);
    expect(getByTestId("clarity-script").textContent).toContain(
      '"env_clarity_99"'
    );
    unmount();

    vi.stubEnv("NODE_ENV", "development");
    const { container } = render(<ClarityScript />);
    expect(mockNoStore).toHaveBeenCalledTimes(2);
    expect(container.firstChild).toBeNull();
  });

  it("validates IDs and builds expected snippet via helpers", () => {
    expect(resolveClarityId("valid-ID_01")).toBe("valid-ID_01");
    expect(resolveClarityId("bad<script>")).toBeNull();
    expect(buildClaritySnippet("abc123")).toContain(
      'https://www.clarity.ms/tag/"'
    );
    expect(buildClaritySnippet("abc123")).toContain('"abc123"');
  });
});
