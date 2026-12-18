import { Test } from '@nestjs/testing';
import { GeminiAdapter } from '../../../src/ai-extraction/adapters/gemini.adapter';
import { MockGeminiAdapter } from '../../../src/ai-extraction/adapters/mock-gemini.adapter';
import { AIExtractionModule } from '../../../src/ai-extraction/ai-extraction.module';
import { AiExtractionProcessor } from '../../../src/ai-extraction/ai-extraction.processor';
import { DOCUMENT_EXTRACTION_PORT } from '../../../src/ai-extraction/ports/document-extraction.port';
import { ClockModule } from '../../../src/common/clock';
import { LoggingModule } from '../../../src/common/logging/logging.module';
import { AppConfig } from '../../../src/config/app-config';
import { AppConfigModule } from '../../../src/config/config.module';
import { DatabaseModule } from '../../../src/database/database.module';
import { testConfig, withTestInfrastructure } from '../../support/test-config';

function compile(
  env: NodeJS.ProcessEnv,
  config: AppConfig = testConfig({ LOG_LEVEL: 'silent', ...env }),
) {
  // No MySQL or Redis: inert DataSource and queues, and no BullMQ worker (the processor is
  // replaced by a plain object, which the BullMQ explorer ignores).
  return withTestInfrastructure(
    Test.createTestingModule({
      imports: [
        AppConfigModule,
        ClockModule,
        LoggingModule.forRoot('worker'),
        DatabaseModule,
        AIExtractionModule,
      ],
    }),
    config,
  )
    .overrideProvider(AiExtractionProcessor)
    .useValue({})
    .compile();
}

async function portFor(env: NodeJS.ProcessEnv): Promise<unknown> {
  const moduleRef = await compile(env);
  const port = moduleRef.get(DOCUMENT_EXTRACTION_PORT);
  await moduleRef.close();
  return port;
}

describe('AIExtractionModule', () => {
  it('binds the port to GeminiAdapter when GEMINI_MODE=real', async () => {
    const port = await portFor({ GEMINI_MODE: 'real', GEMINI_API_KEY: 'k' });
    expect(port).toBeInstanceOf(GeminiAdapter);
  });

  it('fails app init in real mode when Gemini rejects the key (the worker exits)', async () => {
    const fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ error: { code: 401, status: 'UNAUTHENTICATED' } }), {
        status: 401,
      }),
    );
    try {
      const moduleRef = await compile({ GEMINI_MODE: 'real', GEMINI_API_KEY: 'k' });
      await expect(moduleRef.init()).rejects.toMatchObject({ code: 'AI_CONFIG_ERROR' });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    } finally {
      fetchMock.mockRestore();
    }
  });

  it('binds the port to MockGeminiAdapter when GEMINI_MODE=mock', async () => {
    const port = await portFor({ GEMINI_MODE: 'mock' });
    expect(port).toBeInstanceOf(MockGeminiAdapter);
  });

  it('refuses the mock adapter in production even if the config check was bypassed', async () => {
    const config = { ...testConfig({ LOG_LEVEL: 'silent' }), nodeEnv: 'production' } as AppConfig;
    await expect(compile({}, config)).rejects.toThrow(
      'GEMINI_MODE=mock is not allowed when NODE_ENV=production',
    );
  });
});
