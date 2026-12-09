"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  api,
  isAbortError,
  AccountDetails,
  AccountStats,
  ChampionsResponse,
  MatchesResponse,
  MatchDetails,
  SyncResult,
} from "@/lib/api";
import {
  ChampionMetadata,
  getChampionMetadataMap,
  getDDragonVersions,
  getItemIconUrl,
  versionForPatch,
} from "@/lib/champions";
const RECENT_MATCHES_LIMIT = 10;

//States for loading, syncing, error, stats, and champion data.
export default function DashboardClient({ accountId }: { accountId: string }) {
  const [account, setAccount] = useState<AccountDetails | null>(null);
  const [stats, setStats] = useState<AccountStats | null>(null);
  const [champs, setChamps] = useState<ChampionsResponse | null>(null);
  const [matches, setMatches] = useState<MatchesResponse | null>(null);
  const [championMetadata, setChampionMetadata] = useState<
    Map<number, ChampionMetadata>
  >(
    new Map(),
  );
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Per-match expandable detail state.
  const [expandedMatchId, setExpandedMatchId] = useState<string | null>(null);
  const [matchDetails, setMatchDetails] = useState<Map<string, MatchDetails>>(
    new Map(),
  );
  const [detailsLoading, setDetailsLoading] = useState<Set<string>>(new Set());
  const [detailsError, setDetailsError] = useState<Map<string, string>>(
    new Map(),
  );
  // DataDragon versions, newest first; used to pick each match's item icon set.
  const [ddragonVersions, setDdragonVersions] = useState<string[] | null>(null);
  // Re-renders "Updated X ago" as time passes.
  const [now, setNow] = useState(() => Date.now());

  // Stops polling sync jobs when the page goes away.
  const pollAbort = useRef<AbortController | null>(null);
  // The sync job being followed, so it isn't polled twice.
  const followedJob = useRef<string | null>(null);

  /*
    * Loads the account, stats, champion data, and recent matches. A quiet
    * reload (after a sync) keeps what's shown until the new data arrives.
  */
  async function load({ quiet = false } = {}) {
    setError(null);
    if (!quiet) setLoading(true);

    try {
      const [a, s, c, m] = await Promise.all([
        api.getAccount(accountId),
        api.getStats(accountId),
        api.getChampions(accountId),
        api.getMatches(accountId, { limit: RECENT_MATCHES_LIMIT }),
      ]);
      setAccount(a);
      setStats(s);
      setChamps(c);
      setMatches(m);
      // A full first page suggests Riot likely has older matches to load.
      setHasMore(m.matches.length >= RECENT_MATCHES_LIMIT);

      // E.g. the first sync of an account that was just looked up.
      if (a.activeSyncJobId) void followSync(a.activeSyncJobId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unknown error");
      if (!quiet) {
        setAccount(null);
        setStats(null);
        setChamps(null);
        setMatches(null);
      }
    } finally {
      if (!quiet) setLoading(false);
    }
  }

  // Shows "Syncing…" until the sync job finishes, then reloads the page data.
  async function followSync(jobId: string) {
    if (followedJob.current === jobId) return;
    followedJob.current = jobId;
    setSyncing(true);

    try {
      await api.waitForJob(accountId, jobId, {
        signal: pollAbort.current?.signal,
      });
      followedJob.current = null;
      await load({ quiet: true });
    } catch (err) {
      if (isAbortError(err)) return;
      setError(err instanceof Error ? err.message : "Sync failed");
    } finally {
      if (followedJob.current === jobId) followedJob.current = null;
      if (followedJob.current === null) setSyncing(false);
    }
  }

  useEffect(() => {
    const controller = new AbortController();
    pollAbort.current = controller;
    followedJob.current = null;
    void load();

    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accountId]);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    let mounted = true;

    void getChampionMetadataMap()
      .then((map) => {
        if (mounted) {
          setChampionMetadata(map);
        }
      })
      .catch((err) => {
        // Keep fallback to champion IDs when name mapping fetch fails.
        console.warn("Failed to load champion metadata from DataDragon:", err);
      });

    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    let mounted = true;

    void getDDragonVersions()
      .then((versions) => {
        if (mounted) setDdragonVersions(versions);
      })
      .catch((err) => {
        // Item icons simply won't render if the version fetch fails.
        console.warn("Failed to load DataDragon version:", err);
      });

    return () => {
      mounted = false;
    };
  }, []);

  // Toggles a match card open/closed, lazily fetching its details on first open.
  async function onToggleMatch(matchId: string) {
    if (expandedMatchId === matchId) {
      setExpandedMatchId(null);
      return;
    }

    setExpandedMatchId(matchId);

    // Already cached or in flight — nothing more to do.
    if (matchDetails.has(matchId) || detailsLoading.has(matchId)) return;

    setDetailsLoading((prev) => new Set(prev).add(matchId));
    setDetailsError((prev) => {
      const next = new Map(prev);
      next.delete(matchId);
      return next;
    });

    try {
      const details = await api.getMatchDetails(accountId, matchId);
      setMatchDetails((prev) => new Map(prev).set(matchId, details));
    } catch (err) {
      setDetailsError((prev) =>
        new Map(prev).set(
          matchId,
          err instanceof Error ? err.message : "Failed to load details",
        ),
      );
    } finally {
      setDetailsLoading((prev) => {
        const next = new Set(prev);
        next.delete(matchId);
        return next;
      });
    }
  }

  const championRows = useMemo(() => champs?.champions ?? [], [champs]);
  //All loaded matches sorted by most recent date
  const matchRows = useMemo(() => {
    const rows = [...(matches?.matches ?? [])];

    rows.sort((a, b) => {
      const aTime = a.gameStartAt ? new Date(a.gameStartAt).getTime() : 0;
      const bTime = b.gameStartAt ? new Date(b.gameStartAt).getTime() : 0;
      return bTime - aTime;
    });

    return rows;
  }, [matches]);

  //Loads the next 10 games older than the oldest one shown and appends them.
  async function onLoadMore() {
    if (!matches) return;
    setError(null);
    setLoadingMore(true);

    try {
      // Cursor: the start time of the oldest match shown (matchRows is newest first).
      const oldest = matchRows[matchRows.length - 1]?.gameStartAt ?? undefined;

      // Riot is asked for the games before the cursor in a background job;
      // once it finishes they're read from the database.
      const { jobId } = await api.loadMoreMatches(
        accountId,
        RECENT_MATCHES_LIMIT,
        oldest,
      );
      const result = await api.waitForJob<SyncResult | null>(accountId, jobId, {
        signal: pollAbort.current?.signal,
      });
      const next = await api.getMatches(accountId, {
        limit: RECENT_MATCHES_LIMIT,
        before: oldest,
      });

      // Append only matches we don't already have (guards against overlap).
      const existingIds = new Set(matches.matches.map((m) => m.matchId));
      const fresh = next.matches.filter((m) => !existingIds.has(m.matchId));

      setMatches({
        ...matches,
        total: next.total,
        matches: [...matches.matches, ...fresh],
      });
      // A full page back from Riot means there is likely more history.
      setHasMore(result?.matchCountFetched === RECENT_MATCHES_LIMIT);

      // Newly stored older games change the win rate and champion table too.
      const [s, c] = await Promise.all([
        api.getStats(accountId),
        api.getChampions(accountId),
      ]);
      setStats(s);
      setChamps(c);
    } catch (err) {
      if (isAbortError(err)) return;
      setError(err instanceof Error ? err.message : "Unknown error");
    } finally {
      setLoadingMore(false);
    }
  }

  async function onSync() {
    setError(null);
    setSyncing(true);

    let jobId: string;
    try {
      ({ jobId } = await api.syncAccount(accountId));
    } catch (err) {
      // E.g. "Synced 40s ago; try again in 80s".
      setError(err instanceof Error ? err.message : "Unknown error");
      setSyncing(false);
      return;
    }
    await followSync(jobId);
  }
  //Gets current account name
  const dashboardTitle = account?.gameName
    ? `${toPossessive(account.gameName)} stats`
    : "Current User ID's stats";


  /*
    * Renders  dashboard UI, showing loading state, errors, stats, and champion data.
  */
  return (
    <main className="mx-auto max-w-6xl p-6 space-y-6">
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">{dashboardTitle}</h1>
        <div className="flex items-center gap-2">
          {account && (
            <span className="text-xs text-neutral-600">
              {syncing
                ? "Fetching new matches…"
                : account.lastSyncedAt
                  ? `Updated ${formatTimeAgo(account.lastSyncedAt, now)}`
                  : "Not synced yet"}
            </span>
          )}
          <Link href="/" className="rounded-md bg-blue-500 border px-4 py-2 text-sm">
            Return to Home
          </Link>
          <button
            onClick={onSync}
            disabled={syncing}
            className="rounded-md bg-blue-500 border px-4 py-2 cursor-pointer disabled:cursor-not-allowed disabled:opacity-50"
          >
            {syncing ? "Syncing..." : "Sync Recent Matches"}
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-md border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-800">
          {error}
        </div>
      )}

      {loading ? (
        <div className="text-sm text-neutral-600">Loading…</div>
      ) : !stats ? (
        <div className="text-sm text-neutral-600">No stats loaded.</div>
      ) : (
        <>
          <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-12">
            <section className="rounded-xl border p-4 lg:col-span-4">
              <h2 className="text-lg font-medium">Champions</h2>

              <div className="mt-3 overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="text-left">
                    <tr className="border-b">
                      <th className="py-2 pr-3">Champion</th>
                      <th className="py-2 pr-3">Games</th>
                      <th className="py-2 pr-3">Wins</th>
                      <th className="py-2 pr-3">Losses</th>
                      <th className="py-2 pr-3">Win Rate</th>
                    </tr>
                  </thead>
                  <tbody>
                    {championRows.map((r) => (
                      <tr key={r.championId} className="border-b last:border-b-0">
                        <td className="py-2 pr-3">
                          {championMetadata.get(r.championId)?.name ??
                            `Champion ${r.championId}`}
                        </td>
                        <td className="py-2 pr-3">{r.games}</td>
                        <td className="py-2 pr-3">{r.wins}</td>
                        <td className="py-2 pr-3">{r.losses}</td>
                        <td className="py-2 pr-3">
                          {r.winRatePercent.toFixed(2)}%
                        </td>
                      </tr>
                    ))}

                    {championRows.length === 0 && (
                      <tr>
                        <td className="py-3 text-neutral-600" colSpan={5}>
                          No champion data returned.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="rounded-xl border p-4 lg:col-span-8">
              <div className="flex items-center justify-between gap-3">
                <h2 className="text-lg font-medium">Recent Matches</h2>
                <div className="text-xs text-neutral-600">
                  Showing {matchRows.length} of {matches?.total ?? matchRows.length}{" "}
                  {(matches?.total ?? matchRows.length) === 1 ? "match" : "matches"}
                </div>
              </div>

              <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
                <Stat label="Win Rate" value={`${stats.winRatePercent}%`} />
                <Stat
                  label="K / D / A"
                  value={`${stats.averages.kills} / ${stats.averages.deaths} / ${stats.averages.assists}`}
                />
                <Stat label="KDA" value={`${stats.averages.kda}`} />
                <Stat label="Record" value={`${stats.wins}-${stats.losses}`} />
              </div>

              <div className="mt-4 space-y-3">
                {matchRows.map((m) => (
                  <div
                    key={m.matchId}
                    className={`rounded-xl border p-4 ${
                      m.win
                        ? "border-blue-300 bg-blue-100 text-blue-950"
                        : "border-red-300 bg-red-100 text-red-950"
                    }`}
                  >
                    <button
                      type="button"
                      aria-expanded={expandedMatchId === m.matchId}
                      onClick={() => void onToggleMatch(m.matchId)}
                      className="grid w-full cursor-pointer grid-cols-1 gap-3 text-left md:grid-cols-12 md:items-center"
                    >
                      <div className="md:col-span-3">
                        <div
                          className={`text-xs ${
                            m.win ? "text-blue-800" : "text-red-800"
                          }`}
                        >
                          {formatQueueName(m.queueId)}
                        </div>
                        <div className="text-sm font-medium">
                          {formatDuration(m.durationSec)}
                        </div>
                        <div
                          className={`mt-1 text-xs ${
                            m.win ? "text-blue-700" : "text-red-700"
                          }`}
                        >
                          {formatRelativeTime(m.gameStartAt)}
                        </div>
                      </div>


                      <div className="md:col-span-5 flex items-center gap-3">
                        <div className="flex items-center gap-2">
                          {(() => {
                            //Creates the player cards with champ name and icons
                            const champ = championMetadata.get(m.championId);
                            const iconUrl = champ?.iconUrl;
                            return iconUrl ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img
                                src={iconUrl}
                                alt={champ?.name ?? `Champion ${m.championId}`}
                                width={40}
                                height={40}
                                style={{ borderRadius: 4, background: '#eee' }}
                              />
                            ) : null;
                          })()}
                          <span className="text-lg font-semibold">
                            {championMetadata.get(m.championId)?.name ??
                              `Champion ${m.championId}`}
                          </span>
                        </div>
                        <div className="ml-4">
                          <div className="text-xl font-bold tracking-tight">
                            {m.kills} / {m.deaths} / {m.assists}
                          </div>
                          <div
                            className={`text-sm ${
                              m.win ? "text-blue-800" : "text-red-800"
                            }`}
                          >
                            {computeKdaRatio(m.kills, m.deaths, m.assists)} KDA
                          </div>
                        </div>
                      </div>

                      <div className="md:col-span-4 flex items-center justify-between gap-2 md:flex-col md:items-end md:justify-center">
                        <div className="md:text-right">
                          <span
                            className={`inline-flex rounded-full px-3 py-1 text-xs font-semibold ${
                              m.win
                                ? "bg-blue-600 text-white"
                                : "bg-red-600 text-white"
                            }`}
                          >
                            {m.win ? "Victory" : "Defeat"}
                          </span>
                          <div
                            className={`mt-2 text-xs ${
                              m.win ? "text-blue-700" : "text-red-700"
                            }`}
                          >
                            {m.patch ? `Patch ${m.patch}` : "Patch Unknown"}
                          </div>
                        </div>
                        <span
                          aria-hidden
                          className={`select-none text-lg leading-none transition-transform ${
                            expandedMatchId === m.matchId ? "rotate-180" : ""
                          } ${m.win ? "text-blue-700" : "text-red-700"}`}
                        >
                          ▾
                        </span>
                      </div>
                    </button>

                    {expandedMatchId === m.matchId && (
                      <MatchDetailsPanel
                        win={m.win}
                        durationSec={m.durationSec}
                        details={matchDetails.get(m.matchId) ?? null}
                        loading={detailsLoading.has(m.matchId)}
                        error={detailsError.get(m.matchId) ?? null}
                        itemVersion={
                          ddragonVersions
                            ? versionForPatch(ddragonVersions, m.patch)
                            : null
                        }
                      />
                    )}
                  </div>
                ))}

                {matchRows.length === 0 && (
                  <div className="text-sm text-neutral-600">
                    No recent matches available.
                  </div>
                )}
              </div>

              {hasMore && (
                <div className="mt-4 flex justify-center">
                  <button
                    onClick={onLoadMore}
                    disabled={loadingMore}
                    className="rounded-md bg-blue-500 border px-4 py-2 text-sm cursor-pointer disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {loadingMore ? "Loading..." : "Load more"}
                  </button>
                </div>
              )}
            </section>
          </div>
        </>
      )}
    </main>
  );
}

