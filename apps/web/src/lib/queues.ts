// Display names for Riot queues. Checked against Riot's queue list
// (static.developer.riotgames.com/docs/lol/queues.json), which doesn't list
// every queue in use: unknown queues fall back to the game mode.
const QUEUE_NAMES: Record<number, string> = {
  400: "Normal Draft",
  420: "Ranked Solo/Duo",
  430: "Normal Blind",
  440: "Ranked Flex",
  450: "ARAM",
  480: "Swiftplay",
  490: "Quickplay",
  700: "Clash",
  720: "ARAM Clash",
  830: "Co-op vs. AI",
  840: "Co-op vs. AI",
  850: "Co-op vs. AI",
  870: "Co-op vs. AI",
  880: "Co-op vs. AI",
  890: "Co-op vs. AI",
  900: "ARURF",
  1700: "Arena",
  1710: "Arena",
  // Not in Riot's list; its games are CHERRY (Arena) mode.
  1750: "Arena",
};

const MODE_NAMES: Record<string, string> = {
  CLASSIC: "Summoner's Rift",
  ARAM: "ARAM",
  CHERRY: "Arena",
  SWIFTPLAY: "Swiftplay",
  URF: "URF",
  ARURF: "ARURF",
  ONEFORALL: "One for All",
  NEXUSBLITZ: "Nexus Blitz",
  ULTBOOK: "Ultimate Spellbook",
};

export function queueName(
  queueId: number | null,
  gameMode?: string | null,
): string {
  if (queueId !== null && QUEUE_NAMES[queueId]) return QUEUE_NAMES[queueId];
  if (gameMode && MODE_NAMES[gameMode]) return MODE_NAMES[gameMode];
  return queueId !== null ? `Queue ${queueId}` : "Unknown Queue";
}
