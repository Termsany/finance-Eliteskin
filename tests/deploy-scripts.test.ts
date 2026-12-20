// The deploy shell scripts, run for real with bash against throwaway git repos, with docker/curl/sleep replaced by
// stubs on PATH (no Docker daemon, no network, no server). Each stub records what it was asked to do.
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = resolve(".");
const gitEnv = { GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.invalid", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.invalid" };
const git = (cwd: string, ...a: string[]) => execFileSync("git", a, { cwd, env: { ...process.env, ...gitEnv }, encoding: "utf8" }).trim();
const sh = (p: string, body: string) => { writeFileSync(p, body); chmodSync(p, 0o755); };

const DOCKER = `#!/usr/bin/env bash
S="$STUB"; echo "docker $*" >> "$S/calls.log"
img() { echo "$S/img/$(echo "$1" | tr '/:' '__')"; }
case "$1 $2" in
  "image inspect") [ -f "$(img "$3")" ] ;;
  "image tag") cp "$(img "$3")" "$(img "$4")" ;;
  "image prune"|"builder prune") exit 0 ;;
  "compose build") [ -f "$S/build_fail" ] && { echo "build error" >&2; exit 1; }; echo new > "$(img elite-finance-app)" ;;
  "compose up")
    case "$*" in *" db"*) exit 0 ;; esac
    [ -f "$S/up_fail" ] && exit 1
    cp "$(img elite-finance-app)" "$S/running" ;;
  "compose logs") echo "Error: connect postgres://finance:Pw0rd@db:5432/finance failed token=abc123" ;;
  "compose exec") echo "daftra sync: ok=true" ;;
  *) echo "unexpected docker $*" >&2; exit 9 ;;
esac
`;
// healthy iff the running image is listed in $STUB/healthy
const CURL = `#!/usr/bin/env bash
echo "curl $*" >> "$STUB/calls.log"
r="$(cat "$STUB/running" 2>/dev/null || true)"
[ -n "$r" ] && grep -qw "$r" "$STUB/healthy" 2>/dev/null
`;

type Setup = { healthy: string; good?: boolean; buildFail?: boolean; deployed?: "c1" | "c2" };
function setup(o: Setup) {
  const t = mkdtempSync(join(tmpdir(), "fe-deploy-"));
  const origin = join(t, "origin.git"), srv = join(t, "srv"), stub = join(t, "stub");
  git(t, "init", "-q", "--bare", "-b", "main", origin);
  git(t, "clone", "-q", origin, "work");
  const work = join(t, "work");
  mkdirSync(join(work, "deploy"));
  copyFileSync(join(ROOT, "deploy/auto-deploy.sh"), join(work, "deploy/auto-deploy.sh"));
  copyFileSync(join(ROOT, "deploy/update.sh"), join(work, "deploy/update.sh"));
  writeFileSync(join(work, "app.txt"), "1");
  git(work, "add", "-A"); git(work, "commit", "-qm", "c1"); git(work, "push", "-q", "origin", "HEAD:main");
  const c1 = git(work, "rev-parse", "HEAD");
  git(t, "clone", "-q", "-b", "main", origin, srv);
  writeFileSync(join(work, "app.txt"), "2"); git(work, "commit", "-qam", "c2"); git(work, "push", "-q", "origin", "HEAD:main");
  const c2 = git(work, "rev-parse", "HEAD");
  writeFileSync(join(srv, ".git/deployed-sha"), `${o.deployed === "c2" ? c2 : c1}\n`);
  mkdirSync(join(stub, "img"), { recursive: true }); mkdirSync(join(stub, "bin"));
  sh(join(stub, "bin/docker"), DOCKER); sh(join(stub, "bin/curl"), CURL); sh(join(stub, "bin/sleep"), "#!/bin/sh\nexit 0\n");
  writeFileSync(join(stub, "img/elite-finance-app"), "old\n");
  if (o.good !== false) writeFileSync(join(stub, "img/elite-finance-app_good"), "old\n");
  writeFileSync(join(stub, "running"), "old\n");
  writeFileSync(join(stub, "healthy"), o.healthy);
  if (o.buildFail) writeFileSync(join(stub, "build_fail"), "");
  const run = (args: string[] = [], env: Record<string, string> = {}, script = "deploy/auto-deploy.sh") =>
    spawnSync("bash", [join(srv, script), ...args], { cwd: srv, encoding: "utf8", env: { ...process.env, ...gitEnv, PATH: `${join(stub, "bin")}:${process.env.PATH}`, STUB: stub, DEPLOY_HEALTH_TRIES: "3", DEPLOY_ROLLBACK_TRIES: "3", ...env } });
  const deployed = () => readFileSync(join(srv, ".git/deployed-sha"), "utf8").trim();
  const running = () => readFileSync(join(stub, "running"), "utf8").trim();
  const calls = () => readFileSync(join(stub, "calls.log"), "utf8");
  return { t, work, srv, stub, c1, c2, run, deployed, running, calls };
}

