#!/usr/bin/env bash
# Starts a disposable BeresCMS instance for the Playwright suite.
# Only touches files under storage/e2e/<port>/; never a shared or persistent database.
set -euo pipefail
cd "$(dirname "$0")/../../.."

PORT="${E2E_PORT:-8099}"
RUN_DIR="storage/e2e/${PORT}"
DB_FILE="${PWD}/${RUN_DIR}/e2e.sqlite"

mkdir -p "${RUN_DIR}"
rm -f "${DB_FILE}"          # disposable per-run SQLite file only
touch "${DB_FILE}"

export APP_ENV=e2e
export APP_DEBUG=true
export APP_URL="http://127.0.0.1:${PORT}"
export APP_KEY="base64:$(head -c32 /dev/urandom | base64)"
export DB_CONNECTION=sqlite
export DB_DATABASE="${DB_FILE}"
export MAIL_MAILER=log
export CACHE_DRIVER=array

php artisan winter:up --no-interaction >/dev/null

ADMIN_PASSWORD="e2e-$(head -c18 /dev/urandom | base64 | tr -dc 'A-Za-z0-9')"
php artisan winter:passwd admin "${ADMIN_PASSWORD}" >/dev/null
printf '%s' "${ADMIN_PASSWORD}" > "${RUN_DIR}/admin.pass"

exec php artisan serve --host=127.0.0.1 --port="${PORT}"
