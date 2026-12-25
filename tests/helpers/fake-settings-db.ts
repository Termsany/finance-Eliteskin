// An in-memory stand-in for the app_settings table, enough for the auth code paths: plain queries,
// and pool.connect() clients with BEGIN/COMMIT/ROLLBACK that really undo a failed transaction.
// Synthetic data only. `failWhen` makes a chosen statement throw, to test the failure paths.
export type FakeDb = ReturnType<typeof createFakeSettingsDb>;

export function createFakeSettingsDb(initial: Record<string, string> = {}) {
  const store = new Map<string, string>(Object.entries(initial));
  let failWhen: ((sql: string, params: unknown[]) => boolean) | null = null;
  const log: string[] = [];
  /** Hashes of the sessions signed out, and the security events recorded. */
  const revoked = new Set<string>(), events: string[] = [];

  function exec(target: Map<string, string>, sql: string, params: unknown[] = []) {
    log.push(sql.replace(/\s+/g, " ").trim());
    if (failWhen?.(sql, params)) throw new Error("synthetic database failure");
    if (/^SELECT value FROM app_settings WHERE key=\$1/i.test(sql)) {
      const v = target.get(String(params[0]));
      return { rows: v === undefined ? [] : [{ value: v }], rowCount: v === undefined ? 0 : 1 };
    }
    if (/^INSERT INTO app_settings/i.test(sql)) {
      const m = /VALUES\('([a-z_]+)',\s*\$1/i.exec(sql);
      if (m) target.set(m[1], String(params[0])); else target.set(String(params[0]), String(params[1]));
      return { rows: [], rowCount: 1 };
    }
    if (/^DELETE FROM app_settings WHERE key=\$1/i.test(sql)) { target.delete(String(params[0])); return { rows: [], rowCount: 1 }; }
    if (/^INSERT INTO revoked_sessions/i.test(sql)) { revoked.add(String(params[0])); return { rows: [], rowCount: 1 }; }
    if (/^DELETE FROM revoked_sessions/i.test(sql)) return { rows: [], rowCount: 0 };
    if (/^SELECT 1 FROM revoked_sessions/i.test(sql)) return { rows: revoked.has(String(params[0])) ? [{}] : [], rowCount: 0 };
    if (/^DELETE FROM security_events/i.test(sql)) return { rows: [], rowCount: 0 };
    if (/^INSERT INTO security_events/i.test(sql)) { events.push(String(params[0])); return { rows: [], rowCount: 1 }; }
    if (/login_attempts/i.test(sql)) return { rows: [], rowCount: 0 };
    throw new Error(`fake db: unexpected statement ${sql}`);
  }

  const query = async (sql: string, params: unknown[] = []) => exec(store, sql, params);
  const connect = async () => {
    let tx: Map<string, string> | null = null;
    return {
      query: async (sql: string, params: unknown[] = []) => {
        if (/^BEGIN/i.test(sql)) { log.push("BEGIN"); tx = new Map(store); return { rows: [] }; }
        if (/^COMMIT/i.test(sql)) {
          log.push("COMMIT");
          if (failWhen?.(sql, params)) throw new Error("synthetic database failure");
          if (tx) { store.clear(); for (const [k, v] of tx) store.set(k, v); } tx = null; return { rows: [] };
        }
        if (/^ROLLBACK/i.test(sql)) { log.push("ROLLBACK"); tx = null; return { rows: [] }; }
        return exec(tx ?? store, sql, params);
      },
      release: () => { log.push("RELEASE"); },
    };
  };
  return {
    store, log, revoked, events, query, connect,
    failOn(fn: ((sql: string, params: unknown[]) => boolean) | null) { failWhen = fn; },
  };
}