describe("deploy/auto-deploy.sh", () => {
  it("deploys, records the commit and tags the new image good only after the readiness check passed", () => {
    const s = setup({ healthy: "old new" });
    const r = s.run();
    expect(r.status).toBe(0);
    expect(r.stdout).toMatch(/OK: deployed/);
    expect(s.deployed()).toBe(s.c2);
    expect(readFileSync(join(s.stub, "img/elite-finance-app_good"), "utf8").trim()).toBe("new");
    expect(r.stdout).not.toMatch(/message=/);   // no raw sync messages in the job log
  });

  it("a failed build leaves the running version and deployed-sha untouched", () => {
    const s = setup({ healthy: "old new", buildFail: true });
    const r = s.run();
    expect(r.status).toBe(1);
    expect(s.deployed()).toBe(s.c1);
    expect(s.running()).toBe("old");
    expect(s.calls()).not.toMatch(/compose up -d app/);
  });

  it("a migration/boot failure rolls back, verifies the old version, and never records the failed commit", () => {
    const s = setup({ healthy: "old" });
    const r = s.run();
    expect(r.status).toBe(1);
    expect(r.stdout).toMatch(/rollback verified/);
    expect(s.deployed()).toBe(s.c1);
    expect(s.running()).toBe("old");
    expect(r.stdout + r.stderr).not.toMatch(/Pw0rd|abc123/);   // app logs are masked
  });

  it("when the rollback does not come up either, it says so (exit 3) instead of claiming success", () => {
    const s = setup({ healthy: "" });
    const r = s.run();
    expect(r.status).toBe(3);
    expect(r.stdout).toMatch(/ROLLBACK FAILED/);
    expect(r.stdout).not.toMatch(/rollback verified|previous version is back/);
    expect(s.deployed()).toBe(s.c1);
  });

  it("with no good image yet, the healthy running image is kept as the rollback point before building", () => {
    const s = setup({ healthy: "old", good: false });
    const r = s.run();
    expect(r.status).toBe(1);
    expect(r.stdout).toMatch(/kept the running image as the rollback point/);
    expect(r.stdout).toMatch(/rollback verified/);
    expect(s.running()).toBe("old");
  });

  it("with no image to roll back to it reports a possible outage (exit 3)", () => {
    const s = setup({ healthy: "", good: false });
    const r = s.run();
    expect(r.status).toBe(3);
    expect(r.stdout).toMatch(/no previous image to put back/);
  });

  it("'deploy <sha>' deploys exactly the tested commit even when main has moved on", () => {
    const s = setup({ healthy: "old new" });
    writeFileSync(join(s.work, "app.txt"), "3"); git(s.work, "commit", "-qam", "c3"); git(s.work, "push", "-q", "origin", "HEAD:main");
    const r = s.run([], { SSH_ORIGINAL_COMMAND: `deploy ${s.c2}` });
    expect(r.status).toBe(0);
    expect(s.deployed()).toBe(s.c2);
    expect(git(s.srv, "rev-parse", "HEAD")).toBe(s.c2);
  });

  it("goes back to the tested commit when an earlier failed attempt left the checkout ahead", () => {
    const s = setup({ healthy: "old new" });
    writeFileSync(join(s.work, "app.txt"), "3"); git(s.work, "commit", "-qam", "c3"); git(s.work, "push", "-q", "origin", "HEAD:main");
    git(s.srv, "fetch", "-q", "origin", "main"); git(s.srv, "merge", "-q", "--ff-only", "origin/main");
    const r = s.run([], { SSH_ORIGINAL_COMMAND: `deploy ${s.c2}` });
    expect(r.status).toBe(0);
    expect(git(s.srv, "rev-parse", "HEAD")).toBe(s.c2);
    expect(s.deployed()).toBe(s.c2);
  });

  it("refuses a commit that is not on main, and unknown requests, without building", () => {
    const s = setup({ healthy: "old new" });
    git(s.work, "checkout", "-qb", "side"); writeFileSync(join(s.work, "app.txt"), "x"); git(s.work, "commit", "-qam", "side"); git(s.work, "push", "-q", "origin", "side");
    const side = git(s.work, "rev-parse", "HEAD");
    const r = s.run([], { SSH_ORIGINAL_COMMAND: `deploy ${side}` });
    expect(r.status).toBe(1);
    expect(r.stdout).toMatch(/not on origin\/main/);
    const u = s.run([], { SSH_ORIGINAL_COMMAND: "deploy; rm -rf /" });
    expect(u.status).toBe(1);
    expect(existsSync(join(s.stub, "calls.log")) ? s.calls() : "").not.toMatch(/compose build/);
    expect(s.deployed()).toBe(s.c1);
  });

  it("is a no-op when the requested commit is deployed and healthy, or a newer one already is", () => {
    const s = setup({ healthy: "old", deployed: "c2" });
    expect(s.run([], { SSH_ORIGINAL_COMMAND: `deploy ${s.c2}` }).stdout).toMatch(/up to date/);
    expect(s.run([], { SSH_ORIGINAL_COMMAND: `deploy ${s.c1}` }).stdout).toMatch(/newer commit .* already deployed/);
  });

  it("update.sh runs the same script", () => {
    const s = setup({ healthy: "old new" });
    const r = s.run([], {}, "deploy/update.sh");
    expect(r.status).toBe(0);
    expect(s.deployed()).toBe(s.c2);
  });
});

