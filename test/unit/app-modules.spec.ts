import { Test } from '@nestjs/testing';
import { ApiModule } from '../../src/app/api.module';
import { WorkerModule } from '../../src/app/worker.module';
import { withTestInfrastructure } from '../support/test-config';

describe('root modules', () => {
  it.each([
    ['ApiModule', ApiModule],
    ['WorkerModule', WorkerModule],
  ])('%s compiles', async (_name, module) => {
    const moduleRef = await withTestInfrastructure(
      Test.createTestingModule({ imports: [module] }),
    ).compile();
    expect(moduleRef).toBeDefined();
    await moduleRef.close();
  });
});
