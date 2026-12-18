import { z } from 'zod';

/**
 * Environment variables, validated at startup.
 *
 * Every issue message is written here by hand and names the rule, never the received value,
 * so a validation error can be printed without leaking secrets or other configuration.
 */
const always = (): boolean => true;

export const envSchema = z
  .object({
    NODE_ENV: z
      .enum(['development', 'test', 'production'], {
        error: 'must be one of development, test, production',
      })
      .default('development'),
    PORT: z.coerce
      .number({ error: 'must be an integer between 1 and 65535' })
      .int({ error: 'must be an integer between 1 and 65535' })
      .min(1, { error: 'must be an integer between 1 and 65535' })
      .max(65535, { error: 'must be an integer between 1 and 65535' })
      .default(3000),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'], {
        error: 'must be one of fatal, error, warn, info, debug, trace, silent',
      })
      .default('info'),
    GEMINI_MODE: z.enum(['real', 'mock'], { error: 'must be one of real, mock' }).default('mock'),
    GEMINI_API_KEY: z.string({ error: 'must be a string' }).optional(),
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
