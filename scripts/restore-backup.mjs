// Restores an «المالية» backup file into the database at DATABASE_URL, in ONE transaction (all or nothing).
//
//   DATABASE_URL=postgres://… node scripts/restore-backup.mjs <backup.json> --replace [--defer-mirror-refs]
//
// - Run migrations first (scripts/migrate.mjs) so the tables exist.
// - --replace is required: the app's own tables in the file are emptied and refilled from the file.
// - A "full" backup (the nightly copy on the server) also replaces every app_settings row, password and keys included.
//   A "download" backup (from the settings page) carries no password or keys: its settings are written over the same
//   keys and every other setting (password, keys) is kept as it is.
// - Some app rows point at Daftra's mirror (e.g. a rep's product). In an empty database that mirror is not synced yet,
//   so such rows fail their reference check. --defer-mirror-refs restores them anyway (needs a superuser); the
//   references resolve once Daftra syncs. Without it the restore stops and says which table needs it.
// The Daftra mirror itself is not in any backup: connect Daftra and sync after restoring.
import { readFileSync } from "node:fs";
import pg from "pg";

const args = process.argv.slice(2);
const file = args.find(a => !a.startsWith("--"));
const replace = args.includes("--replace"), deferMirror = args.includes("--defer-mirror-refs");
const die = (msg, code = 1) => { console.error(`restore: ${msg}`); process.exit(code); };
if (!file) die("usage: node scripts/restore-backup.mjs <backup.json> --replace [--defer-mirror-refs]", 2);
if (!process.env.DATABASE_URL) die("DATABASE_URL is not set", 2);

let backup;
try { backup = JSON.parse(readFileSync(file, "utf8")); } catch (e) { die(`cannot read the file as JSON (corrupt or partial?): ${e.message}`); }
if (backup?.app !== "elite-finance") die("this is not an «المالية» backup");
if (backup.kind !== "full" && backup.kind !== "download") die("unknown backup kind (older backups without a kind are not restored automatically)");
if (!backup.tables || typeof backup.tables !== "object" || !backup.counts) die("the file has no tables or counts");
for (const [t, rows] of Object.entries(backup.tables)) {
  if (!/^[a-z_][a-z0-9_]*$/.test(t)) die(`bad table name ${JSON.stringify(t)}`);
  if (!Array.isArray(rows) || backup.counts[t] !== rows.length) die(`table ${t}: the row count does not match the file's own count (partial file?)`);
}
if (!Array.isArray(backup.tables.app_settings)) die("the file has no app_settings");

const tables = Object.keys(backup.tables).filter(t => t !== "app_settings");
const client = new pg.Client({ connectionString: process.env.DATABASE_URL });

async function main() {
  await client.connect();
  await client.query("BEGIN");
  for (const t of [...tables, "app_settings"]) {
    const r = await client.query("SELECT to_regclass($1) IS NOT NULL ok", [`public.${t}`]);
    if (!r.rows[0].ok) throw new Error(`table ${t} does not exist — run scripts/migrate.mjs first`);
  }
  // parents before children, from the foreign keys between the tables being restored
  const fk = await client.query(`SELECT c.conrelid::regclass::text child, c.confrelid::regclass::text parent
    FROM pg_constraint c WHERE c.contype='f' AND c.conrelid::regclass::text = ANY($1)`, [tables]);
  const deps = new Map(tables.map(t => [t, new Set()]));
  for (const { child, parent } of fk.rows) if (child !== parent && deps.has(parent)) deps.get(child).add(parent);
  const order = [], seen = new Set();
  const visit = (t, path = new Set()) => {
    if (seen.has(t)) return;
    if (path.has(t)) throw new Error(`circular references at ${t}`);
    path.add(t); for (const p of deps.get(t)) visit(p, path); path.delete(t);
    seen.add(t); order.push(t);
  };
  tables.forEach(t => visit(t));

  const busy = [];
  for (const t of order) if ((await client.query(`SELECT EXISTS (SELECT 1 FROM ${t}) x`)).rows[0].x) busy.push(t);
  if (busy.length && !replace) { const e = new Error(`the database already has data in: ${busy.join(", ")} — pass --replace to replace it`); e.code2 = 3; throw e; }

  for (const t of [...order].reverse()) await client.query(`DELETE FROM ${t}`);
  if (deferMirror) await client.query("SET LOCAL session_replication_role = replica");
  for (const t of order) {
    const rows = backup.tables[t];
    if (!rows.length) continue;
    try {
      await client.query("SAVEPOINT t");
      await client.query(`INSERT INTO ${t} SELECT * FROM json_populate_recordset(NULL::${t}, $1::json)`, [JSON.stringify(rows)]);
      await client.query("RELEASE SAVEPOINT t");
    } catch (e) {
      if (e.code === "23503") throw new Error(`${t}: rows refer to Daftra data that is not synced in this database yet — run again with --defer-mirror-refs (${e.detail || e.message})`);
      throw new Error(`${t}: ${e.message}`);
    }
  }
  if (deferMirror) await client.query("SET LOCAL session_replication_role = origin");

  const settings = backup.tables.app_settings;
  if (backup.kind === "full") await client.query("DELETE FROM app_settings");
  for (const s of settings) {
    if (typeof s?.key !== "string" || typeof s?.value !== "string") throw new Error("app_settings: a row without a key or value");
    await client.query("INSERT INTO app_settings(key, value, updated_at) VALUES($1,$2,now()) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value, updated_at=now()", [s.key, s.value]);
  }

  // serial ids continue after the restored ones
  const seqs = await client.query(`SELECT c.table_name t, c.column_name col, pg_get_serial_sequence(quote_ident(c.table_name), c.column_name) seq
    FROM information_schema.columns c WHERE c.table_schema='public' AND c.table_name = ANY($1) AND pg_get_serial_sequence(quote_ident(c.table_name), c.column_name) IS NOT NULL`, [order]);
  for (const { t, col, seq } of seqs.rows) {
    await client.query(`SELECT setval($1, GREATEST(coalesce((SELECT max(${col}) FROM ${t}), 0), 1), (SELECT max(${col}) FROM ${t}) IS NOT NULL)`, [seq]);
  }

  for (const t of order) {
    const n = Number((await client.query(`SELECT count(*) n FROM ${t}`)).rows[0].n);
    if (n !== backup.tables[t].length) throw new Error(`${t}: ${n} rows after restore, the file has ${backup.tables[t].length}`);
  }
  await client.query("COMMIT");
  console.log(`restore: done — ${order.length} tables, ${order.reduce((a, t) => a + backup.tables[t].length, 0)} rows, ${settings.length} settings (${backup.kind} backup taken ${backup.taken_at})`);
}

main().then(() => client.end()).catch(async e => {
  await client.query("ROLLBACK").catch(() => {});
  await client.end().catch(() => {});
  die(`${e.message} — nothing was changed`, e.code2 || 1);
});
