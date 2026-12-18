import { z } from 'zod';

/**
 * Environment variables, validated at startup.
 *
 * Every issue message is written here by hand and names the rule, never the received value,
 * so a validation error can be printed without leaking secrets or other configuration.
 */
const always = (): boolean => true;

const PORT_RULE = 'must be an integer between 1 and 65535';
const port = () =>
  z.coerce
    .number({ error: PORT_RULE })
    .int({ error: PORT_RULE })
    .min(1, { error: PORT_RULE })
    .max(65535, { error: PORT_RULE });
const requiredString = () => z.string({ error: 'is required' }).min(1, { error: 'is required' });

export const envSchema = z
  .object({
    NODE_ENV: z
      .enum(['development', 'test', 'production'], {
        error: 'must be one of development, test, production',
      })
      .default('development'),
    PORT: port().default(3000),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'], {
        error: 'must be one of fatal, error, warn, info, debug, trace, silent',
      })
      .default('info'),
    GEMINI_MODE: z.enum(['real', 'mock'], { error: 'must be one of real, mock' }).default('mock'),
    GEMINI_API_KEY: z.string({ error: 'must be a string' }).optional(),
    DB_HOST: requiredString().default('localhost'),
    DB_PORT: port().default(3306),
    DB_USER: requiredString().default('docproc'),
    DB_PASSWORD: requiredString(),
    DB_NAME: requiredString().default('docproc'),
  })
  // `when: always` runs the cross-field rules even if another variable failed, so the
  // startup error lists every problem at once. The rules only compare known strings.
  .refine((env) => !(env.GEMINI_MODE === 'real' && !env.GEMINI_API_KEY), {
    path: ['GEMINI_API_KEY'],
    message: 'required when GEMINI_MODE=real',
    when: always,
  })
  .refine((env) => !(env.GEMINI_MODE === 'mock' && env.NODE_ENV === 'production'), {
    path: ['GEMINI_MODE'],
    message: 'mock is not allowed when NODE_ENV=production',
    when: always,
  });

export type Env = z.infer<typeof envSchema>;
