"use client";

import { useEffect } from "react";
import { clearDevice, SIGNED_OUT } from "@/runner/drafts";

/** After sign-out: removes what this device keeps of the learner (plan phase 2, 4.4). */
export function ClearDevice() {
  useEffect(() => {
    if (!document.cookie.split("; ").includes(`${SIGNED_OUT}=1`)) return;
    clearDevice();
    document.cookie = `${SIGNED_OUT}=; Max-Age=0; Path=/; SameSite=Lax`;
  }, []);
  return null;
}
