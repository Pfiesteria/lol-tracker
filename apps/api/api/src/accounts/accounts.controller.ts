import {
  Body,
  Controller,
  Post,
  Get,
  HttpCode,
  HttpStatus,
  Query,
  Param,
  NotFoundException,
  Logger,
} from '@nestjs/common';
import { ApiBody, ApiTags } from '@nestjs/swagger';
import { SkipThrottle, Throttle } from '@nestjs/throttler';
import { PrismaService } from '../prisma/prisma.service';
import { CreateAccountDto } from './dto/create-account.dto';
import {
  DEFAULT_PAGE_SIZE,
  LoadMoreMatchesQueryDto,
  MatchesQueryDto,
} from './dto/matches-query.dto';
import { RiotService } from '../riot/riot.service';
import { SyncJobsService } from '../sync-jobs/sync-jobs.service';
import { RetryableHttpException } from '../common/retryable-http.exception';

// Routes that cost Riot API calls get a tighter budget than the global one.
// Every request reaches the API from the Next.js server, so these are shared
// across all users rather than per client.
const RIOT_ROUTE_THROTTLE = { default: { limit: 30, ttl: 60_000 } };

@ApiTags('accounts')
@Controller('accounts')
export class AccountsController {
  private readonly logger = new Logger(AccountsController.name);

  constructor(
    private readonly riot: RiotService,
    private readonly prisma: PrismaService,
    private readonly syncJobs: SyncJobsService,
  ) {}

