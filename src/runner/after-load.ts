/** What is needed of `window`. */
export interface LoadPage {
  document: { readyState: DocumentReadyState };
  addEventListener: (type: "load", run: () => void) => void;
  removeEventListener: (type: "load", run: () => void) => void;
  setTimeout: (run: () => void, ms?: number) => unknown;
  requestIdleCallback?: (run: () => void, options?: { timeout: number }) => number;
  cancelIdleCallback?: (handle: number) => void;
}

/** An idle moment is waited for at most this long after the load event. */
export const IDLE_TIMEOUT_MS = 2_000;

/** Runs `then` in a task of its own at the first idle moment after the load event (plan 4.3);
 * returns the function that cancels it. */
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

/** Each step in a task of its own after load, then the last result in another; stops at a failure. */
export function inTasks(
  page: LoadPage,
  steps: (() => Promise<unknown>)[],
  then: (last: unknown) => void,
  fail: (error: unknown) => void,
): () => void {
  let stopped = false;
  let cancel = () => {};
  const next = (i: number, last?: unknown) =>
    (cancel = afterLoad(page, () => {
      if (i === steps.length) return then(last);
      steps[i]!().then(
        (value) => stopped || next(i + 1, value),
        (error: unknown) => stopped || fail(error),
      );
    }));
  next(0);
  return () => {
    stopped = true;
    cancel();
  };
}
