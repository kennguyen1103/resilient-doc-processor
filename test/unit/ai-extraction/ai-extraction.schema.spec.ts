import {
  type Extraction,
  formatExtractionIssues,
  validateExtraction,
} from '../../../src/ai-extraction/ai-extraction.schema';

function extraction(overrides: Partial<Extraction> = {}): Extraction {
  return {
    documentType: 'invoice',
    documentNumber: 'INV-20931',
    documentDate: '2026-11-30',
    totalAmount: 1234.5,
    currency: 'EUR',
    items: [
      { description: 'Consulting hours', quantity: 10, unitPrice: 100, amount: 1000 },
      { description: 'Travel expenses', amount: 234.5 },
    ],
    ...overrides,
  };
}

function issuesOf(raw: unknown) {
  const result = validateExtraction(raw);
  if (result.ok) throw new Error('expected validation to fail');
  return result.issues;
}

/** The message and the issues must hold paths and codes only, never document values. */
function expectNoValues(raw: unknown, values: readonly (string | number)[]): void {
  const issues = issuesOf(raw);
  const text = `${formatExtractionIssues(issues)}\n${JSON.stringify(issues)}`;
  for (const value of values) expect(text).not.toContain(String(value));
}

describe('validateExtraction', () => {
  it('accepts a valid extraction', () => {
    const input = extraction();
    expect(validateExtraction(input)).toEqual({ ok: true, extraction: input });
  });

  it('compares the sum in cents, so float rounding does not cause a mismatch', () => {
    const input = extraction({
      totalAmount: 0.3,
      items: [
        { description: 'Stamp', amount: 0.1 },
        { description: 'Envelope', amount: 0.2 },
      ],
    });
    expect(validateExtraction(input).ok).toBe(true);
  });

  it('adds taxAmount to the line items (a taxed invoice: 145.00 + 9.06 = 154.06)', () => {
    const input = extraction({
      totalAmount: 154.06,
      taxAmount: 9.06,
      items: [
        { description: 'Front and rear brake cables', amount: 100 },
        { description: 'New set of pedal arms', amount: 30 },
        { description: 'Labor 3hrs', amount: 15 },
      ],
    });
    expect(validateExtraction(input)).toEqual({ ok: true, extraction: input });
  });

  it('accepts a zero taxAmount and refuses a negative one', () => {
    expect(validateExtraction(extraction({ taxAmount: 0 })).ok).toBe(true);
    expect(issuesOf(extraction({ taxAmount: -1 }))).toEqual(
      expect.arrayContaining([{ path: 'taxAmount', reason: 'SCHEMA_TOO_SMALL' }]),
    );
  });

  describe('business rules', () => {
    it('refuses a taxAmount that does not close the gap to totalAmount', () => {
      const input = extraction({ taxAmount: 10 });
      expect(issuesOf(input)).toEqual([{ path: 'items', reason: 'ITEMS_SUM_MISMATCH' }]);
      expectNoValues(input, ['1234.5', '10']);
    });

    it('refuses line items that do not add up to totalAmount', () => {
      const input = extraction({ totalAmount: 9876.54 });
      const issues = issuesOf(input);
      expect(issues).toEqual([{ path: 'items', reason: 'ITEMS_SUM_MISMATCH' }]);
      expect(formatExtractionIssues(issues)).toBe('items: ITEMS_SUM_MISMATCH');
      expectNoValues(input, ['9876.54', '1234.5', '1000', 'Consulting hours', 'INV-20931']);
    });

    it('refuses a zero total (blank template)', () => {
      const input = extraction({
        totalAmount: 0,
        items: [{ description: 'Hardware', amount: 0 }],
      });
      expect(issuesOf(input)).toEqual([{ path: 'totalAmount', reason: 'TOTAL_NOT_POSITIVE' }]);
      expectNoValues(input, ['Hardware', 'INV-20931']);
    });

    it('refuses a negative total', () => {
      const input = extraction({
        totalAmount: -42.17,
        items: [{ description: 'Credit', amount: -42.17 }],
      });
      expect(issuesOf(input)).toEqual([{ path: 'totalAmount', reason: 'TOTAL_NOT_POSITIVE' }]);
      expectNoValues(input, ['42.17', 'Credit']);
    });

    it('refuses placeholder text copied from a template, with the field path', () => {
      const input = extraction({
        totalAmount: 0,
        items: [
          { description: 'Your Description', amount: 0 },
          { description: 'your  description ', amount: 0 },
        ],
      });
      const issues = issuesOf(input);
      expect(issues).toEqual([
        { path: 'totalAmount', reason: 'TOTAL_NOT_POSITIVE' },
        { path: 'items[0].description', reason: 'PLACEHOLDER_TEXT' },
        { path: 'items[1].description', reason: 'PLACEHOLDER_TEXT' },
      ]);
      expect(formatExtractionIssues(issues)).toBe(
        'totalAmount: TOTAL_NOT_POSITIVE; items[0].description: PLACEHOLDER_TEXT; items[1].description: PLACEHOLDER_TEXT',
      );
      expectNoValues(input, ['Your Description', 'your']);
    });

    it.each(['Lorem ipsum dolor', 'Item Description', 'Product name', 'TBD', 'N/A', 'XXXX'])(
      'treats %p as placeholder text',
      (description) => {
        const input = extraction({
          totalAmount: 10,
          items: [{ description, amount: 10 }],
        });
        expect(issuesOf(input)).toEqual([
          { path: 'items[0].description', reason: 'PLACEHOLDER_TEXT' },
        ]);
      },
    );

    it('refuses a placeholder document number', () => {
      expect(issuesOf(extraction({ documentNumber: 'XXXXXX' }))).toEqual([
        { path: 'documentNumber', reason: 'PLACEHOLDER_TEXT' },
      ]);
    });

    it('does not flag real descriptions that contain a placeholder word', () => {
      const input = extraction({
        totalAmount: 10,
        items: [{ description: 'Product description writing service', amount: 10 }],
      });
      expect(validateExtraction(input).ok).toBe(true);
    });
  });

  describe('schema', () => {
    it.each<[string, unknown, string]>([
      ['a missing field', { ...extraction(), documentNumber: undefined }, 'documentNumber'],
      ['a lowercase currency', extraction({ currency: 'eur' }), 'currency'],
      ['an impossible date', extraction({ documentDate: '2026-02-30' }), 'documentDate'],
      ['a non-numeric amount', { ...extraction(), totalAmount: '1234.50' }, 'totalAmount'],
      [
        'an empty item description',
        extraction({ items: [{ description: ' ', amount: 1234.5 }] }),
        'items[0].description',
      ],
      ['no items', extraction({ items: [] }), 'items'],
    ])('refuses %s with the field path', (_, input, path) => {
      const issues = issuesOf(input);
      expect(issues.map((i) => i.path)).toContain(path);
      expect(issues.every((i) => i.reason.startsWith('SCHEMA_'))).toBe(true);
    });

    it('refuses unknown keys without echoing them', () => {
      const input = { ...extraction(), secretNote: 'ACME-PRIVATE-7781' };
      expect(issuesOf(input)).toEqual([{ path: '', reason: 'SCHEMA_UNRECOGNIZED_KEYS' }]);
      expectNoValues(input, ['secretNote', 'ACME-PRIVATE-7781']);
    });

    it('does not echo invalid values', () => {
      expectNoValues({ ...extraction(), currency: 'Dollars-XYZ', totalAmount: 'twelve' }, [
        'Dollars-XYZ',
        'twelve',
        'INV-20931',
      ]);
    });

    it('refuses input that is not an object', () => {
      expect(issuesOf('not json')).toEqual([{ path: '', reason: 'SCHEMA_INVALID_TYPE' }]);
    });
  });
});
