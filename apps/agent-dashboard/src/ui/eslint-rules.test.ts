import { ESLint } from 'eslint';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const root = path.resolve(import.meta.dirname, '..', '..', '..', '..');

async function lint(code: string): Promise<string[]> {
  const eslint = new ESLint({ cwd: root });
  const [result] = await eslint.lintText(code, {
    filePath: path.join(root, 'apps', 'agent-dashboard', 'src', 'ui', 'App.tsx'),
  });
  return (result?.messages ?? []).map((m) => m.ruleId ?? 'parse-error');
}

describe('UI lint rules', () => {
  it.each([
    ['dot innerHTML', 'export const a = (e: Element) => { e.innerHTML = "x"; };'],
    ['computed innerHTML', 'export const a = (e: Element) => { e["innerHTML"] = "x"; };'],
    ['computed outerHTML', 'export const a = (e: Element) => e["outerHTML"];'],
    ['computed insertAdjacentHTML', 'export const a = (e: Element) => e["insertAdjacentHTML"];'],
    ['document.cookie', 'export const a = () => document.cookie;'],
    ['any .cookie access', 'export const a = (d: Document) => d.cookie;'],
    ['indexedDB', 'export const a = () => indexedDB;'],
    ['localStorage', 'export const a = () => localStorage;'],
    ['JSX style attribute', 'export const a = () => <div style={{ color: "red" }} />;'],
    [
      'dangerouslySetInnerHTML',
      'export const a = () => <div dangerouslySetInnerHTML={{ __html: "x" }} />;',
    ],
  ])('rejects %s', async (_name, code) => {
    const rules = await lint(code);
    expect(
      rules.some(
        (r) =>
          r === 'no-restricted-syntax' ||
          r === 'no-restricted-properties' ||
          r === 'no-restricted-globals',
      ),
    ).toBe(true);
  });

  it('accepts harmless code', async () => {
    expect(await lint('export const a = () => <div className="x" />;')).toEqual([]);
  });
});
