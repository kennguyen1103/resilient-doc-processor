import { z } from 'zod';

/** Structured data extracted from one document. Sensitive: never log its values. */
export const extractionItemSchema = z.strictObject({
  description: z.string().trim().min(1),
  quantity: z.number().positive().optional(),
  unitPrice: z.number().optional(),
  amount: z.number(),
});

export const extractionSchema = z.strictObject({
  documentType: z.string().trim().min(1),
  documentNumber: z.string().trim().min(1),
  documentDate: z.iso.date(),
  totalAmount: z.number(),
  /** Total tax, when the document shows one; line items plus tax add up to `totalAmount`. */
  taxAmount: z.number().nonnegative().optional(),
  currency: z.string().regex(/^[A-Z]{3}$/),
  items: z.array(extractionItemSchema).min(1),
});

export type Extraction = z.infer<typeof extractionSchema>;
export type ExtractionItem = z.infer<typeof extractionItemSchema>;

export type ExtractionIssueReason =
  `SCHEMA_${string}` | 'TOTAL_NOT_POSITIVE' | 'ITEMS_SUM_MISMATCH' | 'PLACEHOLDER_TEXT';

/** One reason an extraction was refused: a field path and a code, never the value. */
export interface ExtractionIssue {
  /** Such as `items[1].description`; empty for the root. */
  readonly path: string;
  readonly reason: ExtractionIssueReason;
}

export type ExtractionValidation =
  | { readonly ok: true; readonly extraction: Extraction }
  | { readonly ok: false; readonly issues: readonly ExtractionIssue[] };

/**
 * Text that a model copies from a blank template instead of real data
 * (e.g. every item "Your Description", seen on the live API, ADR-0001).
 */
const PLACEHOLDER_PATTERNS: readonly RegExp[] = [
  /^your\s+(description|item|product|name)$/,
  /^(item|product|service)\s+(description|name)$/,
  /lorem\s+ipsum/,
  /^(tbd|n\/?a|placeholder|sample|description)$/,
  /^x{3,}$/,
];

/**
 * Checks the shape (Zod) and then the business rules: line items plus tax add up to `totalAmount`,
 * `totalAmount > 0`, no placeholder text. Issues carry field paths and reason codes only, so
 * they are safe to log and to store with the attempt.
 */
export function validateExtraction(raw: unknown): ExtractionValidation {
  const parsed = extractionSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      ok: false,
      issues: parsed.error.issues.map((issue) => ({
        path: formatPath(issue.path),
        reason: `SCHEMA_${issue.code.toUpperCase()}`,
      })),
    };
  }

  const extraction = parsed.data;
  const issues = businessRuleIssues(extraction);
  return issues.length > 0 ? { ok: false, issues } : { ok: true, extraction };
}

/** `items[1].description: PLACEHOLDER_TEXT; totalAmount: TOTAL_NOT_POSITIVE` */
export function formatExtractionIssues(issues: readonly ExtractionIssue[]): string {
  return issues.map(({ path, reason }) => `${path || '(root)'}: ${reason}`).join('; ');
}

function businessRuleIssues(extraction: Extraction): ExtractionIssue[] {
  const issues: ExtractionIssue[] = [];

  if (extraction.totalAmount <= 0) {
    issues.push({ path: 'totalAmount', reason: 'TOTAL_NOT_POSITIVE' });
  }

  // Compare in integer cents so 0.1 + 0.2 equals 0.3.
  const itemsCents = extraction.items.reduce((sum, item) => sum + toCents(item.amount), 0);
  const taxCents = toCents(extraction.taxAmount ?? 0);
  if (itemsCents + taxCents !== toCents(extraction.totalAmount)) {
    issues.push({ path: 'items', reason: 'ITEMS_SUM_MISMATCH' });
  }

  if (isPlaceholder(extraction.documentNumber)) {
    issues.push({ path: 'documentNumber', reason: 'PLACEHOLDER_TEXT' });
  }
  extraction.items.forEach((item, index) => {
    if (isPlaceholder(item.description)) {
      issues.push({ path: `items[${index}].description`, reason: 'PLACEHOLDER_TEXT' });
    }
  });

  return issues;
}

function toCents(amount: number): number {
  return Math.round(amount * 100);
}

function isPlaceholder(text: string): boolean {
  const normalized = text.trim().toLowerCase().replace(/\s+/g, ' ');
  return PLACEHOLDER_PATTERNS.some((pattern) => pattern.test(normalized));
}

function formatPath(path: readonly PropertyKey[]): string {
  return path.reduce<string>((out, key) => {
    if (typeof key === 'number') return `${out}[${key}]`;
    const name = String(key);
    return out ? `${out}.${name}` : name;
  }, '');
}
