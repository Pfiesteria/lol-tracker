// Response shapes of the LoL Tracker API. The API declares them as its
// return types and the web app reads responses with them, so a change to a
// shape is a compile error on both sides. Dates are ISO 8601 strings.

// ---------------------------------------------------------------- accounts

export type Account = {
  id: string;
  puuid: string;
  gameName: string;
  tagLine: string;
  // Regional routing value: americas, europe, asia or sea.
  region: string;
  // Platform the account plays on (e.g. NA1); null until it has synced matches.
  platform: string | null;
  // The profile icon from the player's newest stored game (a DataDragon
  // profileicon ID); null until they have one.
  profileIconId: number | null;
  // When the newest matches were last fetched from Riot; null until the first sync.
  lastSyncedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

// POST /accounts: the saved account plus the sync queued for it. The job ID
// is null when the account synced moments ago or the queue was unavailable.
export type CreatedAccount = Account & { syncJobId: string | null };

// GET /accounts/:id: the account plus the sync queued or running for it, if any.
export type AccountDetails = Account & { activeSyncJobId: string | null };

// -------------------------------------------------------------------- jobs

// The answer to a request that queued a background job.
export type JobAccepted = { jobId: string };

export type JobState = "queued" | "running" | "completed" | "failed";

export type JobStatus = {
  jobId: string;
  kind: string;
  state: JobState;
  // The job's return value once completed, e.g. a SyncResult.
  result: unknown;
  // Why the last attempt failed; also set while a failed attempt waits to be retried.
  error: string | null;
};

// What a sync or Load more job returns.
export type SyncResult = {
  puuid: string;
  matchCountFetched: number;
  createdMatches: number;
  updatedMatches: number;
  // Already stored, so not downloaded again.
  skippedMatches: number;
  failedMatches: number;
};

// ------------------------------------------------------------------- stats

export type AccountStats = {
  accountId: string;
  totalGames: number;
  wins: number;
  losses: number;
  winRatePercent: number;
  averages: {
    kills: number;
    deaths: number;
    assists: number;
    kda: number;
  };
};

// A player's wins and losses over every stored game.
export type PlayerRecord = {
  totalGames: number;
  wins: number;
  losses: number;
  winRatePercent: number;
};

export type ChampionStats = {
  championId: number;
  games: number;
  wins: number;
  losses: number;
  winRatePercent: number;
};

export type ChampionsResponse = {
  accountId: string;
  // Most played first.
  champions: ChampionStats[];
};

// ----------------------------------------------------------------- matches

// One player's numbers in one game. Detail fields are null when Riot didn't
// report them.
export type PlayerGameStats = {
  championId: number;
  championName: string | null;
  // TOP, JUNGLE, MIDDLE, BOTTOM or UTILITY; null in modes without positions.
  position: string | null;
  win: boolean;
  // The game ended in an early surrender.
  remake: boolean;
  kills: number;
  deaths: number;
  assists: number;
  champLevel: number | null;
  cs: number | null;
  goldEarned: number | null;
  damageToChampions: number | null;
  damageTaken: number | null;
  visionScore: number | null;
  // item0..item6; 0 is an empty slot.
  items: number[];
  summonerSpells: number[];
  keystone: number | null;
  primaryStyle: number | null;
  secondaryStyle: number | null;
};

// A game in an account's match list, with the account's own numbers.
export type MatchSummary = PlayerGameStats & {
  matchId: string;
  queueId: number;
  // Riot's game mode, e.g. CLASSIC, ARAM or CHERRY (Arena).
  gameMode: string | null;
  gameStartAt: string;
  durationSec: number | null;
  patch: string | null;
  // Arena only: the player's group's final placement.
  placement: number | null;
};

// GET /accounts/:id/matches
export type MatchesPage = {
  accountId: string;
  // How many matches the database holds for the account.
  total: number;
  // Newest first.
  matches: MatchSummary[];
};

export type MatchPlayer = PlayerGameStats & {
  participantId: number;
  // "BOT" for bots.
  puuid: string;
  riotIdGameName: string | null;
  riotIdTagline: string | null;
  teamId: number;
  // Arena only: the player's group, a pair or a trio depending on the mode.
  subteamId: number | null;
  // Arena only: the group's final placement.
  placement: number | null;
  // Set when the player is a tracked account.
  accountId: string | null;
};

// A side of the match: a team (100 or 200), or in Arena a group of players.
export type MatchTeam = {
  // teamId, or in Arena the group's subteamId.
  id: number;
  win: boolean;
  // Arena only: the group's final placement.
  placement: number | null;
  players: MatchPlayer[];
};

// GET /matches/:matchId
export type MatchDetail = {
  matchId: string;
  queueId: number | null;
  gameMode: string | null;
  mapId: number | null;
  platformId: string | null;
  gameStartAt: string | null;
  durationSec: number | null;
  patch: string | null;
  // Teams in id order; Arena groups by placement.
  teams: MatchTeam[];
};

// ---------------------------------------------------------------- overview

// One of the players on the home page.
export type PlayerOverview = PlayerRecord & {
  account: Account;
  // Their newest stored game; null until their first sync stores one.
  lastGame: MatchSummary | null;
};

// A game in the home page's latest games, with whose game it was.
export type LatestGame = MatchSummary & { accountId: string };

// GET /accounts/overview?ids=: the players a browser remembers.
export type PlayersOverview = {
  // In the order asked. IDs of accounts that don't exist are left out.
  players: PlayerOverview[];
  // Newest first, across all the players.
  latestGames: LatestGame[];
};
