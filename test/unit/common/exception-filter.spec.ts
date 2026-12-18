import {
  Body,
  Controller,
  Get,
  type INestApplication,
  NotFoundException,
  Post,
} from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AllExceptionsFilter } from '../../../src/common/errors/all-exceptions.filter';
import { AppError } from '../../../src/common/errors/app-error';
import { SAFE_MESSAGES } from '../../../src/common/errors/safe-messages';
import { configureHttpApp } from '../../../src/common/http/configure-http-app';
import { LOGGER } from '../../../src/common/logging/logger';
import { createCapturingLogger } from '../../support/log-capture';

@Controller('test')
class ThrowingController {
  @Get('crash')
  crash(): never {
    throw new Error('upstream said: quota for key AIza-secret exceeded');
  }

  @Get('missing')
  missing(): never {
    throw new NotFoundException('row 42 not found in table document_jobs');
  }

  @Get('app-error')
  appError(): never {
    throw new AppError('TOO_MANY_REQUESTS', 429, { cause: new Error('internal detail') });
  }

  @Post('echo')
  echo(@Body() body: unknown): unknown {
    return body;
  }
}

describe('AllExceptionsFilter', () => {
  let app: INestApplication;
  let capture: ReturnType<typeof createCapturingLogger>;

  beforeAll(async () => {
    capture = createCapturingLogger();
    const moduleRef = await Test.createTestingModule({
      controllers: [ThrowingController],
      providers: [
        { provide: LOGGER, useValue: capture.logger },
        { provide: APP_FILTER, useClass: AllExceptionsFilter },
      ],
    }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    configureHttpApp(app);
    await app.init();
  });

  afterAll(() => app.close());

  it('hides unexpected errors behind INTERNAL_ERROR and logs them server-side', async () => {
    const res = await request(app.getHttpServer()).get('/test/crash');

    expect(res.status).toBe(500);
    expect(res.body).toEqual({
      error: { code: 'INTERNAL_ERROR', message: SAFE_MESSAGES.INTERNAL_ERROR },
    });
    expect(res.text).not.toContain('upstream');
    expect(res.text).not.toContain('AIza');
    expect(res.text).not.toContain('at ');
    expect(capture.lines.some((l) => l.code === 'INTERNAL_ERROR' && l.err)).toBe(true);
  });

  it('replaces HttpException text with the safe message for its status', async () => {
    const res = await request(app.getHttpServer()).get('/test/missing');

    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: { code: 'NOT_FOUND', message: SAFE_MESSAGES.NOT_FOUND } });
  });

  it('answers unknown routes with NOT_FOUND', async () => {
    const res = await request(app.getHttpServer()).get('/nope');

    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: { code: 'NOT_FOUND', message: SAFE_MESSAGES.NOT_FOUND } });
  });

  it('uses the code and status of an AppError', async () => {
    const res = await request(app.getHttpServer()).get('/test/app-error');

    expect(res.status).toBe(429);
    expect(res.body).toEqual({
      error: { code: 'TOO_MANY_REQUESTS', message: SAFE_MESSAGES.TOO_MANY_REQUESTS },
    });
  });

  it('answers malformed JSON with BAD_REQUEST and no parser details', async () => {
    const res = await request(app.getHttpServer())
      .post('/test/echo')
      .set('Content-Type', 'application/json')
      .send('{"broken":');

    expect(res.status).toBe(400);
    expect(res.body).toEqual({
      error: { code: 'BAD_REQUEST', message: SAFE_MESSAGES.BAD_REQUEST },
    });
    expect(res.headers['x-request-id']).toBeDefined();
  });

  it('answers an oversized body with PAYLOAD_TOO_LARGE', async () => {
    const res = await request(app.getHttpServer())
      .post('/test/echo')
      .set('Content-Type', 'application/json')
      .send(JSON.stringify({ data: 'x'.repeat(200 * 1024) }));

    expect(res.status).toBe(413);
    expect(res.body.error.code).toBe('PAYLOAD_TOO_LARGE');
  });
});
