import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, NotFoundException } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types';
import { MatchesController } from './matches.controller';
import { MatchesService } from './matches.service';

describe('MatchesController', () => {
  let app: INestApplication<App>;
  let matches: { getMatch: jest.Mock };

  beforeEach(async () => {
    matches = { getMatch: jest.fn() };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [MatchesController],
      providers: [{ provide: MatchesService, useValue: matches }],
    }).compile();

    app = module.createNestApplication();
    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  it('serves a stored match', async () => {
    matches.getMatch.mockResolvedValue({ matchId: 'NA1_1', teams: [] });

    const res = await request(app.getHttpServer())
      .get('/matches/NA1_1')
      .expect(200);

    expect(res.body).toEqual({ matchId: 'NA1_1', teams: [] });
    expect(matches.getMatch).toHaveBeenCalledWith('NA1_1');
  });

  it('answers 404 for a match it does not hold', async () => {
    matches.getMatch.mockRejectedValue(
      new NotFoundException('Match not found'),
    );

    await request(app.getHttpServer()).get('/matches/NA1_2').expect(404);
  });
});
