import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/session";
const forbid = () => NextResponse.json({ error: "Forbidden" }, { status: 403 });
const guard = async () => { const u = await getCurrentUser(); return !u || u.role !== "admin"; };
import { syncFieldSamples } from "@/lib/samples-data";

/** Pull visit samples from «الميدان» now. */
export async function POST() {
  if (await guard()) return forbid();
  const r = await syncFieldSamples(true);
  return NextResponse.json(r, { status: r.ok ? 200 : 502 });
}
