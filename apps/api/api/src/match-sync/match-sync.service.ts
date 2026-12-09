import {
  HttpException,
  HttpStatus,
  Injectable,
  InternalServerErrorException,
  Logger,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MatchIngestStatus } from '@repo/db';
import type { Prisma } from '@repo/db';
import { PrismaService } from '../prisma/prisma.service';
import { isRegionalRoute, RiotService } from '../riot/riot.service';
import type { RiotMatchV5 } from '../riot/riot.service';

type Participant = NonNullable<
  NonNullable<RiotMatchV5['info']>['participants']
>[number];

// The tracked account a sync runs for. `region` is its regional routing value.
export type SyncTarget = { id: string; puuid: string; region: string };

export type SyncOptions = {
  // How many match IDs to request from Riot, newest first.
  count?: number;
  // Offset into the player's match history (0 = most recent).
  start?: number;
  // Only consider matches played at or before this time, in epoch seconds.
  endTime?: number;
};

export type SyncResult = {
  puuid: string;
  matchCountFetched: number;
  createdMatches: number;
  updatedMatches: number;
  // Already ingested, so not downloaded again.
  skippedMatches: number;
  failedMatches: number;
  participantsProcessed: number;
};

// Riot errors that every remaining request in the batch would hit too.
const BATCH_FATAL_STATUSES = new Set<number>([
  HttpStatus.TOO_MANY_REQUESTS,
  HttpStatus.FORBIDDEN,
]);

class MalformedMatchError extends Error {}

// Pulls the fields we store out of a Riot match payload. Missing fields are
// rejected rather than replaced with placeholders such as a 1970 start date.
function parseMatch(data: RiotMatchV5) {
  const info = data?.info;
  if (!info) throw new MalformedMatchError('Match payload has no info');

  const { gameStartTimestamp, gameDuration, queueId, gameVersion } = info;
  if (typeof gameStartTimestamp !== 'number' || gameStartTimestamp <= 0) {
    throw new MalformedMatchError('Match payload has no gameStartTimestamp');
  }
  if (typeof gameDuration !== 'number' || gameDuration < 0) {
    throw new MalformedMatchError('Match payload has no gameDuration');
  }
  if (typeof queueId !== 'number') {
    throw new MalformedMatchError('Match payload has no queueId');
  }
  if (!Array.isArray(info.participants) || info.participants.length === 0) {
    throw new MalformedMatchError('Match payload has no participants');
  }

  return {
    queueId,
    gameStartAt: new Date(gameStartTimestamp),
    durationSec: gameDuration,
    patch:
      typeof gameVersion === 'string'
        ? gameVersion.split('.').slice(0, 2).join('.')
        : null,
    participants: info.participants,
  };
}

