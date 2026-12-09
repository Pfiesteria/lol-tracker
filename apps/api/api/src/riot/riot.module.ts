import { Module } from '@nestjs/common';
import { HttpModule } from '@nestjs/axios';
import { RiotService } from './riot.service';

// Axios has no timeout by default, so a hung Riot request would hang the API request too.
const RIOT_HTTP_TIMEOUT_MS = 10_000;

@Module({
  imports: [HttpModule.register({ timeout: RIOT_HTTP_TIMEOUT_MS })],
  providers: [RiotService],
  exports: [RiotService],
})
export class RiotModule {}
