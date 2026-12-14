import js from '@eslint/js';
import nextCoreWebVitals from 'eslint-config-next/core-web-vitals';
import globals from 'globals';
import tseslint from 'typescript-eslint';

const webFiles = ['apps/web/**/*.{ts,tsx,mts}'];

// Next.js rules (react, react-hooks, jsx-a11y, import, @next/next) for the web app only. The parser and the
// TypeScript rules come from the shared typescript-eslint setup below, so Next's own parser config is not used.
const nextForWeb = nextCoreWebVitals
  .filter((config) => config.plugins !== undefined && config.name !== 'next/typescript')
  .map(({ languageOptions: _languageOptions, files: _files, ...config }) => ({
    ...config,
    files: webFiles,
    settings: { ...config.settings, next: { rootDir: 'apps/web' } },
  }));

export default tseslint.config(
  {
    ignores: ['**/node_modules/**', '**/dist/**', '**/.next/**', '**/next-env.d.ts', '**/coverage/**'],
  },
  js.configs.recommended,
  ...tseslint.configs.recommendedTypeChecked,
  {
    languageOptions: {
      globals: { ...globals.node },
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      '@typescript-eslint/consistent-type-imports': ['error', { fixStyle: 'inline-type-imports' }],
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', destructuredArrayIgnorePattern: '^_' },
      ],
    },
  },
  ...nextForWeb,
  {
    files: webFiles,
    languageOptions: { globals: { ...globals.browser } },
  },
  {
    files: ['**/*.mjs', '**/*.cjs'],
    ...tseslint.configs.disableTypeChecked,
  },
);
