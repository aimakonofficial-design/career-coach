"use client";

import { useEffect } from "react";
import { useRouter } from "@/i18n/navigation";

/** When this tab's lesson page last had a save or a pass stored. */
let storedAt = 0;
export const markStored = () => void (storedAt = Date.now());
/** When each render of a page was first shown here, by the render's id. */
const shownAt = new Map<string, number>();

/**
 * A page that shows progress, shown again by Back from the client router's cache after a
 * lesson stored something since: fetched again. Back right after leaving a lesson can
 * discard the lesson page's own refresh (Next 15.5, `dispatchAction`; issue #157).
 */
export function FreshOnReturn({ render }: { render: string }) {
  const router = useRouter();
  useEffect(() => {
    const first = shownAt.get(render);
    if (first === undefined) shownAt.set(render, Date.now());
    else if (storedAt > first) router.refresh();
  }, [render, router]);
  return null;
}
