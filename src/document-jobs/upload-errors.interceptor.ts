import {
  type CallHandler,
  type ExecutionContext,
  Injectable,
  type NestInterceptor,
  PayloadTooLargeException,
} from '@nestjs/common';
import { catchError, type Observable, throwError } from 'rxjs';
import { AppError } from '../common/errors/app-error';

/**
 * Bound before `FileInterceptor`: multer's size limit surfaces as Nest's
 * `PayloadTooLargeException`, which is reported as `FILE_TOO_LARGE` instead of the generic code.
 */
@Injectable()
export class UploadErrorsInterceptor implements NestInterceptor {
  intercept(_context: ExecutionContext, next: CallHandler): Observable<unknown> {
    return next
      .handle()
      .pipe(
        catchError((error: unknown) =>
          throwError(() =>
            error instanceof PayloadTooLargeException
              ? new AppError('FILE_TOO_LARGE', 413, { cause: error })
              : error,
          ),
        ),
      );
  }
}
