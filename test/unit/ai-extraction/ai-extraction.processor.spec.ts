import { DelayedError, type Job, type Worker } from 'bullmq';
import {
  AiExtractionProcessor,
  startWorker,
} from '../../../src/ai-extraction/ai-extraction.processor';
import type {
  AiExtractionService,
  ExtractionRunResult,
} from '../../../src/ai-extraction/ai-extraction.service';
import { getCorrelationId } from '../../../src/common/correlation/correlation-context';
import { createCapturingLogger } from '../../support/log-capture';
import { testConfig } from '../../support/test-config';

const JOB_ID = '6f1c2b8e-9a4d-4c1e-8b2a-3d5e7f9a1b2c';

function setup(result: ExtractionRunResult) {
  let correlationId: string | undefined;
  const service = {
    process: jest.fn(async () => {
      correlationId = getCorrelationId();
      return result;
    }),
  };
  const processor = new AiExtractionProcessor(
    service as unknown as AiExtractionService,
    testConfig(),
    createCapturingLogger('worker').logger,
  );
  const job = {
    data: { jobId: JOB_ID, correlationId: 'corr-1' },
    moveToDelayed: jest.fn().mockResolvedValue(undefined),
  };
  return { processor, service, job, correlationId: () => correlationId };
}

describe('AiExtractionProcessor', () => {
  it('delegates the job ID to the service inside the job correlation context', async () => {
    const t = setup({ action: 'done' });
    await expect(t.processor.process(t.job as unknown as Job, 'tok')).resolves.toBeUndefined();
    expect(t.service.process).toHaveBeenCalledWith(JOB_ID);
    expect(t.correlationId()).toBe('corr-1');
    expect(t.job.moveToDelayed).not.toHaveBeenCalled();
  });

  it('moves the job to delayed and throws DelayedError when a retry is due', async () => {
    const retryAt = new Date('2026-12-18T10:00:14.000Z');
    const t = setup({ action: 'retry', retryAt });
    await expect(t.processor.process(t.job as unknown as Job, 'tok')).rejects.toBeInstanceOf(
      DelayedError,
    );
    expect(t.job.moveToDelayed).toHaveBeenCalledWith(retryAt.getTime(), 'tok');
  });
});

describe('startWorker', () => {
  it('applies concurrency and the queue-wide limiter, then starts the worker', async () => {
    const worker = { concurrency: 1, opts: {}, run: jest.fn().mockResolvedValue(undefined) };
    startWorker(
      worker as unknown as Worker,
      { concurrency: 2, limiter: { max: 5, duration: 60_000 } },
      jest.fn(),
    );
    expect(worker.concurrency).toBe(2);
    expect(worker.opts).toEqual({ limiter: { max: 5, duration: 60_000 } });
    expect(worker.run).toHaveBeenCalledTimes(1);
  });

  it('reports a worker that stops with an error', async () => {
    const error = new Error('connection lost');
    const worker = { concurrency: 1, opts: {}, run: jest.fn().mockRejectedValue(error) };
    const onError = jest.fn();
    startWorker(
      worker as unknown as Worker,
      { concurrency: 1, limiter: { max: 1, duration: 1 } },
      onError,
    );
    await new Promise(setImmediate);
    expect(onError).toHaveBeenCalledWith(error);
  });
});
