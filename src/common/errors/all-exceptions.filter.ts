import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
  Inject,
} from '@nestjs/common';
import type { Response } from 'express';
import { LOGGER, type AppLogger } from '../logging/logger';
import { AppError } from './app-error';
import { codeForStatus, SAFE_MESSAGES, type ErrorCode } from './safe-messages';

export interface ErrorResponseBody {
  error: { code: ErrorCode; message: string };
}

/**
 * Every error response is `{ error: { code, message } }` with a message from SAFE_MESSAGES.
 * Exception text, upstream messages and stacks are logged (5xx only) and never returned.
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  constructor(@Inject(LOGGER) private readonly logger: AppLogger) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const res = host.switchToHttp().getResponse<Response>();
    const { status, code } = classify(exception);

    if (status >= 500) {
      this.logger.error({ err: exception, code, status }, 'request failed');
    } else {
      this.logger.warn({ code, status }, 'request rejected');
    }

    if (res.headersSent) return;
    const body: ErrorResponseBody = { error: { code, message: SAFE_MESSAGES[code] } };
    res.status(status).json(body);
  }
}

function classify(exception: unknown): { status: number; code: ErrorCode } {
  if (exception instanceof AppError) {
    return { status: exception.httpStatus, code: exception.code };
  }
  if (exception instanceof HttpException) {
    const status = exception.getStatus();
    return { status, code: codeForStatus(status) };
  }
  // Errors from Express middleware (e.g. body-parser's 413) built with http-errors.
  if (isExposedClientError(exception)) {
    return { status: exception.status, code: codeForStatus(exception.status) };
  }
  return { status: HttpStatus.INTERNAL_SERVER_ERROR, code: 'INTERNAL_ERROR' };
}

function isExposedClientError(e: unknown): e is { status: number } {
  if (typeof e !== 'object' || e === null) return false;
  const { status, expose } = e as { status?: unknown; expose?: unknown };
  return typeof status === 'number' && status >= 400 && status < 500 && expose === true;
}
