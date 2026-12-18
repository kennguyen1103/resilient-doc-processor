import { DelayedError, type Job } from 'bullmq';
import { getCorrelationId } from '../../../src/common/correlation/correlation-context';
import { VendorSubmissionProcessor } from '../../../src/vendor-submission/vendor-submission.processor';
import type {
  SubmissionRunResult,
  VendorSubmissionService,
} from '../../../src/vendor-submission/vendor-submission.service';
import { createCapturingLogger } from '../../support/log-capture';
import { testConfig } from '../../support/test-config';

const JOB_ID = '6f1c2b8e-9a4d-4c1e-8b2a-3d5e7f9a1b2c';

function setup(result: SubmissionRunResult) {
  let correlationId: string | undefined;
  const service = {
    process: jest.fn(async () => {
      correlationId = getCorrelationId();
      return result;
    }),
  };
  const processor = new VendorSubmissionProcessor(
    service as unknown as VendorSubmissionService,
    testConfig(),
    createCapturingLogger('worker').logger,
  );
  const job = {
    data: { jobId: JOB_ID, correlationId: 'corr-1' },
    moveToDelayed: jest.fn().mockResolvedValue(undefined),
  };
  return { processor, service, job, correlationId: () => correlationId };
}

describe('VendorSubmissionProcessor', () => {
  it('delegates the job ID to the service inside the job correlation context', async () => {
    const t = setup({ action: 'done' });
    await expect(t.processor.process(t.job as unknown as Job, 'tok')).resolves.toBeUndefined();
    expect(t.service.process).toHaveBeenCalledWith(JOB_ID);
    expect(t.correlationId()).toBe('corr-1');
    expect(t.job.moveToDelayed).not.toHaveBeenCalled();
  });

  it('moves the job to delayed and throws DelayedError when a retry is due', async () => {
    const retryAt = new Date('2026-12-18T10:00:04.000Z');
    const t = setup({ action: 'retry', retryAt });
    await expect(t.processor.process(t.job as unknown as Job, 'tok')).rejects.toBeInstanceOf(
      DelayedError,
    );
    expect(t.job.moveToDelayed).toHaveBeenCalledWith(retryAt.getTime(), 'tok');
  });
});
