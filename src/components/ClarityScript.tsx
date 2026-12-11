import { unstable_noStore as noStore } from "next/cache";
import Script from "next/script";

export const CLARITY_ID_PATTERN = /^[a-zA-Z0-9_-]+$/;
const CLARITY_ENV_KEY = "NEXT_PUBLIC_CLARITY_ID";

export interface ClarityScriptProps {
  clarityId?: string;
  isProduction?: boolean;
}

function readRuntimeClarityId(): string | undefined {
  return process.env[CLARITY_ENV_KEY];
}

/**
 * Validate and normalize a Microsoft Clarity project ID to prevent script injection.
 */
export function resolveClarityId(
  raw: string | undefined = readRuntimeClarityId()
): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || !CLARITY_ID_PATTERN.test(trimmed)) {
    return null;
  }
  return trimmed;
}

export function buildClaritySnippet(clarityId: string): string {
  const safeId = JSON.stringify(clarityId);
  return `(function(c,l,a,r,i,t,y){c[a]=c[a]||function(){(c[a].q=c[a].q||[]).push(arguments)};t=l.createElement(r);t.async=1;t.src="https://www.clarity.ms/tag/"+i;y=l.getElementsByTagName(r)[0];y.parentNode.insertBefore(t,y);})(window,document,"clarity","script",${safeId});`;
}

export function ClarityScript({
  clarityId,
  isProduction,
}: ClarityScriptProps = {}) {
  if (clarityId === undefined) {
    // Opt into dynamic rendering so k3s runtime Secrets (kiko/env) are read per request.
    noStore();
  }

  const prod = isProduction ?? process.env.NODE_ENV === "production";
  const resolvedId = resolveClarityId(
    clarityId !== undefined ? clarityId : readRuntimeClarityId()
  );

  if (!prod || !resolvedId) {
    return null;
  }

  return (
    <Script id="microsoft-clarity" strategy="afterInteractive">
      {buildClaritySnippet(resolvedId)}
    </Script>
  );
}
