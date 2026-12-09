# LoL Tracker

A personal League of Legends match tracker. Look up a Riot account, sync recent
matches from the Riot API, and browse per-account stats, champion win rates, and
detailed per-game breakdowns.

## Architecture

A pnpm monorepo:

| Path                 | What it is                                                |
| -------------------- | --------------------------------------------------------- |
| `apps/api/api`       | NestJS REST API — Riot API integration, match sync, stats |
| `apps/web`           | Next.js (App Router) frontend                             |
| `packages/db`        | Shared Prisma client + schema/migrations (Postgres)       |
| `packages/contracts` | API response types, shared by the API and the web app     |
| `infra`              | `docker-compose.yml` for local Postgres + Redis           |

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
  from it by `apps/api/api/src/match-sync/match-parser.ts`.
- To derive new columns, change the parser and bump its `PARSER_VERSION`. When the
  API starts, a `reparse` job rebuilds every stored match from its payload, without
  calling Riot.
- `GET /matches/:matchId` returns a stored match with every player, grouped into
  teams (in Arena, into groups ordered by placement).

## Prerequisites

- Node.js 20+
- pnpm 11 (`corepack enable` will pick up the pinned version)
- Docker (for local Postgres/Redis)
- A Riot API key — https://developer.riotgames.com/

## Setup

```bash
# 1. Install dependencies
pnpm install

# 2. Configure environment (copy the examples and fill in real values)
cp infra/.env.example         infra/.env          # set POSTGRES_PASSWORD
cp apps/api/api/.env.example  apps/api/api/.env    # set RIOT_API_KEY, DATABASE_URL
cp packages/db/.env.example   packages/db/.env     # set DATABASE_URL
cp apps/web/.env.example      apps/web/.env.local  # optional; defaults to localhost

# 3. Start Postgres + Redis
docker compose -f infra/docker-compose.yml up -d

# 4. Apply database migrations and generate the Prisma client
pnpm db:migrate

# 5. Run the apps (in separate terminals)
pnpm dev:api   # http://localhost:3001  (Swagger docs at /docs in dev)
pnpm dev:web   # http://localhost:3000
```

## Environment variables

| Variable              | Used by      | Description                                            |
| --------------------- | ------------ | ----------------------------------------------------- |
| `DATABASE_URL`        | api, db      | Postgres connection string                            |
| `REDIS_URL`           | api          | Redis connection string, for the sync job queue       |
| `RIOT_API_KEY`        | api          | Riot Games API key                                    |
| `RIOT_REGION_ROUTING` | api          | Default regional routing for match-v5 (`americas`, …) |
| `RIOT_RATE_LIMIT_CAP` | api          | Optional ceiling on Riot calls per region, e.g. `50:120` |
| `AUTO_REFRESH_HOURS`  | api          | Re-sync accounts older than this (default `6`, `0` = off) |
| `PORT`                | api          | API port (default `3001`)                             |
| `CORS_ORIGIN`         | api          | Allowed browser origin(s), comma-separated            |
| `NODE_ENV`            | api          | `development` \| `production` \| `test`               |
| `API_URL`             | web          | Backend base URL the `/api/*` rewrite targets         |
| `POSTGRES_*`          | infra        | Postgres credentials for docker-compose               |

The API validates required variables at startup (`apps/api/api/src/app.module.ts`)
and will refuse to boot if `DATABASE_URL`, `REDIS_URL` or `RIOT_API_KEY` is missing.

## Common scripts (run from the repo root)

```bash
pnpm build        # build all apps
pnpm typecheck    # type-check all workspaces
pnpm lint         # lint all workspaces (pnpm lint:fix to auto-fix)
pnpm test         # API (Jest) and web (Vitest) unit tests
pnpm db:migrate   # create/apply a Prisma migration
pnpm db:studio    # open Prisma Studio
```

CI (`.github/workflows/ci.yml`) runs `db:generate`, `typecheck`, `lint`, `test` and
`build` on every push to `master` and on pull requests.

## Roadmap

- Run the sync worker as its own process (`apps/worker`), with a Redis-backed
  rate limiter shared between processes.
