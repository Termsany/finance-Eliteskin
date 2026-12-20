import { NextResponse } from "next/server";
import { query } from "@/lib/db";
import { readiness } from "@/lib/readiness";

export const dynamic = "force-dynamic";

/**
 * Public health/readiness check used by Docker, the deploy script and install.sh: 200 only when the database answers
 * and every migration in this build is applied; 503 otherwise. Counts only, no details.
 */
export async function GET() {
  const r = await readiness(text => query(text));
  return NextResponse.json(r, { status: r.ok ? 200 : 503, headers: { "cache-control": "no-store" } });
}
