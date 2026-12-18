import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { AppConfig } from '../config/app-config';
import { buildQueueOptions } from './queue-options';
import { EXTRACTION_QUEUE, SUBMISSION_QUEUE } from './queue-names';

/** BullMQ connection and the `extraction` and `submission` queues, for the API and the worker. */
@Module({
  imports: [
    BullModule.forRootAsync({
      inject: [AppConfig],
      useFactory: (config: AppConfig) => buildQueueOptions(config),
    }),
    BullModule.registerQueue({ name: EXTRACTION_QUEUE }, { name: SUBMISSION_QUEUE }),
  ],
  exports: [BullModule],
})
export class QueueModule {}
