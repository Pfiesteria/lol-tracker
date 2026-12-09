# LoL Tracker

A personal League of Legends match tracker. Look up a Riot account, sync recent
matches from the Riot API, and browse per-account stats, champion win rates, and
detailed per-game breakdowns.

## Architecture

A pnpm monorepo:

| Path                 | What it is                                                |
| -------------------- | --------------------------------------------------------- |
| `apps/api`           | NestJS REST API — Riot API integration, match sync, stats |
| `apps/web`           | Next.js (App Router) frontend                             |
| `packages/db`        | Shared Prisma client + schema/migrations (Postgres)       |
| `packages/contracts` | API response types, shared by the API and the web app     |
| `infra`              | `docker-compose.yml`: Postgres, Redis, and the whole app  |

The web app proxies `/api/*` to the API via a Next.js rewrite (`apps/web/next.config.ts`),
so the browser only ever talks to the Next.js origin.

### Web pages

- `/players/<region>/<Name>-<TAG>` is a player's page, e.g.
  `/players/americas/Some%20Name-NA1`. Opening the page of a Riot ID nobody has
  searched yet starts tracking it. Old `/dashboard/<accountId>` links redirect here.
- `/matches/<matchId>` shows every player of a game. `?player=<Name>-<TAG>`
  highlights one of them.
- Champion, item, spell and rune data comes from Riot's DataDragon. The Next.js
  server fetches it and caches it for a day, so browsers don't each download it.

### Match syncing

Fetching matches from Riot runs as background jobs (BullMQ on Redis, queue
`account-sync`), inside the API process:

- `POST /accounts` looks the Riot ID up right away, saves the account and queues a
  sync, returning its `syncJobId`. `POST /accounts/:id/sync` and
  `POST /accounts/:id/matches/load-more` return `202 { jobId }`.
- Clients poll `GET /accounts/:id/jobs/:jobId` until the job is `completed` or
  `failed`, then read matches as usual.
- One sync per account is queued at a time (asking again returns the same job), and
  an account can't be synced again within 2 minutes of the last sync (`429` with
  `Retry-After`).
- Every 30 minutes, accounts not synced within `AUTO_REFRESH_HOURS` are re-synced at
  low priority. Every 15 minutes, matches that failed to download are retried (up to
  5 attempts each).
- Riot calls go through a rate limiter that reads the key's limits from Riot's
  responses and waits rather than exceeding them. It also retries 429s, 5xx errors
  and timeouts.
  - Sync jobs use at most 80% of each limit, so account lookups always have room.
  - The limiter counts calls in this process and corrects its count from the usage
    Riot reports on each response. Calls made before a restart, or by another
    process using the key, are taken into account after the next response.
  - `RIOT_RATE_LIMIT_CAP` sets a lower ceiling, e.g. to leave room for something
    else using the same key.

### Stored match data

- Every player of every match is stored (`MatchParticipant`), tracked or not.
  Players are linked to tracked accounts by puuid, so a newly tracked account is
  credited with every stored match it played.
- Riot's payload is kept on each match (`Match.raw`). Every other column is derived
  from it by `apps/api/src/match-sync/match-parser.ts`.
- To derive new columns, change the parser and bump its `PARSER_VERSION`. When the
  API starts, a `reparse` job rebuilds every stored match from its payload, without
  calling Riot.
- `GET /matches/:matchId` returns a stored match with every player, grouped into
  teams (in Arena, into groups ordered by placement).

## Prerequisites

- Node.js 22.22 or later in the 22 line (`.nvmrc`; `nvm use` picks it up)
- pnpm 11 (`corepack enable` will pick up the pinned version)
- Docker (for Postgres and Redis, the e2e tests and the Docker images)
- A Riot API key — https://developer.riotgames.com/

## Setup

```bash
# 1. Install dependencies
pnpm install

# 2. Configure: one .env at the repo root, read by the API, the Prisma CLI
#    and docker compose. Set the passwords and RIOT_API_KEY.
cp .env.example .env

# 3. Start Postgres and Redis (listening on 127.0.0.1 only)
pnpm infra:up

# 4. Apply database migrations and generate the Prisma client
pnpm db:migrate

# 5. Run the apps (in separate terminals)
pnpm dev:api   # http://localhost:3001  (Swagger docs at /docs in dev)
pnpm dev:web   # http://localhost:3000
```

## Environment variables

All in the root `.env` (see `.env.example`). Variables already set in the
environment take precedence, which is how Docker passes them.

