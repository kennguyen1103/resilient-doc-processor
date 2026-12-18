import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { VendorHttpAdapter } from './adapters/vendor-http.adapter';
import { VendorSubmission } from './entities/vendor-submission.entity';
import { VENDOR_PORT } from './ports/vendor.port';

/**
 * Submission to the vendor API (T16, T17). This module is the only place that imports from
 * ./adapters/ and binds VENDOR_PORT to VendorHttpAdapter, which calls VENDOR_BASE_URL (the real
 * vendor, or mock-vendor locally and in tests). Owns vendor_submissions.
 */
@Module({
  imports: [TypeOrmModule.forFeature([VendorSubmission])],
  providers: [{ provide: VENDOR_PORT, useClass: VendorHttpAdapter }],
  exports: [TypeOrmModule, VENDOR_PORT],
})
export class VendorSubmissionModule {}
