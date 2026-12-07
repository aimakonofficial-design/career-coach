/** What is needed of `window`. */
export interface LoadPage {
  document: { readyState: DocumentReadyState };
  addEventListener: (type: "load", run: () => void) => void;
  removeEventListener: (type: "load", run: () => void) => void;
  setTimeout: (run: () => void, ms?: number) => unknown;
  // Not in Safari.
  requestIdleCallback?: (run: () => void, options?: { timeout: number }) => number;
  cancelIdleCallback?: (handle: number) => void;
}

/** An idle moment is waited for at most this long after the load event. */
export const IDLE_TIMEOUT_MS = 2_000;

/**
 * Runs `then` in a task of its own after the load event, at the browser's first idle moment,
 * so that what it starts (CodeMirror's chunk, plan phase 2 section 4.3) is not part of the work
 * that makes the page usable. Returns the function that cancels it.
 */
export function afterLoad(page: LoadPage, then: () => void): () => void {
  let cancelled = false;
  let idle: number | undefined;
  const run = () => void (cancelled || then());
  const onLoad = () => {
    if (cancelled) return;
    if (page.requestIdleCallback)
      idle = page.requestIdleCallback(run, { timeout: IDLE_TIMEOUT_MS });
    else page.setTimeout(run, 1);
  };
  if (page.document.readyState === "complete") onLoad();
  else page.addEventListener("load", onLoad);
  return () => {
    cancelled = true;
    page.removeEventListener("load", onLoad);
    if (idle !== undefined) page.cancelIdleCallback?.(idle);
  };
}

/** Runs `then` now, or, while the field is composing text (an IME), when the composition ends. */
export function unlessComposing(
  composing: boolean,
  field: { addEventListener: (type: "compositionend", run: () => void, o: { once: true }) => void },
  then: () => void,
): void {
  if (composing) field.addEventListener("compositionend", then, { once: true });
  else then();
}
