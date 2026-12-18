import { Global, Injectable, Module } from '@nestjs/common';

/**
 * Source of the current time. Inject this instead of calling `Date.now()` or `new Date()`,
 * so tests can control time with `Test.overrideProvider(Clock)`. A plain service, not a port.
 */
export abstract class Clock {
  abstract now(): Date;
}

@Injectable()
export class SystemClock extends Clock {
  now(): Date {
    return new Date();
  }
}

@Global()
@Module({
  providers: [{ provide: Clock, useClass: SystemClock }],
  exports: [Clock],
})
export class ClockModule {}
