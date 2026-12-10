// Display formatting shared by the pages.

// 1845 -> "30m 45s"
export function formatDuration(durationSec: number | null): string {
  if (typeof durationSec !== "number") return "Unknown duration";

  const mins = Math.floor(durationSec / 60);
  const secs = durationSec % 60;
  return `${mins}m ${secs.toString().padStart(2, "0")}s`;
}

// "just now", "5 min ago", "3 h ago", "2 days ago".
export function formatTimeAgo(iso: string, now: number): string {
  const minutes = Math.floor((now - new Date(iso).getTime()) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.floor(hours / 24);
  return `${days} ${days === 1 ? "day" : "days"} ago`;
}

// The short form on match cards: "5m ago", "3h ago", "2d ago".
export function formatRelativeTime(
  gameStartAt: string | null,
  now: number,
): string {
  if (!gameStartAt) return "Unknown time";

  const diffMs = Math.max(0, now - new Date(gameStartAt).getTime());
  const mins = Math.floor(diffMs / 60_000);
  if (mins < 60) return `${mins}m ago`;

  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;

  return `${Math.floor(hours / 24)}d ago`;
}

// (kills + assists) / deaths, to two decimals; kills + assists with no deaths.
export function kdaRatio(
  kills: number,
  deaths: number,
  assists: number,
): string {
  const ratio = deaths === 0 ? kills + assists : (kills + assists) / deaths;
  return ratio.toFixed(2);
}

// 54.81 -> "54.8%", 75 -> "75%"
export function formatPercent(percent: number): string {
  return `${Number(percent.toFixed(1))}%`;
}

// An average per game, to one decimal: 7.43 -> "7.4".
export function formatAverage(n: number): string {
  return n.toFixed(1);
}

// A figure Riot may not have reported; a dash when it didn't.
export function formatNumber(n: number | null): string {
  return n === null ? "–" : n.toLocaleString("en-US");
}

// 15300 -> "15.3k"
export function formatCompact(n: number | null): string {
  if (n === null) return "–";
  return n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n);
}

// 1 -> "1 game", 4 -> "4 games"; irregular plurals are given.
export function countOf(
  n: number,
  singular: string,
  plural = `${singular}s`,
): string {
  return `${n} ${n === 1 ? singular : plural}`;
}

// 1 -> "1st", 2 -> "2nd", 11 -> "11th", 23 -> "23rd"
export function ordinal(n: number): string {
  const lastTwo = n % 100;
  if (lastTwo >= 11 && lastTwo <= 13) return `${n}th`;
  switch (n % 10) {
    case 1:
      return `${n}st`;
    case 2:
      return `${n}nd`;
    case 3:
      return `${n}rd`;
    default:
      return `${n}th`;
  }
}
