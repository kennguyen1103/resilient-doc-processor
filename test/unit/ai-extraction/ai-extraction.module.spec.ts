import { Test } from '@nestjs/testing';
import { GeminiAdapter } from '../../../src/ai-extraction/adapters/gemini.adapter';
import { AIExtractionModule } from '../../../src/ai-extraction/ai-extraction.module';
import { DOCUMENT_EXTRACTION_PORT } from '../../../src/ai-extraction/ports/document-extraction.port';
import { ClockModule } from '../../../src/common/clock';
import { LoggingModule } from '../../../src/common/logging/logging.module';
import { AppConfig } from '../../../src/config/app-config';
import { AppConfigModule } from '../../../src/config/config.module';
import { testConfig } from '../../support/test-config';

function compile(env: NodeJS.ProcessEnv) {
  return Test.createTestingModule({
    imports: [AppConfigModule, ClockModule, LoggingModule.forRoot('worker'), AIExtractionModule],
  })
    .overrideProvider(AppConfig)
    .useValue(testConfig({ LOG_LEVEL: 'silent', ...env }))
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

  it('binds no adapter yet when GEMINI_MODE=mock (MockGeminiAdapter comes in T13)', async () => {
    expect(await portFor({ GEMINI_MODE: 'mock' })).toBeNull();
  });
});
