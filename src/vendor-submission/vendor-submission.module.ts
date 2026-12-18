import { Module } from '@nestjs/common';

/**
 * Submission to the vendor API (T16, T17). This module is the only place that imports from
 * ./adapters/ and binds VENDOR_PORT to the HTTP adapter.
 */
@Module({})
export class VendorSubmissionModule {}
