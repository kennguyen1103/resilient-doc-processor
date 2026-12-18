import { buildQueueOptions } from '../../../src/queue/queue-options';
import { testConfig } from '../../support/test-config';

describe('buildQueueOptions', () => {
  it('connects to Redis from config', () => {
    const options = buildQueueOptions(testConfig({ REDIS_HOST: 'redis', REDIS_PORT: '6380' }));
    expect(options.connection).toEqual({ host: 'redis', port: 6380 });
  });

  it('turns BullMQ auto-retry off and removes finished jobs after 7 days by default', () => {
    expect(buildQueueOptions(testConfig()).defaultJobOptions).toEqual({
      attempts: 1,
      removeOnComplete: { age: 604800 },
      removeOnFail: { age: 604800 },
    });
  });

  it('takes the retention age from QUEUE_JOB_RETENTION_SECONDS', () => {
    const { defaultJobOptions } = buildQueueOptions(
      testConfig({ QUEUE_JOB_RETENTION_SECONDS: '60' }),
    );
    expect(defaultJobOptions?.removeOnComplete).toEqual({ age: 60 });
    expect(defaultJobOptions?.removeOnFail).toEqual({ age: 60 });
  });
});
