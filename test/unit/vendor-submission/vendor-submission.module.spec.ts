import { Test } from '@nestjs/testing';
import { ClockModule } from '../../../src/common/clock';
import { AppConfigModule } from '../../../src/config/config.module';
import { DatabaseModule } from '../../../src/database/database.module';
import { VendorHttpAdapter } from '../../../src/vendor-submission/adapters/vendor-http.adapter';
import { VENDOR_PORT } from '../../../src/vendor-submission/ports/vendor.port';
import { VendorSubmissionModule } from '../../../src/vendor-submission/vendor-submission.module';
import { withTestInfrastructure } from '../../support/test-config';

describe('VendorSubmissionModule', () => {
  it('binds VENDOR_PORT to VendorHttpAdapter', async () => {
    const moduleRef = await withTestInfrastructure(
      Test.createTestingModule({
        imports: [AppConfigModule, ClockModule, DatabaseModule, VendorSubmissionModule],
      }),
    ).compile();
    expect(moduleRef.get(VENDOR_PORT)).toBeInstanceOf(VendorHttpAdapter);
    await moduleRef.close();
  });
});
