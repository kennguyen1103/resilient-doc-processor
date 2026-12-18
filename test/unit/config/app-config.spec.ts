import { ConfigValidationError, loadConfig } from '../../../src/config/app-config';

function problemsFor(env: NodeJS.ProcessEnv): readonly string[] {
  try {
    loadConfig(env);
  } catch (error) {
    if (error instanceof ConfigValidationError) return error.problems;
    throw error;
  }
  throw new Error('expected loadConfig to throw');
}

describe('loadConfig', () => {
  it('applies safe defaults to an empty environment', () => {
    expect(loadConfig({})).toEqual({
      nodeEnv: 'development',
      port: 3000,
      logLevel: 'info',
      gemini: { mode: 'mock', apiKey: undefined },
    });
  });

  it('parses provided values', () => {
    const config = loadConfig({
      NODE_ENV: 'production',
      PORT: '8080',
      LOG_LEVEL: 'warn',
      GEMINI_MODE: 'real',
      GEMINI_API_KEY: 'key-123',
    });
    expect(config).toMatchObject({ nodeEnv: 'production', port: 8080, logLevel: 'warn' });
    expect(config.gemini).toEqual({ mode: 'real', apiKey: 'key-123' });
  });

  it('requires GEMINI_API_KEY when GEMINI_MODE=real', () => {
    expect(problemsFor({ GEMINI_MODE: 'real' })).toEqual([
      'GEMINI_API_KEY: required when GEMINI_MODE=real',
    ]);
  });

  it('treats an empty GEMINI_API_KEY as missing', () => {
    expect(problemsFor({ GEMINI_MODE: 'real', GEMINI_API_KEY: '' })).toEqual([
      'GEMINI_API_KEY: required when GEMINI_MODE=real',
    ]);
  });

  it('refuses GEMINI_MODE=mock in production', () => {
    expect(problemsFor({ NODE_ENV: 'production' })).toEqual([
      'GEMINI_MODE: mock is not allowed when NODE_ENV=production',
    ]);
  });

  it.each(['abc', '0', '70000', '3.5'])('rejects PORT=%s', (port) => {
    expect(problemsFor({ PORT: port })).toEqual(['PORT: must be an integer between 1 and 65535']);
  });

  it('lists every problem, by variable name, without any of the values', () => {
    let error: unknown;
    try {
      loadConfig({
        NODE_ENV: 'staging-secret-env',
        PORT: 'not-a-port-value',
        LOG_LEVEL: 'loud-secret-level',
        GEMINI_MODE: 'turbo-secret-mode',
        GEMINI_API_KEY: 'super-secret-key',
      });
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(ConfigValidationError);
    const message = (error as Error).message;
    expect(message).toMatch(/^Invalid configuration:/);
    for (const name of ['NODE_ENV', 'PORT', 'LOG_LEVEL', 'GEMINI_MODE']) {
      expect(message).toContain(`${name}:`);
    }
    for (const value of [
      'staging-secret-env',
      'not-a-port-value',
      'loud-secret-level',
      'turbo-secret-mode',
      'super-secret-key',
    ]) {
      expect(message).not.toContain(value);
    }
  });
});

describe('loadConfig cross-field rules', () => {
  it('are reported together with other invalid variables', () => {
    expect(problemsFor({ GEMINI_MODE: 'real', PORT: 'abc' })).toEqual([
      'PORT: must be an integer between 1 and 65535',
      'GEMINI_API_KEY: required when GEMINI_MODE=real',
    ]);
  });
});
