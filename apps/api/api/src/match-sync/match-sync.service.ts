import { HttpException, HttpStatus, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MatchIngestStatus } from '@repo/db';
import type { Prisma } from '@repo/db';
import { PrismaService } from '../prisma/prisma.service';
import { isRegionalRoute, RiotService } from '../riot/riot.service';
import { routingForMatchId } from '../riot/platforms';
import { riotMatchSchema } from '../riot/riot.schemas';
import type { RiotParticipant } from '../riot/riot.schemas';

// The tracked account a sync runs for. `region` is its regional routing value.
export type SyncTarget = { id: string; puuid: string; region: string };

export type SyncOptions = {
  // How many match IDs to request from Riot, newest first.
  count?: number;
  // Offset into the player's match history (0 = most recent).
  start?: number;
  // Only consider matches played at or after this time, in epoch seconds.
  startTime?: number;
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

export type RetryFailedOptions = {
  // Most matches to retry in one run.
  limit: number;
  // Matches that have failed this many times are left alone.
  maxAttempts: number;
  // Only retry matches whose last attempt is at least this old.
  minAgeMs: number;
};

export type RetryFailedResult = { retried: number; recovered: number };

class MalformedMatchError extends Error {}

// Riot errors that every following request would hit too: a rate limit that
// couldn't be waited out, or an invalid API key.
const BATCH_FATAL_STATUSES: ReadonlySet<number> = new Set([
  HttpStatus.TOO_MANY_REQUESTS,
  HttpStatus.FORBIDDEN,
]);

function isBatchFatal(err: unknown): err is HttpException {
  return (
    err instanceof HttpException && BATCH_FATAL_STATUSES.has(err.getStatus())
  );
}

function toParticipantFields(p: RiotParticipant) {
  const { championId, teamId, win, kills, deaths, assists } = p;
  if (
    championId === undefined ||
    teamId === undefined ||
    win === undefined ||
    kills === undefined ||
    deaths === undefined ||
    assists === undefined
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

// "16.12.555.5000" -> "16.12"
function patchOf(gameVersion: string | undefined): string | null {
  return gameVersion ? gameVersion.split('.').slice(0, 2).join('.') : null;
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
  // match not already ingested. A Riot rate limit that can't be waited out, or
  // an auth failure, stops the sync and is rethrown; any other per-match
  // failure is recorded and skipped.
  async syncRecentMatches(
    target: SyncTarget,
    { count = 10, start = 0, startTime, endTime }: SyncOptions = {},
  ): Promise<SyncResult> {
    const routing = this.resolveRouting(target.region);

    const matchIds = await this.riot.getMatchIdsByPuuid(target.puuid, routing, {
      start,
      count,
      startTime,
      endTime,
    });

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

      let written: number | null;
      try {
        written = await this.ingestMatch(matchId, routing);
      } catch (err) {
        this.logger.warn(
          `Stopping sync for ${target.puuid} at match ${matchId}: ${errorMessage(err)}`,
        );
        throw err;
      }

      if (written === null) {
        result.failedMatches++;
      } else {
        if (prior) result.updatedMatches++;
        else result.createdMatches++;
        result.participantsProcessed += written;
      }
    }

    return result;
  }

  // Downloads one match and stores it together with its tracked participants.
  // Returns how many participant rows were written, or null when the match
  // failed and was recorded as FAILED. Batch-fatal Riot errors are rethrown.
  async ingestMatch(matchId: string, routing: string): Promise<number | null> {
    try {
      const data = await this.riot.getMatchById(matchId, routing);
      const { info } = data;

      const matchFields = {
        queueId: info.queueId,
        gameStartAt: new Date(info.gameStartTimestamp),
        durationSec: info.gameDuration,
        patch: patchOf(info.gameVersion),
        raw: data as Prisma.InputJsonValue,
        status: MatchIngestStatus.INGESTED,
        ingestedAt: new Date(),
        lastError: null,
      };

      // The match and its participant rows are written together or not at all.
      return await this.prisma.$transaction(async (tx) => {
        await tx.match.upsert({
          where: { id: matchId },
          create: { id: matchId, ...matchFields },
          update: matchFields,
        });
        return this.upsertTrackedParticipants(tx, matchId, info.participants);
      });
    } catch (err) {
      if (isBatchFatal(err)) throw err;

      const message = errorMessage(err);
      this.logger.warn(`Failed to ingest match ${matchId}: ${message}`);
      await this.recordFailure(matchId, message);
      return null;
    }
  }

  // Tries FAILED matches again, oldest attempt first. The routing comes from
  // the match ID's platform prefix, since there's no account at hand.
  async retryFailedMatches({
    limit,
    maxAttempts,
    minAgeMs,
  }: RetryFailedOptions): Promise<RetryFailedResult> {
    const candidates = await this.prisma.match.findMany({
      where: {
        status: MatchIngestStatus.FAILED,
        ingestAttempts: { lt: maxAttempts },
        updatedAt: { lt: new Date(Date.now() - minAgeMs) },
      },
      select: { id: true },
      orderBy: { updatedAt: 'asc' },
      take: limit,
    });

    const result: RetryFailedResult = { retried: 0, recovered: 0 };
    for (const { id } of candidates) {
      result.retried++;
      const routing = routingForMatchId(id);
      if (!routing) {
        // Counts as an attempt, so it stops being picked eventually.
        await this.recordFailure(id, `Unknown platform for match ${id}`);
        continue;
      }
      if ((await this.ingestMatch(id, routing)) !== null) result.recovered++;
    }
    return result;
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
    participants: RiotParticipant[],
  ): Promise<number> {
    const knownAccounts = await tx.riotAccount.findMany({
      where: { puuid: { in: participants.map((p) => p.puuid) } },
      select: { id: true, puuid: true },
    });
    const accByPuuid = new Map(knownAccounts.map((a) => [a.puuid, a.id]));

    let written = 0;
    for (const p of participants) {
      const riotAccId = accByPuuid.get(p.puuid);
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
      const parsed = riotMatchSchema.safeParse(row?.raw);

      if (!parsed.success) {
        this.logger.warn(`Match ${matchId} has no usable stored payload`);
        return 0;
      }

      return await this.prisma.$transaction((tx) =>
        this.upsertTrackedParticipants(
          tx,
          matchId,
          parsed.data.info.participants,
        ),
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
      data: {
        status: MatchIngestStatus.FAILED,
        lastError,
        ingestAttempts: { increment: 1 },
      },
    });

    if (count === 0) {
      // No row yet, or an INGESTED one: insert, leaving any existing row alone.
      await this.prisma.match.createMany({
        data: [
          {
            id: matchId,
            status: MatchIngestStatus.FAILED,
            lastError,
            ingestAttempts: 1,
          },
        ],
        skipDuplicates: true,
      });
    }
  }
}
