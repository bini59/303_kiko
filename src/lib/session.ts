import type { NextRequest } from "next/server";

// Middleware overwrites/strips this header on every matched route so clients cannot spoof it.
export const USER_HEADER = "x-user-id";

export function readSession(req: NextRequest): string | null {
  const value = req.headers.get(USER_HEADER);
  if (!value) return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}
