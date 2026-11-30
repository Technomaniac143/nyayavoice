#!/bin/sh
# API container start-up:
#  1. db:setup. Idempotent: it creates the roles and database if missing, applies new
#     migrations, re-applies the insert-only grants (SRS-A-002) and seeds the officer login.
#  2. Optionally seeds the three Demo Mode cases (skipped when they already exist).
#  3. Starts the API (plus its in-process pipeline worker) as PID 1, so it receives signals.
set -e
cd "${APP_DIR:-/app}/apps/api"

echo "[entrypoint] database setup"
npx tsx src/db/setup.ts

if [ "${SEED_ON_START:-true}" = "true" ] && [ "${DEMO_MODE:-true}" = "true" ]; then
  echo "[entrypoint] seeding demo cases (skips any already seeded)"
  npx tsx seed/seed.ts
fi

echo "[entrypoint] starting API on port ${API_PORT:-4000}"
exec npx tsx src/index.ts
