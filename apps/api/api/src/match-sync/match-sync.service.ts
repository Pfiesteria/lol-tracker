import { HttpException, HttpStatus, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MatchIngestStatus } from '@repo/db';
import type { Prisma } from '@repo/db';
import type { SyncResult } from '@repo/contracts';
import { PrismaService } from '../prisma/prisma.service';
import { isRegionalRoute, RiotService } from '../riot/riot.service';
import { routingForMatchId } from '../riot/platforms';
import { riotMatchSchema } from '../riot/riot.schemas';
import type { RiotMatch } from '../riot/riot.schemas';
import { PARSER_VERSION, parseMatch } from './match-parser';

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

export type RetryFailedOptions = {
  // Most matches to retry in one run.
  limit: number;
  // Matches that have failed this many times are left alone.
  maxAttempts: number;
  // Only retry matches whose last attempt is at least this old.
  minAgeMs: number;
};

export type RetryFailedResult = { retried: number; recovered: number };

export type ReparseResult = { reparsed: number; failed: number };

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
    };

    if (matchIds.length === 0) return result;

    // One lookup for every match we already hold, instead of one per match.
    const known = await this.prisma.match.findMany({
      where: { id: { in: matchIds } },
      select: { id: true, status: true },
    });
    const statusById = new Map(known.map((m) => [m.id, m.status]));

    for (const matchId of matchIds) {
      const status = statusById.get(matchId);

      // A finished match never changes, and every player in it is stored, so
      // an ingested match is not downloaded again.
      if (status === MatchIngestStatus.INGESTED) {
        result.skippedMatches++;
        continue;
      }

      let stored: boolean;
      try {
        stored = await this.ingestMatch(matchId, routing);
      } catch (err) {
        this.logger.warn(
          `Stopping sync for ${target.puuid} at match ${matchId}: ${errorMessage(err)}`,
        );
        throw err;
      }

      if (!stored) result.failedMatches++;
      else if (status) result.updatedMatches++;
      else result.createdMatches++;
    }

    return result;
  }

  // Downloads one match and stores it with all its players. Returns false
  // when the match failed and was recorded as FAILED. Batch-fatal Riot errors
  // are rethrown.
  async ingestMatch(matchId: string, routing: string): Promise<boolean> {
    try {
      const data = await this.riot.getMatchById(matchId, routing);
      await this.store(matchId, data);
      return true;
    } catch (err) {
      if (isBatchFatal(err)) throw err;

      const message = errorMessage(err);
      this.logger.warn(`Failed to ingest match ${matchId}: ${message}`);
      await this.recordFailure(matchId, message);
      return false;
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
      if (await this.ingestMatch(id, routing)) result.recovered++;
    }
    return result;
  }

  // Rebuilds up to `limit` ingested matches whose columns came from an older
  // parser, from their stored payload, without calling Riot. A payload that
  // no longer parses marks its match FAILED, so the retry job downloads it
  // again. Every match handled leaves the outdated set, so calling this
  // until it handles nothing terminates.
  async reparseOutdated(limit: number): Promise<ReparseResult> {
    const outdated = await this.prisma.match.findMany({
      where: {
        status: MatchIngestStatus.INGESTED,
        parseVersion: { lt: PARSER_VERSION },
      },
      select: { id: true, raw: true },
      orderBy: { id: 'asc' },
      take: limit,
    });

    const result: ReparseResult = { reparsed: 0, failed: 0 };
    for (const { id, raw } of outdated) {
      try {
        const parsed = riotMatchSchema.safeParse(raw);
        if (!parsed.success) {
          throw new Error('Stored payload is not a valid match');
        }
        await this.store(id, parsed.data);
        result.reparsed++;
      } catch (err) {
        const message = `Could not rebuild from stored payload: ${errorMessage(err)}`;
        this.logger.warn(`Match ${id}: ${message}`);
        await this.prisma.$transaction([
          this.prisma.matchParticipant.deleteMany({ where: { matchId: id } }),
          this.prisma.match.update({
            where: { id },
            data: { status: MatchIngestStatus.FAILED, lastError: message },
          }),
        ]);
        result.failed++;
      }
    }
    return result;
  }

  // Writes a match and all its players from a Riot payload, replacing what
  // was stored before. Throws MalformedMatchError for an unusable payload.
  private async store(matchId: string, data: RiotMatch): Promise<void> {
    const { match, participants } = parseMatch(matchId, data);

    const fields = {
      ...match,
      raw: data as Prisma.InputJsonValue,
      parseVersion: PARSER_VERSION,
      status: MatchIngestStatus.INGESTED,
      ingestedAt: new Date(),
      lastError: null,
    };

    // The match and its players are written together or not at all.
    await this.prisma.$transaction(async (tx) => {
      await tx.match.upsert({
        where: { id: matchId },
        create: { id: matchId, ...fields },
        update: fields,
      });
      await tx.matchParticipant.deleteMany({ where: { matchId } });
      await tx.matchParticipant.createMany({ data: participants });
    });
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
