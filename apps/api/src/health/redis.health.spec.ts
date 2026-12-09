import { HealthIndicatorService } from '@nestjs/terminus';
import type { SyncJobsService } from '../sync-jobs/sync-jobs.service';
import { RedisHealthIndicator } from './redis.health';

describe('RedisHealthIndicator', () => {
  const indicatorFor = (ping: () => Promise<void>) =>
    new RedisHealthIndicator(new HealthIndicatorService(), {
      ping,
    } as unknown as SyncJobsService);

  afterEach(() => jest.useRealTimers());

  it('is up when Redis answers', async () => {
    const indicator = indicatorFor(() => Promise.resolve());

    await expect(indicator.pingCheck('redis', 1000)).resolves.toEqual({
      redis: { status: 'up' },
    });
  });

  it('is down, with the reason, when the round trip fails', async () => {
    const indicator = indicatorFor(() =>
      Promise.reject(new Error('NOAUTH Authentication required.')),
    );

    await expect(indicator.pingCheck('redis', 1000)).resolves.toEqual({
      redis: { status: 'down', message: 'NOAUTH Authentication required.' },
    });
  });

  it('is down when Redis does not answer in time', async () => {
    jest.useFakeTimers();
    // A disconnected BullMQ client holds the command instead of failing it.
    const indicator = indicatorFor(() => new Promise<void>(() => {}));

    const result = indicator.pingCheck('redis', 1000);
    await jest.advanceTimersByTimeAsync(1000);

    await expect(result).resolves.toEqual({
      redis: { status: 'down', message: 'No answer within 1000ms' },
    });
  });
});
