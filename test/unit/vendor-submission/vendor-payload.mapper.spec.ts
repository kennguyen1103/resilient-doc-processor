import {
  PAYLOAD_VERSION,
  toVendorPayload,
} from '../../../src/vendor-submission/adapters/vendor-payload.mapper';
import { sampleExtraction } from '../../support/vendor-fixtures';

describe('toVendorPayload', () => {
  it('maps an extraction to the vendor format', () => {
    expect(toVendorPayload(sampleExtraction())).toEqual({
      documentType: 'invoice',
      documentNumber: 'INV-2026-0042',
      documentDate: '2026-12-01',
      currency: 'EUR',
      totalAmount: 110,
      taxAmount: 10,
      lineItems: [
        { description: 'Consulting', quantity: 2, unitPrice: 30, amount: 60 },
        { description: 'Support', amount: 40 },
      ],
    });
    expect(PAYLOAD_VERSION).toBe('v1');
  });

  it('leaves absent optional fields out instead of sending undefined or null', () => {
    const payload = toVendorPayload(sampleExtraction({ taxAmount: undefined, totalAmount: 100 }));
    expect(payload).not.toHaveProperty('taxAmount');
    const lineItems = payload.lineItems as Record<string, unknown>[];
    expect(Object.keys(lineItems[1])).toEqual(['description', 'amount']);
  });

  it('serializes the same extraction to the same JSON whatever the input key order', () => {
    const extraction = sampleExtraction();
    const reordered = Object.fromEntries(Object.entries(extraction).reverse()) as typeof extraction;
    expect(JSON.stringify(toVendorPayload(reordered))).toBe(
      JSON.stringify(toVendorPayload(extraction)),
    );
  });
});
