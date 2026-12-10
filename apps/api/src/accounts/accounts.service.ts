import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { RiotAccount } from '@repo/db';
import type {
  Account,
  AccountDetails,
  CreatedAccount,
  JobAccepted,
} from '@repo/contracts';
import { PrismaService } from '../prisma/prisma.service';
import { RiotService } from '../riot/riot.service';
import { SyncJobsService } from '../sync-jobs/sync-jobs.service';
import { RetryableHttpException } from '../common/retryable-http.exception';
import type { CreateAccountDto } from './dto/create-account.dto';

// What the other account routes need to know about an account.
export type AccountRef = {
  id: string;
  puuid: string;
  lastSyncedAt: Date | null;
};

function toAccount(row: RiotAccount, profileIconId: number | null): Account {
  return {
    id: row.id,
    puuid: row.puuid,
    gameName: row.gameName,
    tagLine: row.tagLine,
    region: row.region,
    platform: row.platform,
    profileIconId,
    lastSyncedAt: row.lastSyncedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

// Tracked accounts, and the sync jobs that fetch their matches.
@Injectable()
export class AccountsService {
  private readonly logger = new Logger(AccountsService.name);

  constructor(
    private readonly riot: RiotService,
    private readonly prisma: PrismaService,
    private readonly syncJobs: SyncJobsService,
  ) {}

  // Looks the Riot ID up right away (so an unknown name is an immediate 404),
  // saves the account, and queues a sync of its recent matches.
  async lookupAndTrack({
    gameName,
    tagLine,
    region,
  }: CreateAccountDto): Promise<CreatedAccount> {
    const found = await this.riot.getAccountByRiotId(gameName, tagLine, region);

    // Riot's spelling of the name wins over what was typed.
    const names = { gameName: found.gameName, tagLine: found.tagLine, region };
    const saved = await this.prisma.riotAccount.upsert({
      where: { puuid: found.puuid },
      create: { puuid: found.puuid, ...names },
      update: names,
    });

    // Failing to queue the sync shouldn't fail the lookup: the account is
    // saved, and the dashboard's Sync button can retry.
    let syncJobId: string | null = null;
    try {
      ({ jobId: syncJobId } = await this.syncJobs.requestSync(
        saved.id,
        saved.lastSyncedAt,
      ));
    } catch (err) {
      this.logger.error(
        `Could not queue a sync for account ${saved.id}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }

    return { ...(await this.toAccount(saved)), syncJobId };
  }

  // The account plus the sync queued or running for it, so the dashboard can
  // follow a sync that is already under way.
  async getAccount(id: string): Promise<AccountDetails> {
    const row = await this.prisma.riotAccount.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('Account not found');

    const [account, activeSyncJobId] = await Promise.all([
      this.toAccount(row),
      this.syncJobs.activeSyncJobId(id),
    ]);
    return { ...account, activeSyncJobId };
  }

  // The tracked account with this Riot ID, compared without regard to case,
  // as Riot does. Reads the database only. If a renamed player's old name was
  // taken by someone else, both rows may match until one is looked up again;
  // the more recently updated one wins.
  async findByRiotId(
    gameName: string,
    tagLine: string,
  ): Promise<AccountDetails> {
    const row = await this.prisma.riotAccount.findFirst({
      where: {
        gameName: { equals: gameName, mode: 'insensitive' },
        tagLine: { equals: tagLine, mode: 'insensitive' },
      },
      orderBy: { updatedAt: 'desc' },
    });
    if (!row) throw new NotFoundException('Account not found');

    const [account, activeSyncJobId] = await Promise.all([
      this.toAccount(row),
      this.syncJobs.activeSyncJobId(row.id),
    ]);
    return { ...account, activeSyncJobId };
  }

  // The accounts with these IDs, in the order given. Unknown IDs are left
  // out rather than failing the request: a browser may remember accounts
  // that no longer exist.
  async findMany(ids: string[]): Promise<Account[]> {
    const rows = await this.prisma.riotAccount.findMany({
      where: { id: { in: ids } },
    });
    const byId = new Map(rows.map((row) => [row.id, row]));
    const found = ids.flatMap((id) => {
      const row = byId.get(id);
      return row ? [row] : [];
    });
    return Promise.all(found.map((row) => this.toAccount(row)));
  }

  // The account as the API returns it, with its profile icon.
  private async toAccount(row: RiotAccount): Promise<Account> {
    return toAccount(row, await this.profileIcon(row.puuid));
  }

  // The icon from the player's newest stored game that has one, so it
  // follows them when they change it and play again. Served by the
  // (puuid, gameStartAt) index.
  private async profileIcon(puuid: string): Promise<number | null> {
    const newest = await this.prisma.matchParticipant.findFirst({
      where: { puuid, profileIconId: { not: null } },
      orderBy: [{ gameStartAt: 'desc' }, { matchId: 'desc' }],
      select: { profileIconId: true },
    });
    return newest?.profileIconId ?? null;
  }

  async findOrThrow(id: string): Promise<AccountRef> {
    const account = await this.prisma.riotAccount.findUnique({
      where: { id },
      select: { id: true, puuid: true, lastSyncedAt: true },
    });
    if (!account) throw new NotFoundException('Account not found');
    return account;
  }

  // Queues a sync of the account's newest matches, or returns the one already
  // queued or running. Refused with a Retry-After during the cooldown.
  async requestSync(id: string): Promise<JobAccepted> {
    const account = await this.findOrThrow(id);
    const request = await this.syncJobs.requestSync(
      account.id,
      account.lastSyncedAt,
    );

    if (request.jobId === null) {
      const ago = Math.floor(request.sinceLastSyncMs / 1000);
      const wait = Math.ceil(request.retryAfterMs / 1000);
      throw new RetryableHttpException(
        `Synced ${ago}s ago; try again in ${wait}s`,
        request.retryAfterMs,
      );
    }
    return { jobId: request.jobId };
  }

  // Queues a fetch of up to `count` games played before `before` (newest
  // games when absent).
  async loadMore(
    id: string,
    count: number,
    before: Date | undefined,
  ): Promise<JobAccepted> {
    await this.findOrThrow(id);
    const jobId = await this.syncJobs.enqueueBackfill(
      id,
      count,
      before ? Math.floor(before.getTime() / 1000) : null,
    );
    return { jobId };
  }
}
