import type { GuardError } from "./guard";

// How route handlers answer (plan for Phase 2, sections 4.1 and 4.4): in JSON, never
// cached, and with nothing from the request in the answer.

/** A JSON answer with `Cache-Control: private, no-store` and no CORS header. */
export function json(status: number, body: unknown): Response {
  return Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

const STATUS: Record<GuardError, number> = {
  forbidden_origin: 403,
  signed_out: 401,
  invalid: 400,
  rate_limited: 429,
  not_found: 404,
  failed: 500,
  other_user: 403,
  no_fetch_metadata: 403,
};
/** Reasons a route that hides what exists answers alike: one 404 with one body. */
const HIDDEN: readonly GuardError[] = ["forbidden_origin", "signed_out", "invalid", "not_found"];

/**
 * The answer to a refusal from `guard` or `authorize`: its code, and `retryAt` when the
 * limit refused. With `hide`, for a route that returns content, a visitor who is signed
 * out, on another site, not enrolled or asking for something that is not there gets the
 * same 404, so the answer says nothing about which it was.
 */
export function refusal(
  refused: { error: GuardError; retryAt?: string },
  { hide = false } = {},
): Response {
  const error = hide && HIDDEN.includes(refused.error) ? "not_found" : refused.error;
  const retryAt = error === "rate_limited" ? refused.retryAt : undefined;
  return json(STATUS[error], { error, ...(retryAt && { retryAt }) });
}

type Body =
  | { ok: true; value: Record<string, unknown> }
  | { ok: false; status: 400 | 413 | 415; error: "invalid" | "too_large" };

/**
 * A request's JSON object. Anything that does not say it is JSON is refused unread, and a
 * body over `maxBytes` is refused before it is parsed: by its declared length, and by
 * counting what really arrives, since the declared length can be missing or wrong.
 */
export async function readJson(request: Request, maxBytes: number): Promise<Body> {
  if (!/^application\/json\s*(;|$)/i.test(request.headers.get("content-type") ?? "")) {
    return { ok: false, status: 415, error: "invalid" };
  }
  const tooLarge = { ok: false, status: 413, error: "too_large" } as const;
  // A length that is not a number compares false, and is refused.
  if (!(Number(request.headers.get("content-length") ?? 0) <= maxBytes)) return tooLarge;
  try {
    const chunks: Uint8Array[] = [];
    let size = 0;
    const reader = request.body?.getReader();
    while (reader) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        return tooLarge;
      }
      chunks.push(value);
    }
    const text = new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks));
    const value: unknown = JSON.parse(text);
    if (typeof value === "object" && value !== null && !Array.isArray(value)) {
      return { ok: true, value: value as Record<string, unknown> };
    }
  } catch {
    // Not UTF-8, not JSON, or the connection broke: nothing of it is kept or reported.
  }
  return { ok: false, status: 400, error: "invalid" };
}
