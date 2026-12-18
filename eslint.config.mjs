// @ts-check
import eslint from '@eslint/js';
import prettier from 'eslint-config-prettier';
import globals from 'globals';
import tseslint from 'typescript-eslint';

/*
 * Ports-and-adapters boundary (ADR-0003, CLAUDE.md). Do not disable these rules.
 *
 * - `@google/genai` may be imported only under src/ai-extraction/adapters/.
 * - Files in an `adapters/` folder may be imported only by the module that wires them,
 *   by files in the same `adapters/` folder, and by tests.
 * - `fetch` may be used only under src/ai-extraction/adapters/ and src/vendor-submission/adapters/.
 *
 * In flat config a later block replaces the whole rule value for the files it matches,
 * so every block below lists the full set of restrictions that still apply.
 */

const GENAI_ONLY_IN_ADAPTER = {
  name: '@google/genai',
  message: 'Import @google/genai only in src/ai-extraction/adapters/ (ADR-0003).',
};

/** Relative imports that reach into any `adapters/` folder. */
const ANY_ADAPTER = {
  regex: '^\\.{1,2}/(.*/)?adapters(/|$)',
  message:
    'Depend on the port token, not an adapter. Only the wiring module imports from adapters/ (ADR-0003).',
};

const adapterOf = (feature) => ({
  regex: `(^|/)${feature}/adapters(/|$)`,
  message: `Do not import ${feature} adapters from another module's adapters (ADR-0003).`,
});

const NO_FETCH_GLOBAL = [
  'error',
  {
    name: 'fetch',
    message: 'Call fetch only in an adapters/ folder (ADR-0003).',
  },
];

const NO_FETCH_PROPERTY = [
  'error',
  {
    object: 'globalThis',
    property: 'fetch',
    message: 'Call fetch only in an adapters/ folder (ADR-0003).',
  },
];

export default tseslint.config(
  { ignores: ['dist/', 'coverage/', 'node_modules/'] },
  eslint.configs.recommended,
  ...tseslint.configs.recommended,
  prettier,
  {
    languageOptions: {
      globals: { ...globals.node, ...globals.jest },
    },
  },

  // 1. Base rules for all application code.
  {
    files: ['src/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        { paths: [GENAI_ONLY_IN_ADAPTER], patterns: [ANY_ADAPTER] },
      ],
      'no-restricted-globals': NO_FETCH_GLOBAL,
      'no-restricted-properties': NO_FETCH_PROPERTY,
    },
  },

  // 2. The wiring modules may import their own adapters.
  {
    files: [
      'src/ai-extraction/ai-extraction.module.ts',
      'src/vendor-submission/vendor-submission.module.ts',
    ],
    rules: {
      'no-restricted-imports': ['error', { paths: [GENAI_ONLY_IN_ADAPTER] }],
    },
  },

  // 3. Gemini adapters: @google/genai and fetch allowed.
  {
    files: ['src/ai-extraction/adapters/**/*.ts'],
    rules: {
      'no-restricted-imports': ['error', { patterns: [adapterOf('vendor-submission')] }],
      'no-restricted-globals': 'off',
      'no-restricted-properties': 'off',
    },
  },

  // 4. Vendor adapters: fetch allowed, @google/genai still forbidden.
  {
    files: ['src/vendor-submission/adapters/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        { paths: [GENAI_ONLY_IN_ADAPTER], patterns: [adapterOf('ai-extraction')] },
      ],
      'no-restricted-globals': 'off',
      'no-restricted-properties': 'off',
    },
  },

  // 5. Tests may import adapters and use fetch (in-process mock vendor), never the Gemini SDK.
  {
    files: ['test/**/*.ts'],
    rules: {
      'no-restricted-imports': ['error', { paths: [GENAI_ONLY_IN_ADAPTER] }],
    },
  },
);
