"use client";

// Data hooks over the API, built on TanStack Query.
import { useEffect, useRef, useState } from "react";
import {
  keepPreviousData,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import type {
  AccountDetails,
  CreatedAccount,
  JobStatus,
  SyncResult,
} from "@repo/contracts";
import { api, isNotFound } from "./api";
import { nextCursor, PAGE_SIZE } from "./match-history";
import type { RiotId } from "./riot-id";

export const queryKeys = {
  // Riot IDs compare without regard to case.
  accountByRiotId: ({ gameName, tagLine }: RiotId) =>
    ["account", gameName.toLowerCase(), tagLine.toLowerCase()] as const,
  accounts: () => ["account"] as const,
  stats: (accountId: string) => ["stats", accountId] as const,
  champions: (accountId: string) => ["champions", accountId] as const,
  matches: (accountId: string) => ["matches", accountId] as const,
  match: (matchId: string) => ["match", matchId] as const,
  overviews: () => ["overview"] as const,
  overview: (accountIds: string[]) => ["overview", ...accountIds] as const,
  job: (accountId: string, jobId: string | null) =>
    ["job", accountId, jobId] as const,
};

// The tracked account with this Riot ID; a 404 ApiError when nobody has
// tracked it yet.
export function useAccountByRiotId(riotId: RiotId) {
  return useQuery({
    queryKey: queryKeys.accountByRiotId(riotId),
    queryFn: ({ signal }) =>
      api.findAccount(riotId.gameName, riotId.tagLine, signal),
  });
}

// Stores a newly tracked account where useAccountByRiotId looks for it, so
// its page opens without another lookup.
export function rememberAccount(
  queryClient: QueryClient,
  created: CreatedAccount,
) {
  const { syncJobId, ...account } = created;
  queryClient.setQueryData<AccountDetails>(queryKeys.accountByRiotId(account), {
    ...account,
    activeSyncJobId: syncJobId,
  });
}

// Starts tracking a Riot ID (a Riot lookup plus a first sync).
export function useTrackAccount() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: api.createAccount,
    onSuccess: (created) => rememberAccount(queryClient, created),
  });
}

export function useStats(accountId: string) {
  return useQuery({
    queryKey: queryKeys.stats(accountId),
    queryFn: ({ signal }) => api.getStats(accountId, signal),
  });
}

export function useChampions(accountId: string) {
  return useQuery({
    queryKey: queryKeys.champions(accountId),
    queryFn: ({ signal }) => api.getChampions(accountId, signal),
  });
}

// The account's stored games, a page at a time, newest first. Each page is
// a database read before the oldest game loaded so far. When the history is
// refreshed (after a sync), every loaded page is read again and the cursors
// recomputed from the fresh pages, so no game is skipped.
export function useMatchHistory(accountId: string) {
  return useInfiniteQuery({
    queryKey: queryKeys.matches(accountId),
    queryFn: ({ pageParam, signal }) =>
      api.getMatches(
        accountId,
        { limit: PAGE_SIZE, before: pageParam ?? undefined },
        signal,
      ),
    initialPageParam: null as string | null,
    getNextPageParam: (_lastPage, allPages) => nextCursor(allPages) ?? null,
  });
}

// Load more: asks Riot for the page of games before `before` in a background
// job, waits for it, then reads that page. The result says how many games
// Riot returned, which tells whether there may be more.
export function useLoadOlderMatches(
  accountId: string,
  fetchNextPage: () => Promise<unknown>,
) {
  const queryClient = useQueryClient();
  const abort = useAbortOnUnmount();

  return useMutation({
    mutationFn: async (before: string | undefined) => {
      const { jobId } = await api.loadMoreMatches(accountId, PAGE_SIZE, before);
      return api.waitForJob<SyncResult | null>(accountId, jobId, {
        signal: abort(),
      });
    },
    onSuccess: async () => {
      await fetchNextPage();
      // Older games change the win rate and champion table too.
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.stats(accountId) }),
        queryClient.invalidateQueries({
          queryKey: queryKeys.champions(accountId),
        }),
        queryClient.invalidateQueries({ queryKey: queryKeys.overviews() }),
      ]);
    },
  });
}

