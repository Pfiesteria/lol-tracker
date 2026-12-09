// Reads from the API during server rendering, where the browser's `/api`
// proxy isn't available. Same default as next.config.ts.
import type { AccountDetails, MatchDetail } from "@repo/contracts";

const API_URL = process.env.API_URL ?? "http://localhost:3001";

// The response body, or null for a 404.
async function serverGet<T>(path: string): Promise<T | null> {
  const res = await fetch(`${API_URL}${path}`, { cache: "no-store" });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`API ${path}: HTTP ${res.status}`);
  return (await res.json()) as T;
}

export const serverApi = {
  getAccount(accountId: string) {
    return serverGet<AccountDetails>(
      `/accounts/${encodeURIComponent(accountId)}`,
    );
  },

  getMatch(matchId: string) {
    return serverGet<MatchDetail>(`/matches/${encodeURIComponent(matchId)}`);
  },
};
