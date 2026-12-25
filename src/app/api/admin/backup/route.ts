import { NextResponse } from "next/server";
import { forbidden, getCurrentUser } from "@/lib/session";
import { clientIp } from "@/lib/rate-limit";
import { buildBackup } from "@/lib/backup";
import { safeMessage } from "@/lib/backup-disk";
import { securityEvent } from "@/lib/security-log";

/** Downloads a backup of the app's own data as JSON (Daftra data re-syncs, so it isn't included).
 *  This is the "download" kind: only allow-listed settings, no password hash, keys, tokens or session data.
 *  If any table cannot be read the download fails instead of handing over an incomplete copy. */
export async function GET(req: Request) {
  if (!(await getCurrentUser())) return forbidden();
  await securityEvent("backup_download", { ip: clientIp(req) });
  let backup;
  try { backup = await buildBackup("download"); }
  catch (e) {
    console.error("backup download failed:", safeMessage(e));
    return NextResponse.json({ error: "تعذّر إعداد النسخة الاحتياطية الآن لأن بعض البيانات لم تُقرأ كاملة. لم تُنزَّل نسخة ناقصة؛ حاول مرة أخرى بعد قليل." }, { status: 503, headers: { "cache-control": "no-store" } });
  }
  const date = new Date().toISOString().slice(0, 10);
  return new NextResponse(JSON.stringify(backup, null, 2), {
    headers: {
      "content-type": "application/json; charset=utf-8",
      "content-disposition": `attachment; filename="elite-finance-backup-${date}.json"`,
      "cache-control": "no-store",
    },
  });
}
