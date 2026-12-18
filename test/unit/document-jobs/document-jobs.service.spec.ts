import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getQueueToken } from '@nestjs/bullmq';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { QueryFailedError } from 'typeorm';
import { runWithCorrelationId } from '../../../src/common/correlation/correlation-context';
import { AppError } from '../../../src/common/errors/app-error';
import { LOGGER } from '../../../src/common/logging/logger';
import { AppConfig } from '../../../src/config/app-config';
import {
  type CreateJobInput,
  DocumentJobsService,
} from '../../../src/document-jobs/document-jobs.service';
import { DocumentJob } from '../../../src/document-jobs/entities/document-job.entity';
import { EXTRACTION_QUEUE } from '../../../src/queue/queue-names';
import { StorageService } from '../../../src/storage/storage.service';
import { createCapturingLogger } from '../../support/log-capture';
import { testConfig } from '../../support/test-config';

function existingJob(overrides: Partial<DocumentJob> = {}): DocumentJob {
  return Object.assign(new DocumentJob(), {
    id: '11111111-1111-4111-8111-111111111111',
    status: 'EXTRACTING',
    ...overrides,
  });
}

function duplicateEntryError(): QueryFailedError {
  return new QueryFailedError(
    'INSERT ...',
    [],
    Object.assign(new Error('dup'), { code: 'ER_DUP_ENTRY' }),
  );
}