describe("scripts/docker-start.sh", () => {
  const run = (migrate: number, legacy: number, extra: Record<string, string> = {}) => {
    const t = mkdtempSync(join(tmpdir(), "fe-start-"));
    mkdirSync(join(t, "bin"));
    sh(join(t, "bin/node"), `#!/bin/sh
echo "node $1" >> "${t}/calls.log"
case "$1" in
  scripts/migrate.mjs) exit ${migrate} ;;
  scripts/import-legacy.mjs) exit ${legacy} ;;
  server.js) echo "server pid $$"; exit 0 ;;
esac`);
    const r = spawnSync("sh", ["-c", `sh ${join(ROOT, "scripts/docker-start.sh")}; echo "shell pid $$"`], { cwd: t, encoding: "utf8", env: { ...process.env, PATH: `${join(t, "bin")}:${process.env.PATH}`, ...extra } });
    return { ...r, calls: existsSync(join(t, "calls.log")) ? readFileSync(join(t, "calls.log"), "utf8") : "" };
  };
  it("does not start the server when migrations fail", () => {
    const r = run(1, 0);
    expect(r.calls).toBe("node scripts/migrate.mjs\n");
    expect(r.stderr).toMatch(/migrations failed — the server will not start/);
    expect(r.stdout).not.toMatch(/server pid/);
  });
  it("logs a legacy import failure clearly and still starts the server", () => {
    const r = run(0, 1);
    expect(r.calls).toBe("node scripts/migrate.mjs\nnode scripts/import-legacy.mjs\nnode server.js\n");
    expect(r.stderr).toMatch(/legacy import failed/);
  });
  it("skips the legacy import when LEGACY_IMPORT=off", () => {
    expect(run(0, 1, { LEGACY_IMPORT: "off" }).calls).toBe("node scripts/migrate.mjs\nnode server.js\n");
  });
  it("execs the server (it replaces the shell, so it receives the stop signal)", () => {
    const r = run(0, 0);
    expect(readFileSync(join(ROOT, "scripts/docker-start.sh"), "utf8")).toMatch(/^exec node server\.js$/m);
    expect(r.calls.trim().split("\n").at(-1)).toBe("node server.js");
  });
  it("the Dockerfile runs this script and copies it into the image", () => {
    const d = readFileSync(join(ROOT, "Dockerfile"), "utf8");
    expect(d).toMatch(/CMD \["sh", "scripts\/docker-start\.sh"\]/);
    expect(d).toMatch(/scripts\/docker-start\.sh \.\/scripts\//);
    expect(d).not.toMatch(/; node server\.js/);
  });
});

describe("GitHub workflows", () => {
  const deploy = readFileSync(join(ROOT, ".github/workflows/deploy.yml"), "utf8");
  const ci = readFileSync(join(ROOT, ".github/workflows/ci.yml"), "utf8");
  it("deploys only after CI passed for the same run, and asks the server for that exact commit", () => {
    expect(ci).toMatch(/^\s+workflow_call:/m);
    expect(deploy).toMatch(/check:\n\s+uses: \.\/\.github\/workflows\/ci\.yml/);
    expect(deploy).toMatch(/deploy:\n\s+needs: \[check, config\]/);
    expect(deploy).toMatch(/SHA: \$\{\{ github\.sha \}\}/);
    expect(deploy).toMatch(/"deploy \$\{SHA\}"/);
  });
  it("a missing-secrets run is a visible 'not deployed', not a green deploy", () => {
    expect(deploy).toMatch(/not-deployed:\n\s+needs: \[check, config\]\n\s+if: needs\.config\.outputs\.ready != 'true'/);
    expect(deploy).toMatch(/::warning title=NOT DEPLOYED::/);
    expect(deploy).toMatch(/GITHUB_STEP_SUMMARY/);
    expect(deploy).not.toMatch(/Skipping\."\n\s+exit 0/);
  });
  it("CI runs the database tests against a throwaway PostgreSQL 16", () => {
    expect(ci).toMatch(/image: postgres:16/);
    expect(ci).toMatch(/TEST_PG_ADMIN_URL: postgres:\/\/postgres@localhost:5432\/postgres/);
  });
});