// "just now", "5 min ago", "3 h ago", "2 days ago".
function formatTimeAgo(iso: string, now: number): string {
  const minutes = Math.floor((now - new Date(iso).getTime()) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.floor(hours / 24);
  return `${days} ${days === 1 ? "day" : "days"} ago`;
}

function toPossessive(name: string): string {
  if (!name) return "User's";

  const endsWithS = /s$/i.test(name);
  return endsWithS ? `${name}'` : `${name}'s`;
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border p-3">
      <div className="text-xs text-neutral-600">{label}</div>
      <div className="mt-1 text-base font-semibold">{value}</div>
    </div>
  );
}

function formatNumber(n: number): string {
  return n.toLocaleString();
}

//Expanded per-game stats for the tracked player: level, CS, gold, damage, items.
function MatchDetailsPanel({
  win,
  durationSec,
  details,
  loading,
  error,
  itemVersion,
}: {
  win: boolean;
  durationSec: number | null;
  details: MatchDetails | null;
  loading: boolean;
  error: string | null;
  // DataDragon version matching the match's patch; null until versions load.
  itemVersion: string | null;
}) {
  const borderColor = win ? "border-blue-300" : "border-red-300";

  if (loading) {
    return (
      <div className={`mt-3 border-t ${borderColor} pt-3 text-sm`}>Loading…</div>
    );
  }

  if (error) {
    return (
      <div className={`mt-3 border-t ${borderColor} pt-3 text-sm`}>{error}</div>
    );
  }

  if (!details) return null;

  const csPerMin =
    typeof durationSec === "number" && durationSec > 0
      ? (details.cs / (durationSec / 60)).toFixed(1)
      : null;

  return (
    <div className={`mt-3 space-y-3 border-t ${borderColor} pt-3`}>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
        <Stat label="Level" value={`${details.champLevel}`} />
        <Stat
          label="CS"
          value={csPerMin ? `${details.cs} (${csPerMin}/min)` : `${details.cs}`}
        />
        <Stat label="Gold" value={formatNumber(details.goldEarned)} />
        <Stat
          label="Damage to Champs"
          value={formatNumber(details.damageDealtToChampions)}
        />
        <Stat label="Damage Taken" value={formatNumber(details.damageTaken)} />
      </div>

      <div>
        <div className="mb-1 text-xs text-neutral-600">Items</div>
        <div className="flex flex-wrap gap-1">
          {details.items.map((itemId, i) =>
            itemId > 0 && itemVersion ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                key={`slot-${i}-item-${itemId}`}
                src={getItemIconUrl(itemVersion, itemId)}
                alt={`Item ${itemId}`}
                width={32}
                height={32}
                style={{ borderRadius: 4, background: "#eee" }}
              />
            ) : (
              <div
                key={`slot-${i}-empty`}
                className="h-8 w-8 rounded border border-neutral-300 bg-neutral-200/40"
              />
            ),
          )}
        </div>
      </div>
    </div>
  );
}

