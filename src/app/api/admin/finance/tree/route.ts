import { NextResponse } from "next/server";
import { forbidden, getCurrentUser } from "@/lib/session";
import { loadFinTree } from "@/lib/fin-tree";

/** The home's tree: one fiscal year by month. `?from=YYYY-MM` picks the year by its first month. Read-only. */
export async function GET(req: Request) {
  if (!(await getCurrentUser())) return forbidden();
  try { return NextResponse.json(await loadFinTree(new URL(req.url).searchParams.get("from"))); }
  catch (e) { console.error("tree GET error:", e); return NextResponse.json({ error: "تعذر تحميل شجرة السنة" }, { status: 500 }); }
}
