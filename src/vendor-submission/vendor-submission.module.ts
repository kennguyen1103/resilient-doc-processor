import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { VendorSubmission } from './entities/vendor-submission.entity';

/**
 * Submission to the vendor API (T16, T17). This module is the only place that imports from
 * ./adapters/ and binds VENDOR_PORT to the HTTP adapter. Owns vendor_submissions.
 */
@Module({
  imports: [TypeOrmModule.forFeature([VendorSubmission])],
  exports: [TypeOrmModule],
})
export class VendorSubmissionModule {}
