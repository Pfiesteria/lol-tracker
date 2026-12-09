import type {
  AccountDetails,
  AccountStats,
  ChampionsResponse,
  CreatedAccount,
  JobAccepted,
  JobStatus,
  MatchesPage,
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

function getJob(accountId: string, jobId: string, signal?: AbortSignal) {
  return apiFetch<JobStatus>(
    `/accounts/${accountId}/jobs/${encodeURIComponent(jobId)}`,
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
  // Looks up a Riot ID and starts syncing its matches in the background.
  createAccount(body: CreateAccountBody) {
    return apiFetch<CreatedAccount>("/accounts", {
      method: "POST",
      body: JSON.stringify(body),
    });
  },

  getAccount(accountId: string) {
    return apiFetch<AccountDetails>(`/accounts/${accountId}`);
  },

  // Queues a sync of the newest matches. Fails with a "try again in" message
  // if the account synced within the last two minutes.
  syncAccount(accountId: string) {
    return apiFetch<JobAccepted>(`/accounts/${accountId}/sync`, {
      method: "POST",
    });
  },

  getStats(accountId: string) {
    return apiFetch<AccountStats>(`/accounts/${accountId}/stats`);
  },

  getChampions(accountId: string) {
    return apiFetch<ChampionsResponse>(`/accounts/${accountId}/champions`);
  },

  getMatches(accountId: string, { limit = 10, offset, before }: MatchesQuery = {}) {
    const params = new URLSearchParams({ limit: String(limit) });
    if (offset !== undefined) params.set("offset", String(offset));
    if (before) params.set("before", before);
    return apiFetch<MatchesPage>(
      `/accounts/${accountId}/matches?${params.toString()}`,
    );
  },

  // Queues a fetch from Riot of the `limit` matches before `before` (the
  // gameStartAt of the oldest match already shown). When the job completes,
  // read them with getMatches(..., { before }).
  loadMoreMatches(accountId: string, limit = 10, before?: string) {
    const params = new URLSearchParams({ limit: String(limit) });
    if (before) params.set("before", before);
    return apiFetch<JobAccepted>(
      `/accounts/${accountId}/matches/load-more?${params.toString()}`,
      { method: "POST" },
    );
  },

  getJob,
  waitForJob,
};
