import { NextResponse } from "next/server";
import { forbidden, getCurrentUser } from "@/lib/session";
import { syncFieldSamples } from "@/lib/samples-data";

/** Pull visit samples from «الميدان» now. */
export async function POST() {
  if (!(await getCurrentUser())) return forbidden();
  const r = await syncFieldSamples(true);
  return NextResponse.json(r, { status: r.ok ? 200 : 502 });
}
