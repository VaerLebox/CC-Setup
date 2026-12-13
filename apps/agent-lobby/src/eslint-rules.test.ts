import { ESLint } from 'eslint';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';

const root = path.resolve(import.meta.dirname, '..', '..', '..');
const filePath = path.join(root, 'apps', 'agent-lobby', 'src', 'ui', 'App.tsx');

// Cold start of the type-aware ESLint config takes 15-35 s on CI, so one instance is shared.
const WARMUP_TIMEOUT_MS = 120_000;
const CASE_TIMEOUT_MS = 60_000;

const eslint = new ESLint({ cwd: root });

async function lint(code: string, file = filePath): Promise<string[]> {
  const [result] = await eslint.lintText(code, { filePath: file });
  return (result?.messages ?? []).map((m) => m.ruleId ?? 'parse-error');
}

const RESTRICTED = new Set([
  'no-restricted-syntax',
  'no-restricted-properties',
  'no-restricted-globals',
]);

describe('lobby lint rules (I-4, T-1)', () => {
  beforeAll(async () => {
    await eslint.lintText('export const warmup = 1;', { filePath });
  }, WARMUP_TIMEOUT_MS);

  it.each([
    ['dot innerHTML', 'export const a = (e: Element) => { e.innerHTML = "x"; };'],
    ['computed outerHTML', 'export const a = (e: Element) => e["outerHTML"];'],
    ['document.cookie', 'export const a = () => document.cookie;'],
    ['indexedDB', 'export const a = () => indexedDB;'],
    ['localStorage', 'export const a = () => localStorage;'],
    ['sessionStorage', 'export const a = () => sessionStorage;'],
    ['window.localStorage', 'export const a = () => window.localStorage;'],
    ['JSX style attribute', 'export const a = () => <div style={{ color: "red" }} />;'],
    [
      'dangerouslySetInnerHTML',
      'export const a = () => <div dangerouslySetInnerHTML={{ __html: "x" }} />;',
    ],
  ])(
    'rejects %s',
    async (_name, code) => {
      expect((await lint(code)).some((r) => RESTRICTED.has(r))).toBe(true);
    },
    CASE_TIMEOUT_MS,
  );

  it(
    'applies to the logic files outside src/ui as well',
    async () => {
      const file = path.join(root, 'apps', 'agent-lobby', 'src', 'controller.ts');
      expect(
        (await lint('export const a = () => localStorage;', file)).some((r) => RESTRICTED.has(r)),
      ).toBe(true);
    },
    CASE_TIMEOUT_MS,
  );

  it(
    'accepts harmless code',
    async () => {
      expect(await lint('export const a = () => <div className="x" />;')).toEqual([]);
    },
    CASE_TIMEOUT_MS,
  );
});
