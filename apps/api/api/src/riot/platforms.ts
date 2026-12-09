import type { RegionalRoute } from './riot.service';

// Regional route that serves match-v5 for each platform, keyed by the prefix
// of a match ID (e.g. "EUW1" in "EUW1_123"). PH2 and TH2 were merged into SG2
// but their old match IDs keep the original prefix.
const ROUTING_BY_PLATFORM: Record<string, RegionalRoute> = {
  NA1: 'americas',
  BR1: 'americas',
  LA1: 'americas',
  LA2: 'americas',
  EUW1: 'europe',
  EUN1: 'europe',
  TR1: 'europe',
  RU: 'europe',
  ME1: 'europe',
  KR: 'asia',
  JP1: 'asia',
  OC1: 'sea',
  SG2: 'sea',
  TW2: 'sea',
  VN2: 'sea',
  PH2: 'sea',
  TH2: 'sea',
};

// Routing for a match when no account is at hand (e.g. retrying a failed
// match). Returns null for an unknown platform prefix.
export function routingForMatchId(matchId: string): RegionalRoute | null {
  const platform = matchId.split('_', 1)[0].toUpperCase();
  return ROUTING_BY_PLATFORM[platform] ?? null;
}
