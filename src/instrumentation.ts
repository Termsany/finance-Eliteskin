/** Background jobs while the server runs: sync with Daftra (every 15 minutes, for «Status») and a once-a-day local backup of the app's data. */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.NODE_ENV !== "production") return;
  // say at boot (without the value) when sign-in will be refused because SESSION_SECRET is missing or not independent
  const { sessionSecret } = await import("@/lib/session");
  try { sessionSecret(); } catch (e) { console.error(`[auth] sign-in is disabled: ${(e as Error).message}`); }
  const { syncIfStale } = await import("@/lib/daftra");
  const { backupIfDue } = await import("@/lib/backup-disk");
  const { pushBriefingIfDue } = await import("@/lib/briefing-push");
  // the installer wrote SYNC_EVERY_MINUTES=60 on the server as the old default: an hour there now reads as the new default
  const asked = Number(process.env.SYNC_EVERY_MINUTES), minutes = asked && asked !== 60 ? Math.max(15, asked) : 15;
  const tick = () => {
    void syncIfStale(minutes - 1).catch(e => console.error("scheduled daftra sync", e));
    void backupIfDue().catch(e => console.error("scheduled backup", e));
    void pushBriefingIfDue().catch(e => console.error("scheduled briefing", e));
  };
  setTimeout(tick, 30_000);
  setInterval(tick, 5 * 60_000);
}
