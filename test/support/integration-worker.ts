import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { getQueueToken, getSharedConfigToken } from '@nestjs/bullmq';
import type { TestingModule } from '@nestjs/testing';
import { Test } from '@nestjs/testing';
import { getDataSourceToken } from '@nestjs/typeorm';
import type { Queue } from 'bullmq';
import type { DataSource } from 'typeorm';
import { createMockVendorServer, type MockVendorSettings } from '../../mock-vendor/src/mock-vendor';
import { AiExtractionProcessor } from '../../src/ai-extraction/ai-extraction.processor';
import { WorkerModule } from '../../src/app/worker.module';
import { LOGGER } from '../../src/common/logging/logger';
import { AppConfig, loadConfig } from '../../src/config/app-config';
import { DocumentJob } from '../../src/document-jobs/entities/document-job.entity';
import type { JobStatus } from '../../src/document-jobs/job-status';
import { buildQueueOptions } from '../../src/queue/queue-options';
import {
  EXTRACTION_QUEUE,
  extractionQueueJobId,
  SUBMISSION_QUEUE,
} from '../../src/queue/queue-names';
import { StorageService } from '../../src/storage/storage.service';
import { VendorSubmissionProcessor } from '../../src/vendor-submission/vendor-submission.processor';
import { createCapturingLogger } from './log-capture';

/** Row values a test may set; `extraction_result` is left to the worker. */
type SeedValues = Partial<Omit<DocumentJob, 'extractionResult'>>;

export interface TestWorkerOptions {
  /** Startup settings of the in-process mock vendor. */
  vendor?: Partial<MockVendorSettings>;
  /** false: stop the `submission` consumer, so extraction tests can observe EXTRACTED. */
  runSubmission?: boolean;
  /** BullMQ prefix; default a fresh one. Pass the same one to `startApi` to share the queues. */
  prefix?: string;
}

export interface TestWorker {
  moduleRef: TestingModule;
  /** The worker's config; tests may change `gemini.mock` at runtime (read on every call). */
  config: AppConfig;
  prefix: string;
  /** The mock vendor the worker submits to (`VENDOR_BASE_URL`); may be closed and re-listened. */
  vendor: ReturnType<typeof createMockVendorServer>;
  vendorPort: number;
  db: DataSource;
  extractionQueue: Queue;
  submissionQueue: Queue;
  /** Stores a file, inserts the job row and adds `extract-<jobId>`, like the upload API. */
  seedJob: (values?: SeedValues) => Promise<string>;
  /** Polls MySQL until the job is in one of `statuses`. */
  waitForStatus: (jobId: string, statuses: JobStatus[], timeoutMs?: number) => Promise<DocumentJob>;
  close: () => Promise<void>;
}

/**
 * The worker module on real MySQL and Redis from .env (`docker compose up -d mysql redis`), with
 * the mock Gemini adapter, an in-process mock vendor on a random port, uploads in a temporary
 * directory and a BullMQ prefix of its own, so jobs from other runs or from development in the
 * same Redis are never picked up.
 */
export async function startWorker(
  env: NodeJS.ProcessEnv = {},
  options: TestWorkerOptions = {},
): Promise<TestWorker> {
  const uploadDir = await mkdtemp(join(tmpdir(), 'worker-it-'));
  const vendor = createMockVendorServer(options.vendor);
  const { port: vendorPort, baseUrl: vendorBaseUrl } = await vendor.listen();
  const config = loadConfig({
    ...process.env,
    NODE_ENV: 'test',
    GEMINI_MODE: 'mock',
    UPLOAD_DIR: uploadDir,
    MOCK_GEMINI_LATENCY_MS: '20',
    GEMINI_RATE_LIMIT_MAX: '1000',
    GEMINI_RATE_LIMIT_WINDOW_MS: '1000',
    VENDOR_BASE_URL: vendorBaseUrl,
    ...env,
  });
  const prefix = options.prefix ?? `it-${randomUUID()}`;
  const moduleRef = await Test.createTestingModule({ imports: [WorkerModule] })
    .overrideProvider(AppConfig)
    .useValue(config)
    .overrideProvider(LOGGER)
    .useValue(createCapturingLogger('worker').logger)
    .overrideProvider(getSharedConfigToken())
    .useValue({ ...buildQueueOptions(config), prefix })
    .compile();
  await moduleRef.init();
  const submissionWorker = moduleRef.get(VendorSubmissionProcessor).worker;
  if (options.runSubmission === false) await submissionWorker.close();

  const db = moduleRef.get<DataSource>(getDataSourceToken());
  const extractionQueue = moduleRef.get<Queue>(getQueueToken(EXTRACTION_QUEUE));
  const submissionQueue = moduleRef.get<Queue>(getQueueToken(SUBMISSION_QUEUE));
  const storage = moduleRef.get(StorageService);
  const created: string[] = [];

  const seedJob = async (values: SeedValues = {}): Promise<string> => {
    const content = Buffer.concat([Buffer.from('%PDF-1.7\n'), randomBytes(32)]);
    const id = randomUUID();
    created.push(id);
    await db.getRepository(DocumentJob).insert({
      id,
      status: 'RECEIVED',
      originalFilename: 'invoice.pdf',
      mimeType: 'application/pdf',
      sizeBytes: content.length,
      storagePath: await storage.save(content, 'pdf'),
      checksum: createHash('sha256').update(content).digest('hex'),
      ...values,
    });
    await extractionQueue.add('extract', { jobId: id }, { jobId: extractionQueueJobId(id) });
    return id;
  };

  const waitForStatus = async (
    jobId: string,
    statuses: JobStatus[],
    timeoutMs = 10_000,
  ): Promise<DocumentJob> => {
    const until = performance.now() + timeoutMs;
    for (;;) {
      const job = await db.getRepository(DocumentJob).findOneByOrFail({ id: jobId });
      if (statuses.includes(job.status)) return job;
      if (performance.now() > until) {
        throw new Error(`job ${jobId} is ${job.status}, expected ${statuses.join('|')}`);
      }
      await sleep(25);
    }
  };

  return {
    moduleRef,
    config,
    prefix,
    vendor,
    vendorPort,
    db,
    extractionQueue,
    submissionQueue,
    seedJob,
    waitForStatus,
    close: async () => {
      // Stop consuming first; the module closes the DataSource and queues, so clean up before it.
      await moduleRef.get(AiExtractionProcessor).worker.close();
      await submissionWorker.close();
      for (const queue of [extractionQueue, submissionQueue]) {
        await queue.obliterate({ force: true });
      }
      for (const id of created) {
        await db.query('DELETE FROM vendor_submissions WHERE job_id = ?', [id]);
        await db.query('DELETE FROM job_attempts WHERE job_id = ?', [id]);
        await db.query('DELETE FROM document_jobs WHERE id = ?', [id]);
      }
      await moduleRef.close();
      await vendor.close();
      await rm(uploadDir, { recursive: true, force: true });
    },
  };
}
