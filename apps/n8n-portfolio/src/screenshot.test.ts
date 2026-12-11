import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readPngInfo } from './png.js';
import { chunk, makePng, metadataChunks } from './png.test-helper.js';
import { importScreenshot, runScreenshot } from './screenshot.js';

let root = '';
let source = '';

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'screenshot-'));
  fs.mkdirSync(path.join(root, 'workflows', 'demo'), { recursive: true });
  source = path.join(root, 'input.png');
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

const target = (): string => path.join(root, 'workflows', 'demo', 'screenshot.png');

function run(args: string[]): { code: number; lines: string[] } {
  const lines: string[] = [];
  const code = runScreenshot(args, root, (line) => lines.push(line));
  return { code, lines };
}

describe('importScreenshot', () => {
  it('writes the stripped image only to workflows/<slug>/screenshot.png', () => {
    fs.writeFileSync(source, makePng({ extra: metadataChunks() }));
    const result = importScreenshot(root, 'demo', source);
    expect(result.width).toBe(1200);
    expect(result.removed).toEqual(['tEXt', 'iTXt', 'zTXt', 'eXIf', 'iCCP', 'tIME']);
    expect(readPngInfo(fs.readFileSync(target())).chunks).toEqual(['IHDR', 'IDAT', 'IEND']);
    expect(fs.readdirSync(path.join(root, 'workflows', 'demo'))).toEqual(['screenshot.png']);
    expect(fs.readdirSync(root).sort()).toEqual(['input.png', 'workflows']);
  });

  it('replaces an existing screenshot, also a symlink, without touching the link target', () => {
    const outside = path.join(root, 'outside.txt');
    fs.writeFileSync(outside, 'keep');
    fs.symlinkSync(outside, target());
    fs.writeFileSync(source, makePng());
    importScreenshot(root, 'demo', source);
    expect(fs.lstatSync(target()).isSymbolicLink()).toBe(false);
    expect(fs.readFileSync(outside, 'utf8')).toBe('keep');
  });

  it.each(['', 'Demo', '../demo', 'a/b', 'a'.repeat(61), 'demo-'])(
    'rejects the invalid slug %j',
    (slug) => {
      fs.writeFileSync(source, makePng());
      expect(() => importScreenshot(root, slug, source)).toThrow(/slug/i);
    },
  );

  it('requires an existing slug folder', () => {
    fs.writeFileSync(source, makePng());
    expect(() => importScreenshot(root, 'other', source)).toThrow(/folder does not exist/);
    expect(fs.existsSync(path.join(root, 'workflows', 'other'))).toBe(false);
  });

  it('rejects a slug folder that is a symlink', () => {
    fs.mkdirSync(path.join(root, 'elsewhere'));
    fs.symlinkSync(path.join(root, 'elsewhere'), path.join(root, 'workflows', 'linked'));
    fs.writeFileSync(source, makePng());
    expect(() => importScreenshot(root, 'linked', source)).toThrow(/folder does not exist/);
  });

  it('rejects a symlink as source', () => {
    const real = path.join(root, 'real.png');
    fs.writeFileSync(real, makePng());
    fs.symlinkSync(real, source);
    expect(() => importScreenshot(root, 'demo', source)).toThrow(/regular file/);
  });

  it('rejects a directory and a missing file as source', () => {
    fs.mkdirSync(source);
    expect(() => importScreenshot(root, 'demo', source)).toThrow(/regular file/);
    expect(() => importScreenshot(root, 'demo', path.join(root, 'missing.png'))).toThrow(
      /could not be read/,
    );
  });

  it('rejects a source over 2 MB', () => {
    fs.writeFileSync(source, Buffer.concat([makePng(), Buffer.alloc(2 * 1024 * 1024)]));
    expect(() => importScreenshot(root, 'demo', source)).toThrow(/2 MB/);
  });

  it('rejects invalid PNGs and images outside the pixel limits, writing nothing', () => {
    fs.writeFileSync(source, 'not a png');
    expect(() => importScreenshot(root, 'demo', source)).toThrow(/PNG/);
    fs.writeFileSync(source, makePng({ width: 800 }));
    expect(() => importScreenshot(root, 'demo', source)).toThrow(/width/);
    expect(fs.existsSync(target())).toBe(false);
  });

  it('cleans up the temp file when writing fails', () => {
    fs.mkdirSync(target()); // rename onto a directory fails
    fs.writeFileSync(source, makePng());
    expect(() => importScreenshot(root, 'demo', source)).toThrow(/Could not write/);
    expect(fs.existsSync(`${target()}.tmp`)).toBe(false);
  });
});

describe('runScreenshot', () => {
  it('prints size and removed chunk types and returns 0', () => {
    fs.writeFileSync(source, makePng({ extra: metadataChunks() }));
    const { code, lines } = run(['demo', source]);
    expect(code).toBe(0);
    expect(lines[0]).toMatch(/^size: 1200x400 px, \d+ bytes$/);
    expect(lines[1]).toBe('removed chunks: tEXt, iTXt, zTXt, eXIf, iCCP, tIME');
    expect(lines[2]).toBe('screenshot: OK workflows/demo/screenshot.png written');
  });

  it('prints "none" for an already clean image', () => {
    fs.writeFileSync(source, makePng());
    expect(run(['demo', source]).lines[1]).toBe('removed chunks: none');
  });

  it('shows usage for a wrong number of arguments', () => {
    expect(run([])).toEqual({
      code: 2,
      lines: ['usage: screenshot <slug> <source.png> [--sub <name>]'],
    });
    expect(run(['demo']).code).toBe(2);
  });

  it('reports failures without internal details or paths', () => {
    const { code, lines } = run(['demo', path.join(root, 'missing.png')]);
    expect(code).toBe(1);
    expect(lines).toEqual(['screenshot: FAILED Source could not be read.']);
    expect(lines.join('\n')).not.toContain(root);
  });
});

describe('hardening', () => {
  it('does not follow a symlink planted at the temp path', () => {
    const outside = path.join(root, 'outside.txt');
    fs.writeFileSync(outside, 'keep');
    fs.symlinkSync(outside, `${target()}.tmp`);
    fs.writeFileSync(source, makePng());
    importScreenshot(root, 'demo', source);
    expect(fs.readFileSync(outside, 'utf8')).toBe('keep');
    expect(readPngInfo(fs.readFileSync(target())).width).toBe(1200);
  });

  it('prints removed chunk types only as safe characters', () => {
    fs.writeFileSync(source, makePng({ extra: [chunk('t\u001b[1', Buffer.alloc(0))] }));
    const { lines } = run(['demo', source]);
    expect(lines.join('\n')).not.toContain('\u001b');
  });

  it('names the violated limit without paths', () => {
    fs.writeFileSync(source, makePng({ width: 800, height: 3000 }));
    expect(() => importScreenshot(root, 'demo', source)).toThrow(/width, height/);
  });
});
