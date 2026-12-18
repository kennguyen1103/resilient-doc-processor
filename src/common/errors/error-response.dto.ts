import { applyDecorators } from '@nestjs/common';
import { ApiProperty, ApiResponse } from '@nestjs/swagger';
import { SAFE_MESSAGES, type ErrorCode } from './safe-messages';

export class ErrorBodyDto {
  @ApiProperty({ enum: Object.keys(SAFE_MESSAGES), enumName: 'ErrorCode', example: 'BAD_REQUEST' })
  code!: ErrorCode;

  @ApiProperty({
    description: 'A fixed message for the code, never upstream text.',
    example: SAFE_MESSAGES.BAD_REQUEST,
  })
  message!: string;
}

/** Documents `ErrorResponseBody` from AllExceptionsFilter. */
export class ErrorResponseDto {
  @ApiProperty({ type: ErrorBodyDto })
  error!: ErrorBodyDto;
}

/**
 * Documents an error status with one example per code; messages come from SAFE_MESSAGES,
 * so the examples always match what the API returns.
 */
export function ApiErrorResponse(status: number, codes: readonly ErrorCode[]): MethodDecorator {
  const examples = Object.fromEntries(
    codes.map((code) => [
      code,
      { summary: code, value: { error: { code, message: SAFE_MESSAGES[code] } } },
    ]),
  );
  return applyDecorators(
    ApiResponse({
      status,
      description: codes.join(', '),
      type: ErrorResponseDto,
      examples,
    }),
  );
}
