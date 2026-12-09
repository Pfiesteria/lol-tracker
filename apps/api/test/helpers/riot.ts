// A fake Riot API (nock) for the americas route.
import nock from 'nock';
import type { Game } from '../fixtures/games';

const RIOT = 'https://americas.api.riotgames.com';

// Only requests to the app under test may leave the process; anything else,
// such as a Riot call no test set up, fails.
export function blockOutsideRequests() {
  if (!nock.isActive()) nock.activate();
  nock.disableNetConnect();
  nock.enableNetConnect(
    (host) => host.startsWith('127.0.0.1') || host.startsWith('localhost'),
  );
}

export function allowOutsideRequests() {
  nock.cleanAll();
  nock.enableNetConnect();
  nock.restore();
}

type RequestInfo = {
  method?: string;
  host?: string;
  hostname?: string;
  path?: string;
};

// Riot calls that matched nothing set up. (nock reports every unmatched
// request, the tests' own calls to the app included.)
export function unexpectedRiotCalls(): string[] {
  const calls: string[] = [];
  nock.emitter.on('no match', (req: RequestInfo, options?: RequestInfo) => {
    const { method, host, hostname, path } = options ?? req;
    if ((hostname ?? host ?? '').includes('riotgames.com')) {
      calls.push(`${method} ${path}`);
    }
  });
  return calls;
}

export const fakeRiot = {
  // Account lookup by Riot ID, as typed (Riot is sent the tag in lower case).
  account(
    typed: { gameName: string; tagLine: string },
    account: { puuid: string; gameName: string; tagLine: string } | null,
  ) {
    const scope = nock(RIOT).get(
      `/riot/account/v1/accounts/by-riot-id/${encodeURIComponent(typed.gameName)}/${encodeURIComponent(typed.tagLine.toLowerCase())}`,
    );
    return account
      ? scope.reply(200, account)
      : scope.reply(404, { status: { status_code: 404 } });
  },

  // A page of the player's match IDs. The returned array collects the query
  // of each request.
  matchIds(puuid: string, matchIds: string[]) {
    const queries: Record<string, string>[] = [];
    nock(RIOT)
      .get(`/lol/match/v5/matches/by-puuid/${puuid}/ids`)
      .query((query) => {
        queries.push(query as Record<string, string>);
        return true;
      })
      .reply(200, matchIds);
    return queries;
  },

  matches(games: Game[]) {
    return games.map((game) =>
      nock(RIOT)
        .get(`/lol/match/v5/matches/${game.metadata.matchId}`)
        .reply(200, game),
    );
  },
};

export const allRiotCallsMade = () => nock.isDone();
export const pendingRiotCalls = () => nock.pendingMocks();
