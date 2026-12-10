// The browser's client for the API. Requests go to `/api`, which Next.js
// rewrites to the backend (see next.config.ts).
import type {
  AccountDetails,
  AccountStats,
  ChampionsResponse,
  CreatedAccount,
  JobAccepted,
  JobStatus,
  MatchDetail,
  MatchesPage,
  PlayersOverview,
} from "@repo/contracts";

// Response types are shared with the API (packages/contracts).
export type * from "@repo/contracts";

export type CreateAccountBody = {
  gameName: string;
  tagLine: string;
  region: string;
};

export type MatchesQuery = {
  limit?: number;
  offset?: number;
  // Only matches that started before this time (ISO 8601).
  before?: string;
};

// An error answer from the API, with the API's message and the HTTP status.
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export function isNotFound(err: unknown): boolean {
  return err instanceof ApiError && err.status === 404;
}

async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
  });

  if (!res.ok) {
    throw new ApiError(await readErrorMessage(res), res.status);
  }

  return res.json() as Promise<T>;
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

// True for the error a fetch or wait throws when its AbortSignal fires.
export function isAbortError(err: unknown): boolean {
  return err instanceof DOMException && err.name === "AbortError";
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException("Aborted", "AbortError"));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    function onAbort() {
      clearTimeout(timer);
      reject(new DOMException("Aborted", "AbortError"));
    }
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

const account = (accountId: string) =>
  `/accounts/${encodeURIComponent(accountId)}`;

function getJob(accountId: string, jobId: string, signal?: AbortSignal) {
  return apiFetch<JobStatus>(
    `${account(accountId)}/jobs/${encodeURIComponent(jobId)}`,
    { signal },
  );
}

export type WaitOptions = {
  intervalMs?: number;
  timeoutMs?: number;
  // Stops waiting, e.g. when the page unmounts; the wait rejects with an AbortError.
  signal?: AbortSignal;
};

// Polls a job until it finishes. Resolves with its result, or rejects with
// the job's error if it failed for good. A failed attempt that will be
// retried keeps the job queued, so waiting continues through retries.
async function waitForJob<T = unknown>(
  accountId: string,
  jobId: string,
  { intervalMs = 1_000, timeoutMs = 180_000, signal }: WaitOptions = {},
): Promise<T> {
  const deadline = Date.now() + timeoutMs;

  for (;;) {
    const job = await getJob(accountId, jobId, signal);
    if (job.state === "completed") return job.result as T;
    if (job.state === "failed") throw new Error(job.error ?? "Sync failed");
    if (Date.now() + intervalMs > deadline) {
      throw new Error(
        "Syncing is taking longer than expected. Refresh the page in a minute.",
      );
    }
    await sleep(intervalMs, signal);
  }
}

export const api = {
  // Looks up a Riot ID with Riot, starts tracking it and queues a sync.
  createAccount(body: CreateAccountBody) {
    return apiFetch<CreatedAccount>("/accounts", {
      method: "POST",
      body: JSON.stringify(body),
    });
  },

  // A tracked account by Riot ID; fails with a 404 ApiError when nobody has
  // tracked it yet. Doesn't call Riot.
  findAccount(gameName: string, tagLine: string, signal?: AbortSignal) {
    const params = new URLSearchParams({ gameName, tagLine });
    return apiFetch<AccountDetails>(`/accounts/lookup?${params.toString()}`, {
      signal,
    });
  },

  // Queues a sync of the newest matches. Fails with a "try again in" message
  // if the account synced within the last two minutes.
  syncAccount(accountId: string) {
    return apiFetch<JobAccepted>(`${account(accountId)}/sync`, {
      method: "POST",
    });
  },

  getStats(accountId: string, signal?: AbortSignal) {
    return apiFetch<AccountStats>(`${account(accountId)}/stats`, { signal });
  },

  getChampions(accountId: string, signal?: AbortSignal) {
    return apiFetch<ChampionsResponse>(`${account(accountId)}/champions`, {
      signal,
    });
  },

  getMatches(
    accountId: string,
    { limit = 10, offset, before }: MatchesQuery = {},
    signal?: AbortSignal,
  ) {
    const params = new URLSearchParams({ limit: String(limit) });
    if (offset !== undefined) params.set("offset", String(offset));
    if (before) params.set("before", before);
    return apiFetch<MatchesPage>(
      `${account(accountId)}/matches?${params.toString()}`,
      { signal },
    );
  },

  // Queues a fetch from Riot of the `limit` matches before `before` (the
  // gameStartAt of the oldest match already shown). When the job completes,
  // read them with getMatches(..., { before }).
  loadMoreMatches(accountId: string, limit = 10, before?: string) {
    const params = new URLSearchParams({ limit: String(limit) });
    if (before) params.set("before", before);
    return apiFetch<JobAccepted>(
      `${account(accountId)}/matches/load-more?${params.toString()}`,
      { method: "POST" },
    );
  },

  // The home page's figures for the players this browser remembers. IDs of
  // accounts that no longer exist are left out of the answer.
  getOverview(accountIds: string[], signal?: AbortSignal) {
    const ids = accountIds.map(encodeURIComponent).join(",");
    return apiFetch<PlayersOverview>(`/accounts/overview?ids=${ids}`, {
      signal,
    });
  },
  // A stored match with every player.
  getMatch(matchId: string, signal?: AbortSignal) {
    return apiFetch<MatchDetail>(`/matches/${encodeURIComponent(matchId)}`, {
      signal,
    });
  },

  getJob,
  waitForJob,
};
