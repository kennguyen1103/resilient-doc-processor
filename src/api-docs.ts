import 'reflect-metadata';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { NestFactory } from '@nestjs/core';
import { ApiModule } from './app/api.module';
import { buildOpenApiDocument } from './common/http/api-docs';

const OUTPUT = resolve(__dirname, '..', 'docs', 'openapi.json');

/**
 * `npm run api-docs`: writes the OpenAPI spec to docs/openapi.json. Preview mode scans the
 * modules without instantiating providers, so no MySQL, Redis or environment is needed.
 */
async function main(): Promise<void> {
  const app = await NestFactory.create(ApiModule, { preview: true, logger: false });
  const document = buildOpenApiDocument(app);
  writeFileSync(OUTPUT, `${JSON.stringify(document, null, 2)}\n`);
  await app.close();
  console.log(`Wrote ${OUTPUT}`);
}

void main();
