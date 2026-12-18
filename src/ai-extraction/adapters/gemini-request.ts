import type { ExtractionInput } from '../ports/document-extraction.port';

/**
 * Request body for `models/{model}:generateContent`. The file goes inline (base64), the answer
 * is constrained to JSON with `responseSchema`, and `temperature: 0` keeps it deterministic.
 * `responseSchema` mirrors `extractionSchema` in ai-extraction.schema.ts (optional fields are
 * `nullable`, because the prompt asks for null; the parser drops those nulls). The Zod schema and the
 * business rules still validate every answer, so a drift here fails safe (AI_INVALID_RESPONSE).
 */

/** The prompt the live captures in test/fixtures/gemini/ were made with (2026-12-17). */
export const EXTRACTION_PROMPT =
  'Extract the fields of this invoice. ' +
  'Use null when a field is not present. Dates as YYYY-MM-DD. Amounts as plain numbers without currency symbols.';

export const GEMINI_RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    documentType: { type: 'STRING', description: 'e.g. invoice, receipt' },
    documentNumber: { type: 'STRING' },
    documentDate: { type: 'STRING', description: 'YYYY-MM-DD' },
    totalAmount: { type: 'NUMBER', description: 'grand total, tax included' },
    taxAmount: { type: 'NUMBER', nullable: true, description: 'total tax; null if none' },
    currency: { type: 'STRING', description: 'ISO 4217 code' },
    items: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          description: { type: 'STRING' },
          quantity: { type: 'NUMBER', nullable: true },
          unitPrice: { type: 'NUMBER', nullable: true },
          amount: { type: 'NUMBER' },
        },
        required: ['description', 'amount'],
        propertyOrdering: ['description', 'quantity', 'unitPrice', 'amount'],
      },
    },
  },
  required: ['documentType', 'documentNumber', 'documentDate', 'totalAmount', 'currency', 'items'],
  propertyOrdering: [
    'documentType',
    'documentNumber',
    'documentDate',
    'totalAmount',
    'taxAmount',
    'currency',
    'items',
  ],
} as const;

export function buildGenerateContentRequest(input: ExtractionInput): Record<string, unknown> {
  return {
    contents: [
      {
        role: 'user',
        parts: [
          { inline_data: { mime_type: input.mimeType, data: input.content.toString('base64') } },
          { text: EXTRACTION_PROMPT },
        ],
      },
    ],
    generationConfig: {
      temperature: 0,
      responseMimeType: 'application/json',
      responseSchema: GEMINI_RESPONSE_SCHEMA,
    },
  };
}
