import { extractionQueueJobId, submissionQueueJobId } from '../../../src/queue/queue-names';

describe('queue job IDs', () => {
  const id = '11111111-1111-4111-8111-111111111111';

  it('are the plain job ID in round 0, so a repeated enqueue adds nothing', () => {
    expect(extractionQueueJobId(id)).toBe(`extract-${id}`);
    expect(submissionQueueJobId(id, 0)).toBe(`submit-${id}`);
  });

  it('include the manual retry round above 0 (T18)', () => {
    expect(extractionQueueJobId(id, 1)).toBe(`extract-${id}-r1`);
    expect(submissionQueueJobId(id, 12)).toBe(`submit-${id}-r12`);
  });
});
