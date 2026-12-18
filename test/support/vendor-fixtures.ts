import type { Extraction } from '../../src/ai-extraction/ai-extraction.schema';

/** A valid extraction for vendor tests (items + tax = total). */
export function sampleExtraction(overrides: Partial<Extraction> = {}): Extraction {
  return {
    documentType: 'invoice',
    documentNumber: 'INV-2026-0042',
    documentDate: '2026-12-01',
    totalAmount: 110,
    taxAmount: 10,
    currency: 'EUR',
    items: [
      { description: 'Consulting', quantity: 2, unitPrice: 30, amount: 60 },
      { description: 'Support', amount: 40 },
    ],
    ...overrides,
  };
}
