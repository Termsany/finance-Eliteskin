#!/usr/bin/env bash
# «المالية» — brings the server to a commit on origin/main and redeploys. Run by the GitHub "Deploy to VPS"
# workflow over SSH (the deploy key is locked to this one script), and safe to run by hand.
#
#   deploy/auto-deploy.sh                 deploy the head of origin/main (by hand, or an old workflow)
#   ssh … "deploy <40-hex sha>"           deploy exactly that commit — the one CI tested and built — if it is on main
#
# "Deployed" is the commit in .git/deployed-sha, written only after a build AND the readiness check passed
# (/api/health: database up and every migration applied), so a failed deploy is retried on the next push instead
# of being reported as up to date. Never force-resets over local history; only swaps containers after a successful
# build; puts the last good image back if the new one doesn't come up, and only reports the rollback as done once
# the old version has passed the same check.
#
# Exit codes: 0 deployed (or already up to date) · 1 deploy failed, previous version verified back up (or nothing
# was touched) · 3 deploy failed AND the previous version could not be verified — the site may be down.
set -euo pipefail
SELF="$(readlink -f "$0")"
cd "$(dirname "$SELF")/.."

APP_IMAGE="${APP_IMAGE:-elite-finance-app}"
HEALTH_URL="${HEALTH_URL:-http://127.0.0.1:3200/api/health}"
HEALTH_TRIES="${DEPLOY_HEALTH_TRIES:-60}"
ROLLBACK_TRIES="${DEPLOY_ROLLBACK_TRIES:-40}"

log() { echo "$(date -uIs) $*"; }
fail() { log "FAIL: $1"; exit "${2:-1}"; }
health() { curl -fs -m 3 "$HEALTH_URL" >/dev/null 2>&1; }
wait_healthy() { local i; for ((i = 1; i <= $1; i++)); do health && return 0; sleep 3; done; return 1; }
# app logs can carry connection strings or tokens: mask anything that looks like one before it reaches the job log
redact() { sed -E 's#[a-zA-Z][a-zA-Z0-9+.-]*://[^[:space:]@/]*@[^[:space:]]*#[url]#g; s#((password|secret|token|key)=)[^[:space:]]+#\1[hidden]#Ig'; }

# what was asked: nothing / "deploy" (head of main) or "deploy <sha>" (exactly that commit)
req="${SSH_ORIGINAL_COMMAND:-$*}"
want=""
if [[ "$req" =~ ^deploy\ ([0-9a-f]{40})$ ]]; then want="${BASH_REMATCH[1]}"
elif [[ -n "$req" && "$req" != "deploy" ]]; then fail "unknown request — expected 'deploy' or 'deploy <commit sha>'"
fi

# one deploy at a time
exec 9>.git/deploy.lock
flock -w 900 9 || fail "another deploy is still running after 15 min"

state_file=.git/deployed-sha
self_sum="$(sha1sum < "$SELF")"
git fetch origin main --quiet
remote_head="$(git rev-parse origin/main)"
target="$remote_head"
if [ -n "$want" ]; then
  git cat-file -e "${want}^{commit}" 2>/dev/null && git merge-base --is-ancestor "$want" origin/main \
    || fail "commit ${want:0:7} is not on origin/main — refusing to deploy it"
  target="$want"
fi
deployed="$(cat "$state_file" 2>/dev/null || echo none)"

if [ "$deployed" = "$target" ] && health; then
  log "up to date ($target)"; exit 0
fi
if [ -n "$want" ] && [ "$deployed" != none ] && git merge-base --is-ancestor "$target" "$deployed" 2>/dev/null && health; then
  log "a newer commit (${deployed:0:7}) is already deployed and healthy — nothing to do for ${target:0:7}"; exit 0
fi
[ -z "$(git status --porcelain --untracked-files=no)" ] || fail "uncommitted changes on the server — refusing to deploy over them"
head="$(git rev-parse HEAD)"
if [ "$head" != "$target" ]; then
  if git merge-base --is-ancestor HEAD "$target"; then
    git merge --ff-only "$target" --quiet || fail "could not fast-forward to ${target:0:7}"
  elif git merge-base --is-ancestor "$target" HEAD && git merge-base --is-ancestor HEAD origin/main; then
    # an earlier failed attempt left the checkout on a newer commit of main: go back to the tested one (nothing is lost,
    # every commit stays on origin/main)
    git reset --quiet --keep "$target" || fail "could not move the checkout to ${target:0:7}"
  else
    fail "the server's copy has diverged from GitHub — needs a manual look"
  fi
fi

# this script may have just been updated: run the new version once so fixes apply now
if [ -z "${DEPLOY_REEXEC:-}" ] && [ "$(sha1sum < "$SELF")" != "$self_sum" ]; then
  log "deploy script changed — running the new version"
  exec 9>&-
  DEPLOY_REEXEC=1 exec bash "$SELF" "$@"
fi

log "deploying $deployed -> $target"
docker image prune -f >/dev/null 2>&1 || true
docker builder prune -f --filter until=24h >/dev/null 2>&1 || true
log "disk: $(df -h / | awk 'NR==2{print $4" free of "$2}')"

docker compose up -d db || fail "the database container did not start — the running version is untouched"

# keep something to roll back to: the first time, the image that is running now (if it is healthy) becomes "good"
if ! docker image inspect "$APP_IMAGE:good" >/dev/null 2>&1; then
  if health && docker image inspect "$APP_IMAGE" >/dev/null 2>&1; then
    docker image tag "$APP_IMAGE" "$APP_IMAGE:good" && log "kept the running image as the rollback point"
  else
    log "WARNING: no known-good image to roll back to"
  fi
fi

docker compose build app || fail "build failed for ${target:0:7} — the running version is untouched"
docker compose up -d app || log "starting the new container failed"

if wait_healthy "$HEALTH_TRIES"; then
  printf '%s\n' "$target" > "$state_file.tmp" && mv "$state_file.tmp" "$state_file"
  docker image tag "$APP_IMAGE" "$APP_IMAGE:good" || log "WARNING: could not tag the new image as good"
  log "OK: deployed $target, readiness check passed (database up, migrations applied)"
  # sync status for the job log: counts and times only, never Daftra's own messages
  docker compose exec -T db psql -qtA -U finance -d finance -c \
    "SELECT 'daftra sync: ok=' || coalesce(ok::text,'never') || ', finished=' || coalesce(finished_at::text,'never') || ', invoices=' || (SELECT count(*) FROM daftra_invoices) FROM daftra_sync WHERE id=1;" 2>/dev/null || true
  exit 0
fi

log "the new version did not pass the readiness check (migration or boot failure) — last app log lines:"
docker compose logs --no-color --tail 60 app 2>&1 | redact || true
if ! docker image inspect "$APP_IMAGE:good" >/dev/null 2>&1; then
  fail "${target:0:7} did not come up and there is no previous image to put back — the site may be DOWN, needs a manual look" 3
fi
log "rolling back to the last good image"
docker image tag "$APP_IMAGE:good" "$APP_IMAGE" || fail "ROLLBACK FAILED: could not retag the previous image — the site may be DOWN" 3
docker compose up -d --no-build app || log "starting the previous container reported an error"
if wait_healthy "$ROLLBACK_TRIES"; then
  log "rollback verified: the previous version is back and passed the readiness check"
  fail "${target:0:7} did not come up healthy — the previous version is running again; will retry on the next push"
fi
docker compose logs --no-color --tail 30 app 2>&1 | redact || true
fail "ROLLBACK FAILED: ${target:0:7} did not come up and the previous version did not pass the readiness check either — the site may be DOWN, needs a manual look" 3
