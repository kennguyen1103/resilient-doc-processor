import { Test } from '@nestjs/testing';
import { ClockModule } from '../../../src/common/clock';
import { LoggingModule } from '../../../src/common/logging/logging.module';
import { AppConfigModule } from '../../../src/config/config.module';
import { DatabaseModule } from '../../../src/database/database.module';
import { VendorHttpAdapter } from '../../../src/vendor-submission/adapters/vendor-http.adapter';
import { VENDOR_PORT } from '../../../src/vendor-submission/ports/vendor.port';
import { RetryPolicy } from '../../../src/retry/retry-policy';
import { VendorSubmissionModule } from '../../../src/vendor-submission/vendor-submission.module';
import { VendorSubmissionProcessor } from '../../../src/vendor-submission/vendor-submission.processor';
import { withTestInfrastructure } from '../../support/test-config';

describe('VendorSubmissionModule', () => {
  it('binds VENDOR_PORT to VendorHttpAdapter and provides the submission consumer', async () => {
    const moduleRef = await withTestInfrastructure(
      Test.createTestingModule({
        imports: [
          AppConfigModule,
          ClockModule,
          LoggingModule.forRoot('worker'),
          DatabaseModule,
          VendorSubmissionModule,
        ],
      }),
    ).compile();
    expect(moduleRef.get(VENDOR_PORT)).toBeInstanceOf(VendorHttpAdapter);
    expect(moduleRef.get(VendorSubmissionProcessor)).toBeInstanceOf(VendorSubmissionProcessor);
    expect(moduleRef.get(RetryPolicy)).toBeInstanceOf(RetryPolicy);
    await moduleRef.close();
  });
});
