#!/bin/sh
# API container start-up:
#  0. Secrets. JWT_SECRET and PII_ENCRYPTION_KEY come from .env when set. Otherwise a random
#     value is generated on first start and kept in the `secrets` volume, so a fresh clone runs
#     with no setup and the PII map stays decryptable across restarts (SRS-M-004).
#  1. db:setup. Idempotent: it creates the roles and database if missing, applies new
#     migrations, re-applies the insert-only grants (SRS-A-002) and seeds the officer login.
#  2. Optionally seeds the three Demo Mode cases (skipped when they already exist).
#  3. Starts the API (plus its in-process pipeline worker) as PID 1, so it receives signals.
set -e
APP_DIR="${APP_DIR:-/app}"
cd "$APP_DIR/apps/api"
# Call tsx directly: npx would sit between Docker and node as PID 1, and could try to download tsx.
TSX="$APP_DIR/node_modules/.bin/tsx"

SECRETS_DIR="${SECRETS_DIR:-$APP_DIR/secrets}"
# Prints the stored secret $1, creating it with $2 random bytes (hex) the first time.
stored_secret() {
  f="$SECRETS_DIR/$1"
  if [ ! -s "$f" ]; then
    (umask 077 && node -e "process.stdout.write(require('crypto').randomBytes($2).toString('hex'))" > "$f")
    echo "[entrypoint] generated $1 (kept in the secrets volume)" >&2
  fi
  cat "$f"
}
# The .env.example placeholder counts as unset.
if [ -z "$JWT_SECRET" ] || [ "$JWT_SECRET" = "change-me-to-a-long-random-string" ]; then
  JWT_SECRET="$(stored_secret jwt_secret 48)"
fi
if [ -z "$PII_ENCRYPTION_KEY" ]; then
  PII_ENCRYPTION_KEY="$(stored_secret pii_encryption_key 32)"
fi
export JWT_SECRET PII_ENCRYPTION_KEY

echo "[entrypoint] database setup"
"$TSX" src/db/setup.ts

if [ "${SEED_ON_START:-true}" = "true" ] && [ "${DEMO_MODE:-true}" = "true" ]; then
  echo "[entrypoint] seeding demo cases (skips any already seeded)"
  "$TSX" seed/seed.ts
fi

echo "[entrypoint] starting API on port ${API_PORT:-4000}"
exec "$TSX" src/index.ts
