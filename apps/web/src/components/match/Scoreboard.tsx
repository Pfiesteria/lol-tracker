"use client";

import Link from "next/link";
import type { MatchDetail, MatchPlayer, MatchTeam } from "@repo/contracts";
import {
  ChampionIcon,
  ItemRow,
  SpellsAndRunes,
  useChampionName,
} from "../game-icons";
import { formatCompact, formatNumber, kdaRatio, ordinal } from "@/lib/format";
import { playerPath, regionOfMatch, type Region } from "@/lib/riot-id";

// Which player to emphasise: a tracked account, or a Riot ID from the URL.
export type Highlight = {
  accountId?: string;
  riotId?: { gameName: string; tagLine: string };
};

function isHighlighted(player: MatchPlayer, highlight: Highlight | undefined) {
  if (!highlight) return false;
  if (highlight.accountId && player.accountId === highlight.accountId) {
    return true;
  }
  const id = highlight.riotId;
  return (
    !!id &&
    player.riotIdGameName?.toLowerCase() === id.gameName.toLowerCase() &&
    player.riotIdTagline?.toLowerCase() === id.tagLine.toLowerCase()
  );
}

// Every player of a match, a table per team (or Arena group).
export function Scoreboard({
  match,
  highlight,
}: {
  match: MatchDetail;
  highlight?: Highlight;
}) {
  const arena = match.teams.some((t) => t.placement !== null);
  const region = regionOfMatch(match.matchId, match.platformId);
  const minutes =
    match.durationSec && match.durationSec > 0 ? match.durationSec / 60 : null;

  return (
    <div className="space-y-3">
      {match.teams.map((team) => (
        <TeamTable
          key={team.id}
          team={team}
          arena={arena}
          region={region}
          patch={match.patch}
          minutes={minutes}
          highlight={highlight}
        />
      ))}
    </div>
  );
}

function teamTitle(team: MatchTeam, arena: boolean): string {
  if (arena) {
    return team.placement ? `${ordinal(team.placement)} place` : "Unplaced";
  }
  if (team.id === 100) return "Blue side";
  if (team.id === 200) return "Red side";
  return `Team ${team.id}`;
}

function TeamTable({
  team,
  arena,
  region,
  patch,
  minutes,
  highlight,
}: {
  team: MatchTeam;
  arena: boolean;
  region: Region | null;
  patch: string | null;
  minutes: number | null;
  highlight?: Highlight;
}) {
  return (
    <div className="overflow-x-auto rounded-lg border border-neutral-300 bg-white/80 text-neutral-900">
      <div
        className={`flex items-center justify-between px-3 py-1.5 text-sm font-semibold ${
          team.win ? "bg-blue-200 text-blue-950" : "bg-red-200 text-red-950"
        }`}
      >
        <span>{team.win ? "Victory" : "Defeat"}</span>
        <span className="text-xs font-medium">{teamTitle(team, arena)}</span>
      </div>
      <table className="w-full min-w-[640px] text-xs">
        <thead className="text-left text-neutral-600">
          <tr className="border-b border-neutral-200">
            <th className="px-3 py-1.5 font-medium">Player</th>
            <th className="px-2 py-1.5 font-medium">KDA</th>
            <th className="px-2 py-1.5 font-medium">Damage</th>
            <th className="px-2 py-1.5 font-medium">Gold</th>
            {!arena && <th className="px-2 py-1.5 font-medium">CS</th>}
            {!arena && <th className="px-2 py-1.5 font-medium">Vision</th>}
            <th className="px-2 py-1.5 font-medium">Items</th>
          </tr>
        </thead>
        <tbody>
          {team.players.map((player) => (
            <PlayerRow
              key={player.participantId}
              player={player}
              arena={arena}
              region={region}
              patch={patch}
              minutes={minutes}
              highlighted={isHighlighted(player, highlight)}
            />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function PlayerRow({
  player,
  arena,
  region,
  patch,
  minutes,
  highlighted,
}: {
  player: MatchPlayer;
  arena: boolean;
  region: Region | null;
  patch: string | null;
  minutes: number | null;
  highlighted: boolean;
}) {
  const csPerMin =
    player.cs !== null && minutes ? (player.cs / minutes).toFixed(1) : null;

  return (
    <tr
      className={`border-b border-neutral-100 last:border-b-0 ${
        highlighted ? "bg-amber-100/80 font-semibold" : ""
      }`}
    >
      <td className="px-3 py-1.5">
        <div className="flex items-center gap-2">
          <div className="relative">
            <ChampionIcon championId={player.championId} size={32} />
            {player.champLevel !== null && (
              <span className="absolute -right-1 -bottom-1 rounded bg-neutral-800 px-0.5 text-[10px] leading-tight text-white">
                {player.champLevel}
              </span>
            )}
          </div>
          <SpellsAndRunes
            summonerSpells={player.summonerSpells}
            keystone={player.keystone}
            secondaryStyle={player.secondaryStyle}
            size={15}
          />
          <PlayerName player={player} region={region} />
        </div>
      </td>
      <td className="px-2 py-1.5 whitespace-nowrap">
        <div>
          {player.kills} / {player.deaths} / {player.assists}
        </div>
        <div className="text-neutral-500">
          {kdaRatio(player.kills, player.deaths, player.assists)}
        </div>
      </td>
      <td className="px-2 py-1.5">{formatNumber(player.damageToChampions)}</td>
      <td className="px-2 py-1.5">{formatCompact(player.goldEarned)}</td>
      {!arena && (
        <td className="px-2 py-1.5 whitespace-nowrap">
          {formatNumber(player.cs)}
          {csPerMin && <div className="text-neutral-500">{csPerMin}/m</div>}
        </td>
      )}
      {!arena && (
        <td className="px-2 py-1.5">{formatNumber(player.visionScore)}</td>
      )}
      <td className="px-2 py-1.5">
        <ItemRow items={player.items} patch={patch} size={22} />
      </td>
    </tr>
  );
}

// The player's Riot ID, linking to their page. Bots and players without a
// Riot ID aren't links.
function PlayerName({
  player,
  region,
}: {
  player: MatchPlayer;
  region: Region | null;
}) {
  const championName = useChampionName(player.championId);
  const { riotIdGameName: gameName, riotIdTagline: tagLine } = player;

  if (player.puuid === "BOT") {
    return (
      <span className="truncate">
        {gameName ?? championName}{" "}
        <span className="rounded bg-neutral-200 px-1 text-[10px] font-normal text-neutral-700">
          Bot
        </span>
      </span>
    );
  }

  if (!gameName) {
    return <span className="text-neutral-500">Unknown player</span>;
  }

  const label = (
    <>
      <span className="truncate">{gameName}</span>
      {tagLine && (
        <span className="font-normal text-neutral-500">#{tagLine}</span>
      )}
    </>
  );

  if (!region || !tagLine)
    return <span className="max-w-40 truncate">{label}</span>;

  return (
    <Link
      href={playerPath(region, { gameName, tagLine })}
      className="max-w-40 truncate hover:underline"
      title={`${gameName}#${tagLine}`}
    >
      {label}
    </Link>
  );
}