function toParticipantFields(p: Participant) {
  const { championId, teamId, win, kills, deaths, assists } = p;
  if (
    typeof championId !== 'number' ||
    typeof teamId !== 'number' ||
    typeof win !== 'boolean' ||
    typeof kills !== 'number' ||
    typeof deaths !== 'number' ||
    typeof assists !== 'number'
  ) {
    throw new MalformedMatchError('Participant is missing core stats');
  }

  return {
    championId,
    teamId,
    win,
    kills,
    deaths,
    assists,
    lane: p.lane ?? null,
    role: p.role ?? null,
  };
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

@Injectable()
export class MatchSyncService {
  private readonly logger = new Logger(MatchSyncService.name);

  constructor(
    private readonly riot: RiotService,
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
  ) {}

  // Fetches a slice of the account's match history from Riot and stores every
  // match not already ingested. A Riot rate limit or auth failure stops the
  // sync and is rethrown; any other per-match failure is recorded and skipped.
  async syncRecentMatches(
    target: SyncTarget,
    { count = 10, start = 0, endTime }: SyncOptions = {},
  ): Promise<SyncResult> {
    const apiKey = this.requireApiKey();
    const routing = this.resolveRouting(target.region);

    const matchIds = await this.riot.getMatchIdsByPuuid(
      target.puuid,
      routing,
      apiKey,
      { start, count, endTime },
    );

    const result: SyncResult = {
      puuid: target.puuid,
      matchCountFetched: matchIds.length,
      createdMatches: 0,
      updatedMatches: 0,
      skippedMatches: 0,
      failedMatches: 0,
      participantsProcessed: 0,
    };

    if (matchIds.length === 0) return result;

    // One lookup for every match we already hold, instead of one per match.
    const known = await this.prisma.match.findMany({
      where: { id: { in: matchIds } },
      select: {
        id: true,
        status: true,
        participants: {
          where: { riotAccId: target.id },
          select: { id: true },
        },
      },
    });
    const knownById = new Map(known.map((m) => [m.id, m]));

    for (const matchId of matchIds) {
      const prior = knownById.get(matchId);

      // A finished match never changes, so an ingested one is not downloaded again.
      if (prior?.status === MatchIngestStatus.INGESTED) {
        result.skippedMatches++;
        if (prior.participants.length === 0) {
          // Ingested before this account was tracked: credit it from the stored payload.
          result.participantsProcessed +=
            await this.backfillParticipants(matchId);
        }
        continue;
      }

      try {
        const data = await this.riot.getMatchById(matchId, routing, apiKey);
        const match = parseMatch(data);

        const matchFields = {
          queueId: match.queueId,
          gameStartAt: match.gameStartAt,
          durationSec: match.durationSec,
          patch: match.patch,
          raw: data,
          status: MatchIngestStatus.INGESTED,
          ingestedAt: new Date(),
          lastError: null,
        };

        // The match and its participant rows are written together or not at all.
        const processed = await this.prisma.$transaction(async (tx) => {
          await tx.match.upsert({
            where: { id: matchId },
            create: { id: matchId, ...matchFields },
            update: matchFields,
          });
          return this.upsertTrackedParticipants(
            tx,
            matchId,
            match.participants,
          );
        });

        if (prior) result.updatedMatches++;
        else result.createdMatches++;
        result.participantsProcessed += processed;
      } catch (err) {
        if (
          err instanceof HttpException &&
          BATCH_FATAL_STATUSES.has(err.getStatus())
        ) {
          // Every remaining request would fail the same way. Stop without
          // marking anything FAILED; a later sync picks these matches up.
          this.logger.warn(
            `Stopping sync for ${target.puuid} at match ${matchId}: ${err.message}`,
          );
          throw err;
        }

        result.failedMatches++;
        const message = errorMessage(err);
        this.logger.warn(`Failed to ingest match ${matchId}: ${message}`);
        await this.recordFailure(matchId, message);
      }
    }

    return result;
  }

  private requireApiKey(): string {
    const apiKey = this.config.get<string>('RIOT_API_KEY');
    if (!apiKey) {
      // Env is validated at startup, so this should be unreachable; guard anyway.
      this.logger.error('RIOT_API_KEY is not configured');
      throw new InternalServerErrorException('Server configuration error');
    }
    return apiKey;
  }

  // Uses the account's own regional route. Only rows stored before regions
  // were validated fall back to the configured default.
  private resolveRouting(region: string): string {
    const normalized = region.trim().toLowerCase();
    if (isRegionalRoute(normalized)) return normalized;

    const fallback =
      this.config.get<string>('RIOT_REGION_ROUTING') ?? 'americas';
    this.logger.warn(
      `Account region "${region}" is not a regional route; using ${fallback}`,
    );
    return fallback;
  }

  // Writes participant rows for every tracked account that played in the match.
  // Untracked players are skipped. Returns how many rows were written.
  private async upsertTrackedParticipants(
    tx: Prisma.TransactionClient,
    matchId: string,
    participants: Participant[],
  ): Promise<number> {
    const puuids = participants
      .map((p) => p?.puuid)
      .filter((p): p is string => typeof p === 'string');
    if (puuids.length === 0) return 0;

    const knownAccounts = await tx.riotAccount.findMany({
      where: { puuid: { in: puuids } },
      select: { id: true, puuid: true },
    });
    const accByPuuid = new Map(knownAccounts.map((a) => [a.puuid, a.id]));

    let written = 0;
    for (const p of participants) {
      const riotAccId =
        typeof p?.puuid === 'string' ? accByPuuid.get(p.puuid) : undefined;
      if (!riotAccId) continue;

      const fields = toParticipantFields(p);
      await tx.matchParticipant.upsert({
        where: { matchId_riotAccId: { matchId, riotAccId } },
        create: { matchId, riotAccId, ...fields },
        update: fields,
      });
      written++;
    }

    return written;
  }

  // Creates participant rows for an ingested match from its stored Riot
  // payload, with no Riot call. Returns how many rows were written.
  private async backfillParticipants(matchId: string): Promise<number> {
    try {
      const row = await this.prisma.match.findUnique({
        where: { id: matchId },
        select: { raw: true },
      });
      const participants = (row?.raw as RiotMatchV5 | null)?.info?.participants;

      if (!Array.isArray(participants)) {
        this.logger.warn(`Match ${matchId} has no stored participants`);
        return 0;
      }

      return await this.prisma.$transaction((tx) =>
        this.upsertTrackedParticipants(tx, matchId, participants),
      );
    } catch (err) {
      this.logger.warn(
        `Failed to backfill participants for match ${matchId}: ${errorMessage(err)}`,
      );
      return 0;
    }
  }

  // Records a failed ingest without ever downgrading a match that is already
  // INGESTED (for example one a concurrent sync just finished).
  private async recordFailure(matchId: string, lastError: string) {
    const { count } = await this.prisma.match.updateMany({
      where: { id: matchId, status: { not: MatchIngestStatus.INGESTED } },
      data: { status: MatchIngestStatus.FAILED, lastError },
    });

    if (count === 0) {
      // No row yet, or an INGESTED one: insert, leaving any existing row alone.
      await this.prisma.match.createMany({
        data: [{ id: matchId, status: MatchIngestStatus.FAILED, lastError }],
        skipDuplicates: true,
      });
    }
  }
}
