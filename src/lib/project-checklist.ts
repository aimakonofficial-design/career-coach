// What the project page shows of each tick (plan item J1b-1b): pure, but for `sendTick`.

/** The line under an item whose save failed. */
export type ItemLine =
  "rateLimited" | "unreached" | "unanswered" | "signedOut" | "notFound" | "invalid" | "failed";
/** What one save came to: the whole checklist, a line, or the page stops (`other_user`). */
export type Outcome = { items: { key: string; done: boolean }[] } | ItemLine | "stopped";
export type Checklist = {
  saved: Record<string, boolean>;
  shown: Record<string, boolean>;
  lines: Record<string, ItemLine>;
  /** Changes of each item sent and not yet settled. */
  sending: Record<string, number>;
  stopped: boolean;
};

/** How long a save may take before the page says the site did not answer (as a lesson's). */
export const SAVE_WAIT_MS = 8_000;
const LINES = new Map<unknown, ItemLine>([
  ["rate_limited", "rateLimited"],
  ["signed_out", "signedOut"],
  ["not_found", "notFound"],
  ["invalid", "invalid"],
]);

export function outcomeOf(answer: unknown): Outcome {
  if (answer === "unreached" || answer === "unanswered") return answer;
  const { ok, data, error } = (answer ?? {}) as { ok?: unknown; data?: unknown; error?: unknown };
  if (ok === true && Array.isArray(data))
    return { items: data as { key: string; done: boolean }[] };
  return error === "other_user" ? "stopped" : (LINES.get(error) ?? "failed");
}

/**
 * Sends one tick to the course's project route and answers what it came to. No answer, body
 * and all, within SAVE_WAIT_MS aborts the request: unanswered. A request that could not go is
 * unreached. A refusal is read from the answer's code, whatever its status.
 */
export async function sendTick(
  courseId: string,
  tick: { key: string; done: boolean; user: string },
  fetcher: typeof fetch = fetch,
): Promise<Outcome> {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), SAVE_WAIT_MS);
  try {
    const response = await fetcher(`/api/courses/${encodeURIComponent(courseId)}/project`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(tick),
      signal: abort.signal,
    });
    const body: unknown = await response.json().catch(() => null);
    if (abort.signal.aborted) return "unanswered";
    return outcomeOf(response.ok ? { ok: true, data: body } : { ...Object(body), ok: false });
  } catch {
    return abort.signal.aborted ? "unanswered" : "unreached";
  } finally {
    clearTimeout(timer);
  }
}

const byKey = (items: { key: string; done: boolean }[]) =>
  Object.fromEntries(items.map(({ key, done }) => [key, done]));

export const start = (items: { key: string; done: boolean }[]): Checklist => ({
  saved: byKey(items),
  shown: byKey(items),
  lines: {},
  sending: {},
  stopped: false,
});

/** The checklist with the item flipped, its line gone and its change counted; null: send nothing. */
export function tick(c: Checklist, key: string): Checklist | null {
  if (c.stopped || !Object.hasOwn(c.saved, key)) return null;
  const lines = Object.fromEntries(Object.entries(c.lines).filter(([k]) => k !== key));
  return {
    ...c,
    shown: { ...c.shown, [key]: !c.shown[key] },
    lines,
    sending: { ...c.sending, [key]: (c.sending[key] ?? 0) + 1 },
  };
}

/**
 * One change of `key` settled. Saved: the server's checklist, shown for every item with no
 * change on its way. Not saved: the box back to its saved state with its line, unless a later
 * change of it is on its way. Stopped: every box back, and nothing settles after.
 */
export function settle(c: Checklist, key: string, outcome: Outcome): Checklist {
  if (c.stopped) return c;
  const sending = { ...c.sending, [key]: (c.sending[key] ?? 1) - 1 };
  if (outcome === "stopped") return { ...c, sending, shown: { ...c.saved }, stopped: true };
  if (typeof outcome === "object") {
    const saved = byKey(outcome.items);
    const shown = Object.fromEntries(
      Object.keys(c.saved).map((k) => [k, sending[k] ? c.shown[k] === true : saved[k] === true]),
    );
    return { ...c, saved, shown, sending };
  }
  if (sending[key]) return { ...c, sending };
  return {
    ...c,
    sending,
    shown: { ...c.shown, [key]: c.saved[key] === true },
    lines: { ...c.lines, [key]: outcome },
  };
}
