import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['**/node_modules/**', '**/dist/**', '**/target/**', '**/assets/**', '**/static/**', 'tests/golden/**', 'sample/**', 'mobile/**', '.private/**', '.gate/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  { languageOptions: { globals: { ...globals.node } } },
  { files: ['ui/**', 'web/**'], languageOptions: { globals: { ...globals.browser } } },
);
