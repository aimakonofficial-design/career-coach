type Click = Pick<
  MouseEvent,
  "button" | "ctrlKey" | "metaKey" | "shiftKey" | "altKey" | "preventDefault"
>;

/**
 * The architect's guard (L3b-2b-2): while the browser says it is offline, a plain click stops
 * and the bar's polite line is told. A modified or middle click opens another tab, and keeps
 * this page: left alone, as is every click online. Prefetched or not: one rule.
 */
export function stopOffline(event: Click, online: boolean, tell: () => void) {
  const { button, ctrlKey, metaKey, shiftKey, altKey } = event;
  if (online || button !== 0 || ctrlKey || metaKey || shiftKey || altKey) return;
  event.preventDefault();
  tell();
}

/**
 * The line under the editor offline (designer): with no copy on the device, none is promised
 * (with a conflict waiting, no save either: the bar's short no-copy text); a conflict holds the
 * saves, so none is promised; otherwise the copy and the save at `online`.
 */
export const offlineLine = ({
  storageOff,
  conflict,
}: {
  storageOff: boolean;
  conflict: boolean;
}) =>
  storageOff
    ? conflict
      ? "offlineBarNoCopy"
      : "offlineNoCopy"
    : conflict
      ? "offlineHeld"
      : "offline";
