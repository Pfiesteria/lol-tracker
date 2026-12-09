# LoL Tracker web app

The Next.js (App Router) frontend. Run it from the repo root with
`pnpm dev:web`; it expects the API at `API_URL` (default `http://localhost:3001`)
and proxies `/api/*` to it.

## Layout

| Path                                          | What it is                                                      |
| --------------------------------------------- | --------------------------------------------------------------- |
| `src/app/page.tsx`                            | Home page: Riot ID search                                       |
| `src/app/(tracker)/layout.tsx`                | Loads DataDragon data on the server for the pages below         |
| `src/app/(tracker)/players/[region]/[riotId]` | A player's page, `/players/<region>/<Name>-<TAG>`               |
| `src/app/(tracker)/matches/[matchId]`         | A match's scoreboard, rendered on the server                    |
| `src/app/dashboard/[accountId]`               | Redirects old account-ID links to the player's page             |
| `src/components/`                             | UI components (`player/`, `match/`, shared icons)               |
| `src/lib/api.ts`                              | The browser's API client; response types from `@repo/contracts` |
| `src/lib/queries.ts`                          | TanStack Query hooks: data, sync, Load more                     |
| `src/lib/static-data.ts`                      | DataDragon loader (server only)                                 |
| `src/lib/riot-id.ts`                          | Riot ID ↔ URL conversion, regions                               |

## Scripts

```bash
pnpm dev        # next dev
pnpm build      # next build
pnpm typecheck  # route types + tsc
pnpm lint       # eslint
pnpm test       # vitest: unit tests for src/lib
```
