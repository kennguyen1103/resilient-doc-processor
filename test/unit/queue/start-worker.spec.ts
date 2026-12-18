import type { Worker } from 'bullmq';
import { startWorker } from '../../../src/queue/start-worker';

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

  it('leaves the limiter unset when none is given', async () => {
    const worker = { concurrency: 1, opts: {}, run: jest.fn().mockResolvedValue(undefined) };
    startWorker(worker as unknown as Worker, { concurrency: 3 }, jest.fn());
    expect(worker.concurrency).toBe(3);
    expect(worker.opts).toEqual({});
    expect(worker.run).toHaveBeenCalledTimes(1);
  });

  it('reports a worker that stops with an error', async () => {
    const error = new Error('connection lost');
    const worker = { concurrency: 1, opts: {}, run: jest.fn().mockRejectedValue(error) };
    const onError = jest.fn();
    startWorker(worker as unknown as Worker, { concurrency: 1 }, onError);
    await new Promise(setImmediate);
    expect(onError).toHaveBeenCalledWith(error);
  });
});