| Variable               | Used by | Description                                                             |
| ---------------------- | ------- | ----------------------------------------------------------------------- |
| `POSTGRES_*`           | compose | Postgres user, password and database                                    |
| `DATABASE_URL`         | api, db | Postgres connection string (same password as above)                     |
| `REDIS_PASSWORD`       | compose | Redis password                                                          |
| `REDIS_URL`            | api     | Redis connection string, for the sync job queue                         |
| `RIOT_API_KEY`         | api     | Riot Games API key                                                      |
| `RIOT_REGION_ROUTING`  | api     | Default regional routing for match-v5 (`americas`, …)                   |
| `RIOT_RATE_LIMIT_CAP`  | api     | Optional ceiling on Riot calls per region, e.g. `50:120`                |
| `AUTO_REFRESH_HOURS`   | api     | Re-sync accounts older than this (default `6`, `0` = off)               |
| `PORT`                 | api     | API port (default `3001`)                                               |
| `CORS_ORIGIN`          | api     | Allowed browser origin(s), comma-separated                              |
| `NODE_ENV`             | api     | `development` \| `production` \| `test`                                 |
| `LOG_LEVEL`            | api     | `info` by default; `debug`, `warn`, … or `silent`                       |
| `TRUST_PROXY`          | api     | Proxy hops to trust for visitors' IPs (see below)                       |
| `WEB_HOST`, `WEB_PORT` | compose | Where `pnpm stack:up` publishes the web app                             |
| `API_URL`              | web     | API base URL for the `/api/*` rewrite (default `http://localhost:3001`) |

The API validates its variables at startup (`apps/api/src/app.module.ts`)
and will refuse to boot if `DATABASE_URL`, `REDIS_URL` or `RIOT_API_KEY` is missing.
The web app reads only `API_URL`, from its own environment, so no secrets reach it.

## Running the whole app with Docker

```bash
pnpm stack:up     # build the images, migrate, start everything
pnpm stack:down   # stop the app; Postgres and Redis keep running (pnpm infra:down)
```

- The app is served at `http://127.0.0.1:8080`. Set `WEB_HOST=0.0.0.0` (or put
  a reverse proxy in front) to serve it to other machines, and `WEB_PORT` to
  change the port.
- A `migrate` service applies pending migrations before the API starts. The
  API isn't published to the host: browsers reach it through the web app's
  `/api` proxy.
- It uses the same Postgres and Redis as development (the `infra` compose
  project), so it shows the same data. Stop `pnpm dev:api` first: two APIs on
  one Redis each run a sync worker with its own Riot rate limiter.
- `GET /health` says the API process is up; `GET /health/ready` also checks
  Postgres and Redis (503 naming what is down). Docker's health checks use them.
- Logs are JSON lines in production and readable lines in development.
- **Behind a reverse proxy** that sets `X-Forwarded-For`, set `TRUST_PROXY` to
  the number of proxies in front of the web app (usually `1`), so the API's
  per-IP rate limits see each visitor. Leave it unset otherwise: without such
  a proxy, visitors could set the header themselves.

## Tests

```bash
pnpm test         # unit tests: API (Jest) and web (Vitest)
pnpm test:e2e     # the API over HTTP against a real Postgres and Redis
pnpm smoke        # the Docker-built app in Chromium (Playwright)
```

- **e2e** (`apps/api/test`): Testcontainers starts a throwaway Postgres and
  Redis in Docker and applies the migrations, failing if `schema.prisma` has
  changes no migration makes. Riot is faked with `nock`.
- **smoke** (`scripts/smoke.sh`, `apps/web/e2e`): builds both images, runs them
  as a separate compose project (`lol-tracker-smoke`, its own data and ports)
  with a seeded player, checks the pages, then removes everything. Locally
  Playwright runs inside Microsoft's Playwright image, so nothing is installed.

## Common scripts (run from the repo root)

```bash
pnpm build        # build all apps
pnpm typecheck    # type-check all workspaces
pnpm lint         # lint all workspaces (pnpm lint:fix to auto-fix)
pnpm infra:up     # start Postgres and Redis (pnpm infra:down to stop)
pnpm db:migrate   # create/apply a Prisma migration
pnpm db:studio    # open Prisma Studio
```

CI (`.github/workflows/ci.yml`) runs three jobs on every push to `master` and
on pull requests: `check` (`db:generate`, `typecheck`, `lint`, `test`, `build`),
`e2e` and `smoke`.

## Roadmap

- Run the sync worker as its own process (`apps/worker`), with a Redis-backed
  rate limiter shared between processes.