function formatDuration(durationSec: number | null): string {
  if (typeof durationSec !== "number") return "Unknown duration";

  const mins = Math.floor(durationSec / 60);
  const secs = durationSec % 60;
  return `${mins}m ${secs.toString().padStart(2, "0")}s`;
}

function formatQueueName(queueId: number | null): string {
  switch (queueId) {
    case 1750:
      return "Arena";
    case 420:
      return "Ranked Solo/Duo";
    case 440:
      return "Ranked Flex";
    case 450:
      return "ARAM";
    case 400:
      return "Normal Draft";
    case 430:
      return "Normal Blind";
    default:
      return queueId ? `Queue ${queueId}` : "Unknown Queue";
  }
}

function formatRelativeTime(gameStartAt: string | null): string {
  if (!gameStartAt) return "Unknown time";

  const now = Date.now();
  const start = new Date(gameStartAt).getTime();
  const diffMs = Math.max(0, now - start);
  const mins = Math.floor(diffMs / (1000 * 60));

  if (mins < 60) return `${mins}m ago`;

  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;

  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

function computeKdaRatio(
  kills: number,
  deaths: number,
  assists: number,
): string {
  const ratio = deaths === 0 ? kills + assists : (kills + assists) / deaths;
  return ratio.toFixed(2);
}