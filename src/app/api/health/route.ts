import { NextResponse } from "next/server";

// Liveness probe for uptime checks and Playwright's webServer wait.
export function GET() {
  return NextResponse.json({ status: "ok" });
}
