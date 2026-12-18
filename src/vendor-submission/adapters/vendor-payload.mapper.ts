import type { Extraction } from '../../ai-extraction/ai-extraction.schema';
import type { VendorPayload } from '../ports/vendor.port';

/** Bump when the mapping below changes; stored with every submission (ADR-0002). */
export const PAYLOAD_VERSION = 'v1';

/**
 * Extraction → vendor submission body. Keys are written in a fixed order and absent optional
 * fields are left out, so the same extraction always serializes to the same JSON (the vendor
 * compares payloads per idempotency key: a resend must match, or it answers 422).
 */
export function toVendorPayload(extraction: Extraction): VendorPayload {
  return {
    documentType: extraction.documentType,
    documentNumber: extraction.documentNumber,
    documentDate: extraction.documentDate,
    currency: extraction.currency,
    totalAmount: extraction.totalAmount,
    ...(extraction.taxAmount === undefined ? {} : { taxAmount: extraction.taxAmount }),
    lineItems: extraction.items.map((item) => ({
      description: item.description,
      ...(item.quantity === undefined ? {} : { quantity: item.quantity }),
      ...(item.unitPrice === undefined ? {} : { unitPrice: item.unitPrice }),
      amount: item.amount,
    })),
  };
}
