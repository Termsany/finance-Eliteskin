import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/session";
import { loadToday } from "@/lib/today-data";

/** The morning report is the text of the daily summary: same figures, same list. */
const buildTodayBriefing = async () => (await loadToday()).briefing;

export async function GET(req: Request) {
  if (!(await getCurrentUser())) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  if (new URL(req.url).searchParams.get("config") === "1") {
    const { getSetting } = await import("@/lib/settings");
    const [webhook, hour, last, login] = await Promise.all([getSetting("briefing_webhook"), getSetting("briefing_hour"), getSetting("briefing_last_sent"), getSetting("last_login")]);
    return NextResponse.json({ webhook: webhook || "", hour: hour ? Number(hour) : 8, last_sent: last || null, last_login: login ? login.split("|")[0].slice(0, 16).replace("T", " ") : null });
  }
  return NextResponse.json(await buildTodayBriefing());
}

/** Save the briefing webhook and hour. */
export async function PUT(req: Request) {
  if (!(await getCurrentUser())) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const { setSetting } = await import("@/lib/settings");
  const b = await req.json().catch(() => null) as { webhook?: unknown; hour?: unknown } | null;
  if (b && "webhook" in b) {
    const w = String(b.webhook || "").trim();
    if (w && !/^https:\/\/.+/.test(w)) return NextResponse.json({ error: "يجب أن يبدأ الرابط بـ https://" }, { status: 400 });
    await setSetting("briefing_webhook", w || null);
    if (!w) await setSetting("briefing_last_sent", null);
  }
  if (b && "hour" in b) { const h = Number(b.hour); if (!(h >= 0 && h <= 23)) return NextResponse.json({ error: "ساعة غير صحيحة" }, { status: 400 }); await setSetting("briefing_hour", String(Math.floor(h))); }
  return NextResponse.json({ ok: true });
}

/** Send the briefing to the webhook right now (test / on-demand). */
export async function POST() {
  if (!(await getCurrentUser())) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const { getSetting } = await import("@/lib/settings");
  const url = (await getSetting("briefing_webhook"))?.trim();
  if (!url) return NextResponse.json({ error: "لم يُحدَّد رابط للتقرير الصباحي" }, { status: 400 });
  const b = await buildTodayBriefing();
  try {
    const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: b.text, content: b.text, title: b.title }), signal: AbortSignal.timeout(15000) });
    if (!r.ok) return NextResponse.json({ error: `الخادم ردّ بخطأ ${r.status}` }, { status: 502 });
    return NextResponse.json({ ok: true });
  } catch { return NextResponse.json({ error: "تعذر الوصول للرابط" }, { status: 502 }); }
}
