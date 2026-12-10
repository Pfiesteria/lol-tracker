"use client";

import Link from "next/link";
import type { MatchDetail, MatchPlayer, MatchTeam } from "@repo/contracts";
import {
  ChampionIcon,
  ItemRow,
  SpellsAndRunes,
  useChampionName,
} from "../game-icons";
import { ResultChip } from "../ResultChip";
import { countOf, formatCompact, formatNumber, kdaRatio } from "@/lib/format";
import { playerPath, regionOfMatch, type Region } from "@/lib/riot-id";
import {
  damageShare,
  isHighlighted,
  teamTitle,
  teamTotals,
  topDamage,
  type Highlight,
} from "@/lib/scoreboard";

export type { Highlight } from "@/lib/scoreboard";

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
  const top = topDamage(match);

  return (
    <div className="flex flex-col gap-3">
      {match.teams.map((team) => (
        <TeamTable
          key={team.id}
          team={team}
          arena={arena}
          region={region}
          patch={match.patch}
          minutes={minutes}
          top={top}
          highlight={highlight}
        />
      ))}
    </div>
  );
}

function TeamTable({
  team,
  arena,
  region,
  patch,
  minutes,
  top,
  highlight,
}: {
  team: MatchTeam;
  arena: boolean;
  region: Region | null;
  patch: string | null;
  minutes: number | null;
  top: number;
  highlight?: Highlight;
}) {
  const { kills, gold } = teamTotals(team);
  const head =
    "px-2 pb-2.5 text-[11px] font-semibold tracking-wider text-rose uppercase";

  return (
    <section className="overflow-x-auto rounded-2xl border border-line bg-surface px-2 pt-2 pb-1">
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 pt-3 pb-3.5">
        <div className="flex items-center gap-2.5">
          <h3 className="font-display text-[17px] font-semibold">
            {teamTitle(team, arena)}
          </h3>
          <ResultChip result={team.win ? "win" : "loss"} />
        </div>
        <span className="text-[13px] text-rose">
          {countOf(kills, "kill")} · {formatCompact(gold)} gold
        </span>
      </div>
      <table className="w-full min-w-180 border-separate border-spacing-0 text-sm">
        <thead>
          <tr className="text-left">
            <th scope="col" className={`${head} w-[30%] pl-3`}>
              Player
            </th>
            <th scope="col" className={`${head} w-[11%]`}>
              KDA
            </th>
            <th scope="col" className={`${head} w-[17%]`}>
              Damage
            </th>
            <th scope="col" className={`${head} w-[10%] text-right`}>
              Gold
            </th>
            {!arena && (
              <th scope="col" className={`${head} w-[8%] text-right`}>
                CS
              </th>
            )}
            {!arena && (
              <th scope="col" className={`${head} w-[8%] text-right`}>
                Vision
              </th>
            )}
            <th scope="col" className={`${head} pr-3`}>
              Items
            </th>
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
              top={top}
              highlighted={isHighlighted(player, highlight)}
            />
          ))}
        </tbody>
      </table>
    </section>
  );
}

function PlayerRow({
  player,
  arena,
  region,
  patch,
  minutes,
  top,
  highlighted,
}: {
  player: MatchPlayer;
  arena: boolean;
  region: Region | null;
  patch: string | null;
  minutes: number | null;
  top: number;
  highlighted: boolean;
}) {
  const championName = useChampionName(player.championId);
  const csPerMin =
    player.cs !== null && minutes ? (player.cs / minutes).toFixed(1) : null;
  const kda = kdaRatio(player.kills, player.deaths, player.assists);
  const cell = `border-t border-divider px-2 py-2.5 align-middle ${
    highlighted ? "bg-highlight" : ""
  }`;

  return (
    <tr data-highlighted={highlighted ? "true" : undefined}>
      <th scope="row" className={`${cell} pl-3 text-left font-normal`}>
        <div className="flex items-center gap-2.5">
          <ChampionIcon championId={player.championId} size={32} />
          <SpellsAndRunes
            summonerSpells={player.summonerSpells}
            keystone={player.keystone}
            secondaryStyle={player.secondaryStyle}
            size={15}
          />
          <span className="flex min-w-0 flex-col gap-px">
            <PlayerName
              player={player}
              region={region}
              highlighted={highlighted}
            />
            <span
              className={`truncate text-xs ${highlighted ? "text-blush" : "text-rose"}`}
            >
              {championName}
              {player.champLevel !== null && ` · Level ${player.champLevel}`}
            </span>
          </span>
        </div>
      </th>
      <td className={`${cell} whitespace-nowrap`}>
        <div className="font-semibold">
          {player.kills} / {player.deaths} / {player.assists}
        </div>
        <div
          className={`text-xs ${
            Number(kda) >= 4 ? "font-semibold text-blush" : "text-rose"
          }`}
        >
          {kda}
        </div>
      </td>
      <td className={cell}>
        <div className={highlighted ? "font-semibold" : ""}>
          {formatNumber(player.damageToChampions)}
        </div>
        <div className="mt-1.5 h-1 w-24 overflow-hidden rounded-sm bg-line">
          <div
            className={`h-full ${highlighted ? "bg-blush" : "bg-plum"}`}
            style={{ width: `${damageShare(player.damageToChampions, top)}%` }}
          />
        </div>
      </td>
      <td className={`${cell} text-right`}>{formatNumber(player.goldEarned)}</td>
      {!arena && (
        <td className={`${cell} text-right whitespace-nowrap`}>
          {formatNumber(player.cs)}
          {csPerMin && (
            <div className="text-xs text-rose">{csPerMin}/m</div>
          )}
        </td>
      )}
      {!arena && (
        <td className={`${cell} text-right`}>
          {formatNumber(player.visionScore)}
        </td>
      )}
      <td className={`${cell} pr-3`}>
        <ItemRow items={player.items} patch={patch} size={20} />
      </td>
    </tr>
  );
}

// The player's Riot ID, linking to their page. Bots and players without a
// Riot ID aren't links.
function PlayerName({
  player,
  region,
  highlighted,
}: {
  player: MatchPlayer;
  region: Region | null;
  highlighted: boolean;
}) {
  const championName = useChampionName(player.championId);
  const { riotIdGameName: gameName, riotIdTagline: tagLine } = player;
  const weight = highlighted ? "font-bold" : "font-semibold";

  if (player.puuid === "BOT") {
    return (
      <span className={`truncate ${weight}`}>
        {gameName ?? championName}{" "}
        <span className="rounded bg-raised px-1 text-[10px] font-normal text-rose">
          Bot
        </span>
      </span>
    );
  }

  if (!gameName) {
    return <span className="text-rose">Unknown player</span>;
  }

  // One line, cut short as a whole, so the name reads "Name#TAG".
  const label = (
    <>
      {gameName}
      {tagLine && (
        <span className={`font-normal ${highlighted ? "text-blush" : "text-rose"}`}>
          #{tagLine}
        </span>
      )}
    </>
  );

  if (!region || !tagLine) {
    return <span className={`block max-w-44 truncate ${weight}`}>{label}</span>;
  }

  return (
    <Link
      href={playerPath(region, { gameName, tagLine })}
      className={`block max-w-44 truncate text-ink hover:underline ${weight}`}
      title={`${gameName}#${tagLine}`}
    >
      {label}
    </Link>
  );
}
