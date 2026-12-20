import { NextResponse } from "next/server";
import { forbidden, getCurrentUser } from "@/lib/session";
import { readBackupStatus } from "@/lib/backup-disk";

export const dynamic = "force-dynamic";

/** The nightly backup's last success and last failure (times, file name, size, stage — never contents or secrets). */
export async function GET() {
  if (!(await getCurrentUser())) return forbidden();
  const s = await readBackupStatus().catch(() => null);
  if (!s) return NextResponse.json({ error: "تعذّرت قراءة حالة النسخ الاحتياطي" }, { status: 503 });
  return NextResponse.json(s, { headers: { "cache-control": "no-store" } });
}
