import {
  canTransition,
  JOB_STATUS_TRANSITIONS,
  JOB_STATUSES,
  statusesAllowedBefore,
} from '../../../src/document-jobs/job-status';

describe('job status transitions', () => {
  it('defines transitions for every status', () => {
    expect(Object.keys(JOB_STATUS_TRANSITIONS).sort()).toEqual([...JOB_STATUSES].sort());
  });

  it.each([
    ['EXTRACTING', ['RECEIVED', 'EXTRACTING']],
    ['EXTRACTED', ['EXTRACTING', 'FAILED']],
    ['SUBMITTING', ['EXTRACTED', 'SUBMITTING']],
    ['COMPLETED', ['SUBMITTING']],
    ['FAILED', ['RECEIVED', 'EXTRACTING', 'EXTRACTED', 'SUBMITTING']],
    ['RECEIVED', ['FAILED']],
  ] as const)('a job can move to %s from %p', (to, from) => {
    expect(statusesAllowedBefore(to)).toEqual(from);
  });

  it('treats COMPLETED as terminal', () => {
    for (const to of JOB_STATUSES) expect(canTransition('COMPLETED', to)).toBe(false);
  });

  it('lets a FAILED job go back only through the manual retry targets', () => {
    expect(JOB_STATUS_TRANSITIONS.FAILED).toEqual(['RECEIVED', 'EXTRACTED']);
  });

  it('does not skip stages', () => {
    expect(canTransition('RECEIVED', 'EXTRACTED')).toBe(false);
    expect(canTransition('EXTRACTED', 'COMPLETED')).toBe(false);
  });
});
