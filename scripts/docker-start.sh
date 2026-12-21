#!/bin/sh
# Container entrypoint for «المالية»: migrations must succeed before the server starts.
#  1. node scripts/migrate.mjs — if it fails the container exits non-zero and the server never starts, so the health
#     check fails and the deploy script puts the previous image back (instead of serving on a half-migrated schema).
#  2. node scripts/import-legacy.mjs — the optional one-time import from the first version. Its failure is logged
#     clearly but does not stop the app (set LEGACY_IMPORT=off to skip it entirely).
#  3. exec node server.js — the server replaces this shell, so it receives Docker's stop signal directly.
set -eu
log() { echo "[start] $*" >&2; }

if ! node scripts/migrate.mjs; then
  log "FATAL: database migrations failed — the server will not start. See the error above."
  exit 1
fi

if [ "${LEGACY_IMPORT:-auto}" = "off" ]; then
  log "legacy import skipped (LEGACY_IMPORT=off)"
elif node scripts/import-legacy.mjs; then
  :
else
  log "WARNING: legacy import failed (exit $?) — the app starts without it; nothing was imported. See the error above."
fi

exec node server.js