// The home page's players: each one's record and newest game, and their
// latest games together. Removing a player keeps the old answer in view
// until the new one arrives.
export function usePlayersOverview(accountIds: string[]) {
  return useQuery({
    queryKey: queryKeys.overview(accountIds),
    queryFn: ({ signal }) => api.getOverview(accountIds, signal),
    enabled: accountIds.length > 0,
    placeholderData: keepPreviousData,
  });
}

export function useMatch(matchId: string) {
  return useQuery({
    queryKey: queryKeys.match(matchId),
    queryFn: ({ signal }) => api.getMatch(matchId, signal),
    // A finished match never changes.
    staleTime: Infinity,
  });
}

const isFinished = (job: JobStatus | undefined) =>
  job?.state === "completed" || job?.state === "failed";

// Stands in for a job that is no longer kept (finished over an hour ago).
const expiredJob = (jobId: string): JobStatus => ({
  jobId,
  kind: "sync",
  state: "completed",
  result: null,
  error: null,
});

// Syncing the account's newest games: starting a sync, and following the
// one this page started or one already running (account.activeSyncJobId).
// When it finishes, everything shown for the account is read again. The
// last job followed stays in view, so a failure keeps its message.
export function useAccountSync(account: AccountDetails) {
  const queryClient = useQueryClient();
  const [jobId, setJobId] = useState<string | null>(account.activeSyncJobId);

  // Picks up a sync that starts elsewhere (e.g. auto-refresh), adjusting
  // state during render rather than in an effect.
  const [seenActive, setSeenActive] = useState(account.activeSyncJobId);
  if (account.activeSyncJobId !== seenActive) {
    setSeenActive(account.activeSyncJobId);
    if (account.activeSyncJobId) setJobId(account.activeSyncJobId);
  }

  const start = useMutation({
    mutationFn: () => api.syncAccount(account.id),
    onSuccess: ({ jobId: id }) => setJobId(id),
  });

  // Refreshes once per finished job.
  const refreshed = useRef(new Set<string>());
  const job = useQuery({
    queryKey: queryKeys.job(account.id, jobId),
    queryFn: async ({ signal }) => {
      let status: JobStatus;
      try {
        status = await api.getJob(account.id, jobId!, signal);
      } catch (err) {
        if (!isNotFound(err)) throw err;
        status = expiredJob(jobId!);
      }
      if (isFinished(status) && !refreshed.current.has(status.jobId)) {
        refreshed.current.add(status.jobId);
        void refreshAccount(queryClient, account.id);
      }
      return status;
    },
    enabled: jobId !== null,
    staleTime: 0,
    refetchInterval: (query) => (isFinished(query.state.data) ? false : 1000),
  });

  const running = jobId !== null && !isFinished(job.data);
  return {
    sync: () => start.mutate(),
    syncing: start.isPending || running,
    // Why the sync couldn't start (e.g. the cooldown) or failed.
    error:
      start.error?.message ??
      (job.data?.state === "failed" ? (job.data.error ?? "Sync failed") : null),
  };
}

function refreshAccount(queryClient: QueryClient, accountId: string) {
  return Promise.all(
    [
      queryKeys.accounts(),
      queryKeys.stats(accountId),
      queryKeys.champions(accountId),
      queryKeys.matches(accountId),
      queryKeys.overviews(),
    ].map((queryKey) => queryClient.invalidateQueries({ queryKey })),
  );
}

// Returns a function that gives a fresh AbortSignal, aborted when the
// component unmounts, so waits it was given stop polling.
function useAbortOnUnmount(): () => AbortSignal {
  const controllers = useRef(new Set<AbortController>());
  useEffect(() => {
    const current = controllers.current;
    return () => {
      for (const c of current) c.abort();
      current.clear();
    };
  }, []);
  return () => {
    const controller = new AbortController();
    controllers.current.add(controller);
    return controller.signal;
  };
}
