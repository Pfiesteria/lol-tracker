import { Controller, Get, Param } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { MatchDetail } from '@repo/contracts';
import { MatchesService } from './matches.service';

@ApiTags('matches')
@Controller('matches')
export class MatchesController {
  constructor(private readonly matches: MatchesService) {}

  // A stored match with every player, grouped into teams.
  @Get(':matchId')
  getMatch(@Param('matchId') matchId: string): Promise<MatchDetail> {
    return this.matches.getMatch(matchId);
  }
}
