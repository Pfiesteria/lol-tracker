export type CreateAccountBody = {
  gameName: string;
  tagLine: string;
  region: string;
};

export type RiotAccount = {
  id: string;
  puuid: string;
  gameName: string;
  tagLine: string;
  region: string;
  createdAt: string;
  updatedAt: string;
};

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

export type ChampionAgg = {
  championId: number;
  games: number;
  wins: number;
  losses: number;
  winRatePercent: number;
};

export type ChampionsResponse = {
  accountId: string;
  champions: ChampionAgg[];
};

export type MatchSummary = {
  matchId: string;
  championId: number;
  win: boolean;
  kills: number;
  deaths: number;
  assists: number;
  lane: string | null;
  role: string | null;
  queueId: number | null;
  gameStartAt: string | null;
  durationSec: number | null;
  patch: string | null;
};

export type MatchesResponse = {
  accountId: string;
  total: number;
  matches: MatchSummary[];
};

export type LoadMoreResponse = {
  accountId: string;
  // How many matches the database holds for the account after loading.
  total: number;
  matches: MatchSummary[];
  hasMore: boolean;
};

export type SyncResult = {
  puuid: string;
  matchCountFetched: number;
  createdMatches: number;
  updatedMatches: number;
  skippedMatches: number;
  failedMatches: number;
  participantsProcessed: number;
};

export type MatchDetails = {
  matchId: string;
  champLevel: number;
  cs: number;
  goldEarned: number;
  damageDealtToChampions: number;
  damageTaken: number;
  items: number[];
};

async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  // The `/api` prefix is rewritten to the backend by Next.js (see next.config.ts).
  const res = await fetch(`/api${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
  });

  if (!res.ok) {
    throw new Error(await readErrorMessage(res));
  }

  return res.json();
}

// Nest error bodies look like {"statusCode":404,"message":"...","error":"..."};
// validation errors carry an array of messages. Shows just the message.
async function readErrorMessage(res: Response): Promise<string> {
  const fallback = `Request failed (${res.status})`;
  const text = await res.text();

  try {
    const body = JSON.parse(text) as { message?: unknown };
    if (Array.isArray(body.message)) return body.message.join(", ");
    if (typeof body.message === "string" && body.message) return body.message;
  } catch {
    // Not JSON, e.g. an HTML error page from the proxy: don't show it raw.
  }

  return fallback;
}

export const api = {
  createAccount(body: CreateAccountBody) {
    return apiFetch<RiotAccount>("/accounts", {
      method: "POST",
      body: JSON.stringify(body),
    });
  },

  getAccount(accountId: string) {
    return apiFetch<RiotAccount>(`/accounts/${accountId}`);
  },

  syncAccount(accountId: string) {
    return apiFetch<SyncResult>(`/accounts/${accountId}/sync`, {
      method: "POST",
    });
  },

  getStats(accountId: string) {
    return apiFetch<AccountStats>(`/accounts/${accountId}/stats`);
  },

  getChampions(accountId: string) {
    return apiFetch<ChampionsResponse>(`/accounts/${accountId}/champions`);
  },

  getMatches(accountId: string, limit = 10, offset = 0) {
    const params = new URLSearchParams({
      limit: String(limit),
      offset: String(offset),
    });
    return apiFetch<MatchesResponse>(
      `/accounts/${accountId}/matches?${params.toString()}`,
    );
  },

  // Detailed per-game stats for the tracked player in a single match.
  getMatchDetails(accountId: string, matchId: string) {
    return apiFetch<MatchDetails>(
      `/accounts/${accountId}/matches/${matchId}/details`,
    );
  },

  // Loads the next page of matches older than `before` (the gameStartAt of the
  // oldest match already shown), pulling any missing ones from Riot first.
  loadMoreMatches(accountId: string, limit = 10, before?: string) {
    const params = new URLSearchParams({ limit: String(limit) });
    if (before) params.set("before", before);
    return apiFetch<LoadMoreResponse>(
      `/accounts/${accountId}/matches/load-more?${params.toString()}`,
      { method: "POST" },
    );
  },
};