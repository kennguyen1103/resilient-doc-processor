import { Module } from '@nestjs/common';
import { StorageService } from './storage.service';

/** File storage on the uploads volume. A plain service, no port (CLAUDE.md). */
@Module({
  providers: [StorageService],
  exports: [StorageService],
})
export class StorageModule {}
