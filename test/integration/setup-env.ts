import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseEnv } from 'node:util';

// Integration tests read MySQL and Redis settings from the developer's .env, when present.
// Jest sandboxes `process.env`, so values are assigned here rather than via process.loadEnvFile.
// Variables already set in the shell win over the file.
const envFile = join(__dirname, '..', '..', '.env');
if (existsSync(envFile)) {
  for (const [key, value] of Object.entries(parseEnv(readFileSync(envFile, 'utf8')))) {
    process.env[key] ??= value;
  }
}
