import type { Extraction } from '../../ai-extraction/ai-extraction.schema';

/** DI token bound by VendorSubmissionModule to VendorHttpAdapter. */
export const VENDOR_PORT = Symbol('VENDOR_PORT');

/** Body sent to the vendor, built by `preparePayload()`. Opaque to callers; never log it. */
export type VendorPayload = Readonly<Record<string, unknown>>;

export interface PreparedVendorPayload {
  /** Exactly what `submit()` sends; stored in `vendor_submissions.payload` before the call. */
  readonly payload: VendorPayload;
  /** Version of the extraction-to-vendor mapping (`vendor_submissions.payload_version`). */
  readonly payloadVersion: string;
}

export interface VendorSubmitOptions {
  /** Cancel the call after this many milliseconds. */
  readonly timeoutMs: number;
}

export interface VendorSubmitResult {
  readonly vendorReference: string;
  readonly httpStatus: number;
  /** The vendor already had a record for this idempotency key (409). Still a success. */
  readonly duplicate: boolean;
}

/**
 * Submits extraction results to the vendor (ADR-0002, ADR-0003). `submit()` rejects only with
 * ClassifiedVendorError and never retries. Inputs and outputs are our own types, never HTTP types.
 */
export interface VendorPort {
  /** Maps an extraction to the vendor format. Deterministic: same input, same JSON. */
  preparePayload(extraction: Extraction): PreparedVendorPayload;
  submit(
    idempotencyKey: string,
    payload: VendorPayload,
    options: VendorSubmitOptions,
  ): Promise<VendorSubmitResult>;
}