describe('DocumentJobsService.createJob', () => {
  let root: string;
  let service: DocumentJobsService;
  let capture: ReturnType<typeof createCapturingLogger>;
  const repo = {
    findOneBy: jest.fn(),
    insert: jest.fn(),
    update: jest.fn(),
    create: jest.fn((values: Partial<DocumentJob>) => Object.assign(new DocumentJob(), values)),
  };
  const queue = { add: jest.fn() };

  const input = (overrides: Partial<CreateJobInput> = {}): CreateJobInput => ({
    content: Buffer.from('%PDF-1.7 test document'),
    originalName: 'invoice.pdf',
    fileType: { mimeType: 'application/pdf', extension: 'pdf' },
    ...overrides,
  });
  const storedFiles = (): Promise<string[]> => readdir(join(root, 'uploads')).catch(() => []);

  beforeEach(async () => {
    jest.clearAllMocks();
    repo.findOneBy.mockResolvedValue(null);
    repo.insert.mockResolvedValue({});
    repo.update.mockResolvedValue({ affected: 1 });
    queue.add.mockResolvedValue({ id: 'queued' });
    root = await mkdtemp(join(tmpdir(), 'jobs-spec-'));
    capture = createCapturingLogger('api');

    const moduleRef = await Test.createTestingModule({
      providers: [
        DocumentJobsService,
        StorageService,
        {
          provide: AppConfig,
          useValue: testConfig({ UPLOAD_DIR: join(root, 'uploads'), ENQUEUE_TIMEOUT_MS: '50' }),
        },
        { provide: getRepositoryToken(DocumentJob), useValue: repo },
        { provide: getQueueToken(EXTRACTION_QUEUE), useValue: queue },
        { provide: LOGGER, useValue: capture.logger },
      ],
    }).compile();
    service = moduleRef.get(DocumentJobsService);
  });

  afterEach(() => rm(root, { recursive: true, force: true }));

  it('stores the file, inserts the job as RECEIVED, then enqueues extract-<jobId>', async () => {
    const { job, replayed } = await runWithCorrelationId('req-1', () =>
      service.createJob(input({ idempotencyKey: 'key-1', originalName: '../../x/invoice.pdf' })),
    );

    expect(replayed).toBe(false);
    expect(job.status).toBe('RECEIVED');
    expect(repo.insert).toHaveBeenCalledWith(
      expect.objectContaining({
        id: job.id,
        status: 'RECEIVED',
        originalFilename: 'invoice.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 22,
        idempotencyKey: 'key-1',
        checksum: expect.stringMatching(/^[0-9a-f]{64}$/),
        storagePath: expect.stringMatching(/\.pdf$/),
      }),
    );
    expect(await storedFiles()).toEqual([job.storagePath]);
    expect(queue.add).toHaveBeenCalledWith(
      'extract',
      { jobId: job.id, correlationId: 'req-1' },
      { jobId: `extract-${job.id}` },
    );
    expect(repo.insert.mock.invocationCallOrder[0]).toBeLessThan(
      queue.add.mock.invocationCallOrder[0],
    );
  });

  it('uses the SHA-256 of the content as the checksum', async () => {
    await service.createJob(input({ content: Buffer.from('abc') }));
    expect(repo.insert).toHaveBeenCalledWith(
      expect.objectContaining({
        checksum: 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
      }),
    );
  });

  it('stores a null idempotency key when none is given', async () => {
    await service.createJob(input());
    expect(repo.insert).toHaveBeenCalledWith(expect.objectContaining({ idempotencyKey: null }));
  });

  it('returns the job with the same Idempotency-Key without storing or enqueueing', async () => {
    const existing = existingJob();
    repo.findOneBy.mockImplementation(async (where: object) =>
      'idempotencyKey' in where ? existing : null,
    );

    const result = await service.createJob(input({ idempotencyKey: 'key-1' }));

    expect(result).toEqual({ job: existing, replayed: true });
    expect(repo.findOneBy).toHaveBeenCalledWith({ idempotencyKey: 'key-1' });
    expect(repo.insert).not.toHaveBeenCalled();
    expect(queue.add).not.toHaveBeenCalled();
    expect(await storedFiles()).toEqual([]);
  });

  it('returns the job with the same checksum, even a FAILED one', async () => {
    const existing = existingJob({ status: 'FAILED', errorCode: 'QUEUE_UNAVAILABLE' });
    repo.findOneBy.mockImplementation(async (where: object) =>
      'checksum' in where ? existing : null,
    );

    const result = await service.createJob(input({ idempotencyKey: 'other-key' }));

    expect(result).toEqual({ job: existing, replayed: true });
    expect(repo.insert).not.toHaveBeenCalled();
    expect(queue.add).not.toHaveBeenCalled();
    expect(await storedFiles()).toEqual([]);
    const line = capture.lines.find((l) => l.msg === 'existing document job returned');
    expect(line).toMatchObject({ jobId: existing.id, matchedBy: 'checksum' });
    expect(capture.raw()).not.toContain('invoice.pdf');
  });

  it('returns the winner of a concurrent insert and removes its own file', async () => {
    const winner = existingJob({ status: 'RECEIVED' });
    repo.findOneBy.mockResolvedValueOnce(null).mockResolvedValueOnce(winner);
    repo.insert.mockRejectedValue(duplicateEntryError());

    const result = await service.createJob(input());

    expect(result).toEqual({ job: winner, replayed: true });
    expect(queue.add).not.toHaveBeenCalled();
    expect(await storedFiles()).toEqual([]);
  });

  it('removes the stored file and rethrows when the insert fails', async () => {
    repo.insert.mockRejectedValue(new Error('connection lost'));

    await expect(service.createJob(input())).rejects.toThrow('connection lost');
    expect(queue.add).not.toHaveBeenCalled();
    expect(await storedFiles()).toEqual([]);
  });

  it('marks the job FAILED with QUEUE_UNAVAILABLE and throws 503 when enqueue fails', async () => {
    queue.add.mockRejectedValue(new Error('ECONNREFUSED 10.0.0.7:6379'));

    const error = await service.createJob(input()).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(AppError);
    expect(error).toMatchObject({ code: 'SERVICE_UNAVAILABLE', httpStatus: 503 });
    const jobId = repo.insert.mock.calls[0][0].id;
    expect(repo.update).toHaveBeenCalledWith(
      { id: jobId, status: 'RECEIVED' },
      {
        status: 'FAILED',
        errorCode: 'QUEUE_UNAVAILABLE',
        errorMessage: expect.not.stringContaining('ECONNREFUSED'),
      },
    );
    // No failed_stage: the job never reached a stage (T18 restarts it from extraction).
    expect(repo.update.mock.calls[0][1]).not.toHaveProperty('failedStage');
  });

  it('treats an enqueue that does not answer within ENQUEUE_TIMEOUT_MS as failed', async () => {
    queue.add.mockReturnValue(new Promise(() => undefined));

    await expect(service.createJob(input())).rejects.toMatchObject({
      code: 'SERVICE_UNAVAILABLE',
    });
    expect(repo.update).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'RECEIVED' }),
      expect.objectContaining({ status: 'FAILED', errorCode: 'QUEUE_UNAVAILABLE' }),
    );
    const line = capture.lines.find((l) => l.msg === 'enqueue failed, job marked FAILED');
    expect(line).toMatchObject({ errorCode: 'QUEUE_UNAVAILABLE', cause: 'ENQUEUE_TIMEOUT' });
  });

  describe('getJob', () => {
    it('returns the stored job', async () => {
      const stored = existingJob();
      repo.findOneBy.mockResolvedValue(stored);
      await expect(service.getJob(stored.id)).resolves.toBe(stored);
      expect(repo.findOneBy).toHaveBeenCalledWith({ id: stored.id });
    });

    it('throws 404 JOB_NOT_FOUND for an unknown ID', async () => {
      const error = await service.getJob('44444444-4444-4444-8444-444444444444').catch((e) => e);
      expect(error).toBeInstanceOf(AppError);
      expect(error).toMatchObject({ code: 'JOB_NOT_FOUND', httpStatus: 404 });
    });
  });
});
