# LoL Tracker API

The NestJS API. It looks Riot accounts up, syncs their matches in BullMQ jobs
within Riot's rate limits, and serves stats and scoreboards from Postgres.
Run it from the repo root with `pnpm dev:api`; it reads the root `.env`.

## Layout

| Path              | What it is                                                        |
| ----------------- | ----------------------------------------------------------------- |
| `src/accounts/`   | Tracking accounts, lookup by Riot ID, sync and Load more requests |
| `src/sync-jobs/`  | The BullMQ queue, its worker and the recurring jobs               |
| `src/match-sync/` | Downloading matches and storing every player (`match-parser.ts`)  |
| `src/riot/`       | The Riot API client, its rate limiter and payload schemas         |
| `src/stats/`      | Win rates, averages and champion stats, computed in SQL           |
| `src/matches/`    | Match lists and full scoreboards                                  |
| `src/health/`     | `/health` (process up) and `/health/ready` (Postgres and Redis)   |
| `test/`           | e2e tests (Testcontainers, nock) and the smoke-test seed          |
| `Dockerfile`      | The production image, also used to run migrations                 |

Response types live in `packages/contracts`; the Prisma schema and migrations
in `packages/db`.

## Scripts

```bash
pnpm start:dev   # watch mode
pnpm build       # nest build
pnpm typecheck
pnpm lint
pnpm test        # unit tests (Jest)
pnpm test:e2e    # e2e tests; needs Docker
```
