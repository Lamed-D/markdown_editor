// ESLint flat config: JavaScript + TypeScript recommended rules; formatting is left to Prettier.
import js from '@eslint/js';
import prettier from 'eslint-config-prettier';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['out/**', 'dist/**', 'dist-electron/**', 'coverage/**', 'node_modules/**', '.claude/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['**/*.ts'],
    rules: {
      // Unused arguments are fine when prefixed with `_` (callbacks with fixed signatures)
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrors: 'none' }
      ],
      // Empty catch blocks are used on purpose and always carry a comment
      'no-empty': ['error', { allowEmptyCatch: true }],
      // Path and HTML checks match control characters on purpose (\x00-\x1f)
      'no-control-regex': 'off'
    }
  },
  {
    files: ['build/**/*.{js,mjs,cjs}', '*.config.{js,mjs}', 'eslint.config.mjs'],
    languageOptions: {
      globals: {
        process: 'readonly',
        console: 'readonly',
        require: 'readonly',
        module: 'writable',
        exports: 'writable',
        __dirname: 'readonly',
        Buffer: 'readonly',
        URL: 'readonly'
      }
    },
    rules: { '@typescript-eslint/no-require-imports': 'off' }
  },
  prettier
);