  // Looks the Riot ID up right away (so an unknown name is an immediate 404),
  // saves the account, and queues a sync of its recent matches. The client
  // follows the sync with `syncJobId`, which is null when the account synced
  // moments ago or the queue was unavailable.
  @Post()
  @Throttle(RIOT_ROUTE_THROTTLE)
  @ApiBody({ type: CreateAccountDto })
  async createAccount(@Body() body: CreateAccountDto) {
    const account = await this.riot.getAccountByRiotId(
      body.gameName,
      body.tagLine,
      body.region,
    );

    // Persist the account, updating the existing record if it already exists.
    const saved = await this.prisma.riotAccount.upsert({
      where: { puuid: account.puuid },
      create: {
        puuid: account.puuid,
        gameName: account.gameName,
        tagLine: account.tagLine,
        region: body.region,
      },
      update: {
        gameName: account.gameName,
        tagLine: account.tagLine,
        region: body.region,
      },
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

    return { ...saved, syncJobId };
  }

  // Queues a sync of the account's newest matches and returns its job ID.
  // If one is already queued or running, that job is returned instead.
  @Post(':id/sync')
  @HttpCode(HttpStatus.ACCEPTED)
  @Throttle(RIOT_ROUTE_THROTTLE)
  async syncAccount(@Param('id') id: string) {
    const account = await this.prisma.riotAccount.findUnique({
      where: { id },
      select: { id: true, lastSyncedAt: true },
    });

    if (!account) throw new NotFoundException('Account not found');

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

  // Status of one of the account's sync jobs, for clients to poll.
  @Get(':id/jobs/:jobId')
  @SkipThrottle()
  async getJob(@Param('id') id: string, @Param('jobId') jobId: string) {
    return this.syncJobs.getStatus(id, jobId);
  }

  @Get(':id')
  async getAccount(@Param('id') id: string) {
    const account = await this.prisma.riotAccount.findUnique({
      where: { id },
      select: {
        id: true,
        puuid: true,
        gameName: true,
        tagLine: true,
        region: true,
        lastSyncedAt: true,
        createdAt: true,
        updatedAt: true,
      },
    });

    if (!account) throw new NotFoundException('Account not found');

    // Lets the dashboard pick up a sync that is already running.
    const activeSyncJobId = await this.syncJobs.activeSyncJobId(id);

    return { ...account, activeSyncJobId };
  }

  @Get(':id/stats')
  async getStats(@Param('id') id: string) {
    const account = await this.prisma.riotAccount.findUnique({
      where: { id },
      select: { id: true },
    });

    if (!account) throw new NotFoundException('Account not found');

    const rows = await this.prisma.matchParticipant.findMany({
      where: { riotAccId: id },
      select: { win: true, kills: true, deaths: true, assists: true },
    });

    const totalGames = rows.length;
    const wins = rows.filter((r) => r.win).length;
    const losses = totalGames - wins;

    const kills = rows.reduce((sum, r) => sum + r.kills, 0);
    const deaths = rows.reduce((sum, r) => sum + r.deaths, 0);
    const assists = rows.reduce((sum, r) => sum + r.assists, 0);

    const avgKills = totalGames ? kills / totalGames : 0;
    const avgDeaths = totalGames ? deaths / totalGames : 0;
    const avgAssists = totalGames ? assists / totalGames : 0;

    const winRate = totalGames ? wins / totalGames : 0;

    const round = (n: number) => Math.round(n * 100) / 100;

    return {
      accountId: id,
      totalGames,
      wins,
      losses,
      winRatePercent: totalGames ? round(winRate * 100) : 0,
      averages: {
        kills: round(avgKills),
        deaths: round(avgDeaths),
        assists: round(avgAssists),
        kda: round(
          avgDeaths === 0
            ? avgKills + avgAssists
            : (avgKills + avgAssists) / avgDeaths,
        ),
      },
    };
  }

  @Get(':id/champions')
  async getChampionStats(@Param('id') id: string) {
    const account = await this.prisma.riotAccount.findUnique({
      where: { id },
      select: { id: true },
    });

    if (!account) throw new NotFoundException('Account not found');

    const rows = await this.prisma.matchParticipant.findMany({
      where: { riotAccId: id },
      select: { championId: true, win: true },
    });

    const byChamp = new Map<number, { games: number; wins: number }>();

    for (const r of rows) {
      const cur = byChamp.get(r.championId) ?? { games: 0, wins: 0 };
      cur.games += 1;
      if (r.win) cur.wins += 1;
      byChamp.set(r.championId, cur);
    }
    const results = Array.from(byChamp.entries())
      .map(([championId, v]) => ({
        championId,
        games: v.games,
        wins: v.wins,
        losses: v.games - v.wins,
        winRatePercent: v.games
          ? Math.round((v.wins / v.games) * 10000) / 100
          : 0,
      }))
      .sort((a, b) => b.games - a.games);

    return {
      accountId: id,
      champions: results,
    };
  }

  // Reads a page of an account's matches from the database, newest first.
  // `before` limits it to matches that started before that time.
  private async readMatchesPage(
    id: string,
    { take, skip = 0, before }: { take: number; skip?: number; before?: Date },
  ) {
    const rows = await this.prisma.matchParticipant.findMany({
      where: {
        riotAccId: id,
        ...(before ? { match: { gameStartAt: { lt: before } } } : {}),
      },
      select: {
        matchId: true,
        championId: true,
        win: true,
        kills: true,
        deaths: true,
        assists: true,
        lane: true,
        role: true,
        match: {
          select: {
            queueId: true,
            gameStartAt: true,
            durationSec: true,
            patch: true,
          },
        },
      },
      orderBy: {
        match: {
          gameStartAt: 'desc',
        },
      },
      take,
      skip,
    });

    return rows.map((r) => ({
      matchId: r.matchId,
      championId: r.championId,
      win: r.win,
      kills: r.kills,
      deaths: r.deaths,
      assists: r.assists,
      lane: r.lane,
      role: r.role,
      queueId: r.match.queueId,
      gameStartAt: r.match.gameStartAt?.toISOString() ?? null,
      durationSec: r.match.durationSec,
      patch: r.match.patch,
    }));
  }

  @Get(':id/matches')
  async getRecentMatches(
    @Param('id') id: string,
    @Query() query: MatchesQueryDto,
  ) {
    const account = await this.prisma.riotAccount.findUnique({
      where: { id },
      select: { id: true },
    });

    if (!account) throw new NotFoundException('Account not found');

    const [total, matches] = await Promise.all([
      this.prisma.matchParticipant.count({ where: { riotAccId: id } }),
      this.readMatchesPage(id, {
        take: query.limit ?? DEFAULT_PAGE_SIZE,
        skip: query.offset ?? 0,
        before: query.before ? new Date(query.before) : undefined,
      }),
    ]);

    return { accountId: id, total, matches };
  }

  // Gets detailed per-game stats for the tracked player in a single match,
  // read from the stored raw Riot response.
  @Get(':id/matches/:matchId/details')
  async getMatchDetails(
    @Param('id') id: string,
    @Param('matchId') matchId: string,
  ) {
    const account = await this.prisma.riotAccount.findUnique({
      where: { id },
      select: { puuid: true },
    });

    if (!account) throw new NotFoundException('Account not found');

    const match = await this.prisma.match.findUnique({
      where: { id: matchId },
      select: { raw: true },
    });

    if (!match || !match.raw) {
      throw new NotFoundException('Match details not available');
    }

    const raw = match.raw as {
      info?: { participants?: Array<Record<string, unknown>> };
    };
    const participants = raw.info?.participants ?? [];
    const p = participants.find((x) => x.puuid === account.puuid);

    if (!p) throw new NotFoundException('Player not found in match');

    const num = (v: unknown) => Number(v ?? 0);

    return {
      matchId,
      champLevel: num(p.champLevel),
      cs: num(p.totalMinionsKilled) + num(p.neutralMinionsKilled),
      goldEarned: num(p.goldEarned),
      damageDealtToChampions: num(p.totalDamageDealtToChampions),
      damageTaken: num(p.totalDamageTaken),
      items: [
        num(p.item0),
        num(p.item1),
        num(p.item2),
        num(p.item3),
        num(p.item4),
        num(p.item5),
        num(p.item6),
      ],
    };
  }

  // Queues a fetch of the `limit` matches played before the `before` cursor
  // (the gameStartAt of the oldest match the client has). Riot is asked for
  // the IDs in that window, so gaps in what the database holds (e.g. games
  // played between syncs) are filled; stored matches aren't downloaded again.
  // When the job completes, the client reads the page with
  // `GET :id/matches?before=`; a result with `matchCountFetched === limit`
  // means there is likely more history to load.
  @Post(':id/matches/load-more')
  @HttpCode(HttpStatus.ACCEPTED)
  @Throttle(RIOT_ROUTE_THROTTLE)
  async loadMoreMatches(
    @Param('id') id: string,
    @Query() query: LoadMoreMatchesQueryDto,
  ) {
    const account = await this.prisma.riotAccount.findUnique({
      where: { id },
      select: { id: true },
    });

    if (!account) throw new NotFoundException('Account not found');

    const jobId = await this.syncJobs.enqueueBackfill(
      id,
      query.limit ?? DEFAULT_PAGE_SIZE,
      query.before ? Math.floor(new Date(query.before).getTime() / 1000) : null,
    );

    return { jobId };
  }
}
