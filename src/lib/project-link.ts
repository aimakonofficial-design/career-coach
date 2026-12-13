// The one check of a project link (plan item J1a; decision 0027, P4): the schema, the
// repository and the project page rest on these. Pure, so both sides may import it.

/** What the learner typed, trimmed: at most this many Unicode code points (P4's limit). */
export const LINK_MAX_CODE_POINTS = 500;
/** The schema's cap in UTF-16 units: 500 code points never exceed it. */
export const LINK_MAX_UNITS = 1000;
/** The address as the URL parser writes it, as stored: at most this many UTF-16 units. */
export const LINK_MAX_STORED = 2000;

/**
 * The link as the URL parser writes it, or null: https, no user name or password, at most
 * 2,000 UTF-16 units before and after parsing, and no backslash, the one character JSON would
 * escape that the parser leaves. No 500 limit: it also reads links stored before that limit.
 */
export function parseLink(text: unknown): string | null {
  if (typeof text !== "string" || text.length > LINK_MAX_STORED) return null;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username !== "" || url.password !== "") return null;
  return url.href.length <= LINK_MAX_STORED && !url.href.includes("\\") ? url.href : null;
}

/**
 * Why a typed link cannot be saved, or null when it can: spaces and line breaks at both ends
 * are trimmed first; then "too_long" above 500 code points (above 1,000 UTF-16 units without
 * counting), which wins over "bad", anything `parseLink` refuses.
 */
export function linkProblem(typed: string): "too_long" | "bad" | null {
  const text = typed.trim();
  if (text.length > LINK_MAX_UNITS) return "too_long";
  if (text.length > LINK_MAX_CODE_POINTS && [...text].length > LINK_MAX_CODE_POINTS) {
    return "too_long";
  }
  return parseLink(text) === null ? "bad" : null;
}
