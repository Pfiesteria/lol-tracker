#!/usr/bin/env bash
# Smoke test of the Docker-built app: builds both images, runs them as a
# separate compose project with a seeded database, and checks the pages in
# Chromium with Playwright (apps/web/e2e). Leaves nothing running.
#
# Playwright runs on the machine when CI is set (CI installs its browser);
# otherwise inside Microsoft's Playwright image, so nothing is installed.
set -euo pipefail
cd "$(dirname "$0")/.."

PROJECT=lol-tracker-smoke
ENV_FILE=scripts/smoke.env
# Keep in step with @playwright/test in apps/web/package.json.
PLAYWRIGHT_IMAGE=mcr.microsoft.com/playwright:v1.65.2-noble
compose() {
  docker compose -p "$PROJECT" --env-file "$ENV_FILE" \
    -f infra/docker-compose.yml --profile app "$@"
}
set -a; source "$ENV_FILE"; set +a

cleanup() { compose down --volumes --remove-orphans >/dev/null 2>&1 || true; }
trap cleanup EXIT
cleanup

echo "==> Building the images"
compose build

echo "==> Starting Postgres and Redis, migrating, seeding"
compose up -d --wait postgres redis
compose run --rm migrate
SEED_DATABASE_URL="postgresql://$POSTGRES_USER:$POSTGRES_PASSWORD@127.0.0.1:$POSTGRES_PORT/$POSTGRES_DB" \
  pnpm --filter @app/api seed:smoke

echo "==> Starting the API and the web app"
compose up -d --wait api web

# The API's startup job builds the seeded games; wait for it.
for _ in $(seq 1 30); do
  pending=$(compose exec -T postgres psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" \
    -tAc 'SELECT count(*) FROM "Match" WHERE "parseVersion" = 0')
  [ "$pending" = "0" ] && break
  sleep 1
done
[ "$pending" = "0" ] || { echo "The seeded games were not rebuilt"; compose logs api; exit 1; }

echo "==> Running Playwright"
if [ -n "${CI:-}" ]; then
  SMOKE_URL="http://127.0.0.1:$WEB_PORT" pnpm --filter web exec playwright test
else
  docker run --rm --network "${PROJECT}_default" \
    --user "$(id -u):$(id -g)" -e HOME=/tmp -e SMOKE_URL=http://web:3000 \
    -v "$PWD":/repo -w /repo/apps/web \
    "$PLAYWRIGHT_IMAGE" ./node_modules/.bin/playwright test
fi
