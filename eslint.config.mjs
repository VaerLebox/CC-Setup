// Gemeinsame ESLint-Konfiguration für alle Pakete.
import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['**/dist/**', '**/coverage/**', '**/.turbo/**', '**/node_modules/**'] },
  js.configs.recommended,
  ...tseslint.configs.strictTypeChecked,
  {
    languageOptions: {
      globals: { ...globals.node },
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      'no-console': 'warn',
      'no-eval': 'error',
      'no-implied-eval': 'error',
      'no-new-func': 'error',
    },
  },
  {
    // Oberfläche des Dashboards (#11): läuft im Browser, nicht in Node (Bedrohungsmodell T-1, I-5).
    files: ['apps/agent-dashboard/src/ui/**/*.{ts,tsx}', 'apps/agent-lobby/src/**/*.{ts,tsx}'],
    ignores: [
      'apps/agent-dashboard/src/ui/**/*.test.{ts,tsx}',
      'apps/agent-lobby/src/**/*.test.{ts,tsx}',
    ],
    languageOptions: { globals: { ...globals.browser } },
  },
  {
    // Kein HTML-Einschleusen, kein eval, kein Browser-Speicher in der Oberfläche (Lobby: I-4).
    files: ['apps/agent-dashboard/src/ui/**/*.{ts,tsx}', 'apps/agent-lobby/src/**/*.{ts,tsx}'],
    ignores: [
      'apps/agent-lobby/src/**/*.test.{ts,tsx}',
      'apps/agent-lobby/src/**/*.test-helper.ts',
    ],
    rules: {
      'no-restricted-globals': [
        'error',
        { name: 'localStorage', message: 'Keine Speicherung im Browser (I-5).' },
        { name: 'sessionStorage', message: 'Keine Speicherung im Browser (I-5).' },
        { name: 'indexedDB', message: 'Keine Speicherung im Browser (I-5).' },
      ],
      'no-restricted-properties': [
        'error',
        { object: 'document', property: 'write', message: 'document.write ist verboten (T-1).' },
        { object: 'document', property: 'cookie', message: 'Keine Cookies (I-5).' },
        { property: 'localStorage', message: 'Keine Speicherung im Browser (I-5).' },
        { property: 'sessionStorage', message: 'Keine Speicherung im Browser (I-5).' },
        { property: 'indexedDB', message: 'Keine Speicherung im Browser (I-5).' },
        { property: 'cookie', message: 'Keine Cookies (I-5).' },
      ],
      'no-restricted-syntax': [
        'error',
        {
          selector: "JSXAttribute[name.name='dangerouslySetInnerHTML']",
          message: 'dangerouslySetInnerHTML ist verboten (T-1).',
        },
        {
          selector: 'Identifier[name=/^(innerHTML|outerHTML|insertAdjacentHTML)$/]',
          message: 'HTML-Einschleusen ist verboten (T-1).',
        },
        {
          selector: 'MemberExpression[property.value=/^(innerHTML|outerHTML|insertAdjacentHTML)$/]',
          message: 'HTML-Einschleusen ist verboten (T-1).',
        },
        {
          selector: "JSXAttribute[name.name='style']",
          message: 'Kein style-Attribut (CSP); Farben nur über CSS-Klassen.',
        },
      ],
    },
  },
  {
    files: ['**/*.mjs', '**/*.js'],
    ...tseslint.configs.disableTypeChecked,
  },
);
