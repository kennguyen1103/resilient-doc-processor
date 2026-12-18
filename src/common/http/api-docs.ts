import type { INestApplication } from '@nestjs/common';
import { DocumentBuilder, type OpenAPIObject, SwaggerModule } from '@nestjs/swagger';

/** Swagger UI is served at `/docs`, the spec at `/docs-json`. */
export const API_DOCS_PATH = 'docs';

/** The OpenAPI document built from the controllers and DTOs; also written by `npm run api-docs`. */
export function buildOpenApiDocument(app: INestApplication): OpenAPIObject {
  const config = new DocumentBuilder()
    .setTitle('Resilient Document Processor API')
    .setDescription(
      'Upload a PDF or image, get a job ID at once, and poll the job while the worker extracts ' +
        'the data with Gemini and submits it to the vendor. Every error response is ' +
        '`{ "error": { "code", "message" } }` with a fixed, safe message.',
    )
    .setVersion('1')
    .build();
  return SwaggerModule.createDocument(app, config);
}

export function setupApiDocs(app: INestApplication): void {
  SwaggerModule.setup(API_DOCS_PATH, app, () => buildOpenApiDocument(app));
}
