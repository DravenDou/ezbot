#!/bin/sh
# Arranque del agente: migraciones del negocio, esquema del world de Postgres y servidor eve.
# Ambos pasos son idempotentes: se pueden correr en cada despliegue.
set -eu

: "${DATABASE_URL:?DATABASE_URL is required}"
export WORKFLOW_POSTGRES_URL="${WORKFLOW_POSTGRES_URL:-$DATABASE_URL}"

echo "[entrypoint] applying business migrations"
node /app/packages/core/src/migrate.ts

echo "[entrypoint] preparing the workflow world schema"
/app/apps/agent/node_modules/.bin/bootstrap

if [ "${TELEGRAM_AUTO_WEBHOOK:-1}" = "1" ]; then
  node /app/apps/agent/scripts/register-webhook.ts || true
fi

echo "[entrypoint] starting eve on port ${PORT:-3000}"
exec /app/apps/agent/node_modules/.bin/eve start --host 0.0.0.0 --port "${PORT:-3000}"
