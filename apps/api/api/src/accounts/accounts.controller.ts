import {
  Body,
  Controller,
  Post,
  Get,
  HttpCode,
  HttpStatus,
  Query,
  Param,
} from '@nestjs/common';
import { ApiBody, ApiTags } from '@nestjs/swagger';
import { SkipThrottle, Throttle } from '@nestjs/throttler';
import type {
  AccountDetails,
  AccountStats,
  ChampionsResponse,
  CreatedAccount,
  JobAccepted,
  JobStatus,
  MatchesPage,
} from '@repo/contracts';
import {
  CreateAccountDto,
  LookupAccountQueryDto,
} from './dto/create-account.dto';
import {
  DEFAULT_PAGE_SIZE,
  LoadMoreMatchesQueryDto,
  MatchesQueryDto,
} from './dto/matches-query.dto';
import { AccountsService } from './accounts.service';
import { StatsService } from '../stats/stats.service';
import { MatchesService } from '../matches/matches.service';
import { SyncJobsService } from '../sync-jobs/sync-jobs.service';

// Routes that cost Riot API calls get a tighter budget than the global one.
// Every request reaches the API from the Next.js server, so these are shared
// across all users rather than per client.
const RIOT_ROUTE_THROTTLE = { default: { limit: 30, ttl: 60_000 } };

@ApiTags('accounts')
@Controller('accounts')
export class AccountsController {
  constructor(
    private readonly accounts: AccountsService,
    private readonly stats: StatsService,
    private readonly matches: MatchesService,
    private readonly syncJobs: SyncJobsService,
  ) {}

  // Looks the Riot ID up, saves the account and queues a sync of its recent
  // matches. The client follows the sync with `syncJobId`.
  @Post()
  @Throttle(RIOT_ROUTE_THROTTLE)
  @ApiBody({ type: CreateAccountDto })
  createAccount(@Body() body: CreateAccountDto): Promise<CreatedAccount> {
    return this.accounts.lookupAndTrack(body);
  }

  // Queues a sync of the account's newest matches and returns its job ID.
  // If one is already queued or running, that job is returned instead.
  @Post(':id/sync')
  @HttpCode(HttpStatus.ACCEPTED)
  @Throttle(RIOT_ROUTE_THROTTLE)
  syncAccount(@Param('id') id: string): Promise<JobAccepted> {
    return this.accounts.requestSync(id);
  }

  // Status of one of the account's sync jobs, for clients to poll.
  @Get(':id/jobs/:jobId')
  @SkipThrottle()
  getJob(
    @Param('id') id: string,
    @Param('jobId') jobId: string,
  ): Promise<JobStatus> {
    return this.syncJobs.getStatus(id, jobId);
  }

  // A tracked account by Riot ID, without calling Riot; 404 when nobody
  // has tracked it yet. Declared before `:id` so "lookup" isn't taken for an
  // account ID.
  @Get('lookup')
  lookupAccount(
    @Query() { gameName, tagLine }: LookupAccountQueryDto,
  ): Promise<AccountDetails> {
    return this.accounts.findByRiotId(gameName, tagLine);
  }

  @Get(':id')
  getAccount(@Param('id') id: string): Promise<AccountDetails> {
    return this.accounts.getAccount(id);
  }

  @Get(':id/stats')
  async getStats(@Param('id') id: string): Promise<AccountStats> {
    return this.stats.summary(await this.accounts.findOrThrow(id));
  }

  @Get(':id/champions')
  async getChampionStats(@Param('id') id: string): Promise<ChampionsResponse> {
    return this.stats.champions(await this.accounts.findOrThrow(id));
  }

  // A page of the account's stored games, newest first, each with the
  // player's own numbers. `before` limits it to games that started earlier.
  @Get(':id/matches')
  async getRecentMatches(
    @Param('id') id: string,
    @Query() query: MatchesQueryDto,
  ): Promise<MatchesPage> {
    return this.matches.page(await this.accounts.findOrThrow(id), {
      limit: query.limit ?? DEFAULT_PAGE_SIZE,
      offset: query.offset ?? 0,
      before: query.before ? new Date(query.before) : undefined,
    });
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
  loadMoreMatches(
    @Param('id') id: string,
    @Query() query: LoadMoreMatchesQueryDto,
  ): Promise<JobAccepted> {
    return this.accounts.loadMore(
      id,
      query.limit ?? DEFAULT_PAGE_SIZE,
      query.before ? new Date(query.before) : undefined,
    );
  }
}
