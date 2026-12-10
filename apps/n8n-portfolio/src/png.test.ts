import { crc32 } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { checkPng, readPngInfo, stripPngMetadata } from './png.js';
import { PNG_SIGNATURE, chunk, idat, ihdr, makePng, metadataChunks } from './png.test-helper.js';

const kinds = (bytes: Uint8Array): string[] => checkPng(bytes, 'x.png').map((item) => item.kind);

describe('readPngInfo', () => {
  it('returns size and chunk order', () => {
    const png = makePng({ width: 1500, height: 700, extra: [chunk('gAMA', Buffer.alloc(4))] });
    expect(readPngInfo(png)).toEqual({
      width: 1500,
      height: 700,
      chunks: ['IHDR', 'gAMA', 'IDAT', 'IEND'],
    });
  });

  it.each([
    ['empty input', Buffer.alloc(0)],
    ['wrong signature', Buffer.concat([Buffer.from('GIF89a--'), makePng().subarray(8)])],
    ['truncated chunk header', makePng().subarray(0, 12)],
    ['truncated chunk body', makePng().subarray(0, 30)],
    ['missing IEND', Buffer.concat([PNG_SIGNATURE, ihdr(1200, 10), idat(1200, 10)])],
    ['missing IDAT', Buffer.concat([PNG_SIGNATURE, ihdr(1200, 10), chunk('IEND')])],
    ['missing IHDR', Buffer.concat([PNG_SIGNATURE, idat(1200, 10), chunk('IEND')])],
    ['short IHDR', Buffer.concat([PNG_SIGNATURE, chunk('IHDR', Buffer.alloc(5)), chunk('IEND')])],
    [
      'second IHDR',
      Buffer.concat([PNG_SIGNATURE, ihdr(1200, 10), ihdr(1200, 10), idat(1200, 10), chunk('IEND')]),
    ],
    ['data after IEND', Buffer.concat([makePng(), Buffer.from('trailing')])],
    ['chunk after IEND', Buffer.concat([makePng(), chunk('tEXt', Buffer.from('a\0b'))])],
  ])('throws on %s', (_name, bytes) => {
    expect(() => readPngInfo(bytes)).toThrow();
  });

  it('throws on a bad checksum', () => {
    const png = makePng();
    png.writeUInt8(png.readUInt8(png.length - 1) ^ 0xff, png.length - 1); // CRC von IEND
    expect(() => readPngInfo(png)).toThrow(/checksum/);
  });
});

describe('stripPngMetadata', () => {
  it('drops every chunk outside the allowlist and keeps pixel data identical', () => {
    const plain = makePng();
    const dirty = makePng({ extra: metadataChunks() });
    expect(readPngInfo(dirty).chunks).toContain('eXIf');
    const stripped = Buffer.from(stripPngMetadata(dirty));
    expect(readPngInfo(stripped).chunks).toEqual(['IHDR', 'IDAT', 'IEND']);
    expect(stripped.equals(plain)).toBe(true);
    expect(stripped.includes(idat(1200, 400))).toBe(true);
  });

  it('keeps all allowlisted chunks in order', () => {
    const sizes: Record<string, number> = { PLTE: 3, tRNS: 3, gAMA: 4, cHRM: 32, sRGB: 1, pHYs: 9 };
    const extra = Object.entries(sizes).map(([type, size]) => chunk(type, Buffer.alloc(size)));
    const png = makePng({ extra: [...extra, ...metadataChunks()] });
    expect(readPngInfo(stripPngMetadata(png)).chunks).toEqual([
      'IHDR',
      'PLTE',
      'tRNS',
      'gAMA',
      'cHRM',
      'sRGB',
      'pHYs',
      'IDAT',
      'IEND',
    ]);
  });

  it('drops APNG and unknown chunks', () => {
    const png = makePng({
      extra: [chunk('acTL', Buffer.alloc(8)), chunk('fcTL', Buffer.alloc(26)), chunk('abCD')],
    });
    expect(readPngInfo(stripPngMetadata(png)).chunks).toEqual(['IHDR', 'IDAT', 'IEND']);
  });

  it('refuses an invalid PNG', () => {
    expect(() => stripPngMetadata(Buffer.from('nope'))).toThrow();
  });
});

describe('checkPng', () => {
  it('accepts a clean PNG within the limits', () => {
    expect(checkPng(makePng(), 'x.png')).toEqual([]);
    expect(checkPng(makePng({ width: 3840, height: 2400 }), 'x.png')).toEqual([]);
    expect(checkPng(makePng({ width: 1200, height: 1 }), 'x.png')).toEqual([]);
  });

  it.each(['tEXt', 'iTXt', 'zTXt', 'eXIf', 'tIME', 'iCCP', 'acTL', 'fcTL', 'fdAT', 'abCD'])(
    'reports a %s chunk as image-metadata',
    (type) => {
      const findings = checkPng(makePng({ extra: [chunk(type, Buffer.alloc(30))] }), 'x.png');
      expect(findings).toEqual([{ kind: 'image-metadata', path: 'x.png', excerpt: type }]);
    },
  );

  it('reports each metadata type once and masks odd type bytes', () => {
    const odd = Buffer.concat([Buffer.from('a'), Buffer.from([0x0a]), Buffer.from('bc')]);
    const body = Buffer.concat([odd, Buffer.alloc(0)]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    const weird = Buffer.concat([Buffer.alloc(4), body, crc]);
    const findings = checkPng(makePng({ extra: [chunk('tEXt'), chunk('tEXt'), weird] }), 'x.png');
    expect(findings.map((item) => item.excerpt)).toEqual(['tEXt', 'a?bc']);
  });

  it('reports format errors as image-format without file content', () => {
    const findings = checkPng(Buffer.from('not a png'), 'x.png');
    expect(findings).toHaveLength(1);
    expect(findings[0]?.kind).toBe('image-format');
    expect(kinds(Buffer.concat([makePng(), Buffer.from('x')]))).toEqual(['image-format']);
  });

  it.each([
    ['too narrow', { width: 1199 }],
    ['too wide', { width: 3841 }],
    ['too high', { height: 2401 }],
    ['zero high', { height: 0 }],
  ])('reports a PNG that is %s as image-size', (_name, options) => {
    expect(kinds(makePng({ ...options }))).toEqual(['image-size']);
  });

  it('reports a file over 2 MB as image-size', () => {
    const big = Buffer.concat([makePng(), Buffer.alloc(2 * 1024 * 1024)]);
    expect(kinds(big)).toEqual(['image-size']);
  });
});

describe('strict chunk rules', () => {
  const withExtra = (extra: Buffer[]): Buffer => makePng({ extra });

  it.each([
    ['gAMA', 3],
    ['cHRM', 31],
    ['sRGB', 2],
    ['pHYs', 8],
    ['PLTE', 4],
    ['PLTE', 771],
    ['PLTE', 0],
    ['tRNS', 257],
  ])('rejects %s with length %i', (type, size) => {
    const png = withExtra([chunk(type, Buffer.alloc(size))]);
    expect(kinds(png)).toEqual(['image-format']);
    expect(() => stripPngMetadata(png)).toThrow(/length/);
  });

  it('accepts correctly sized ancillary chunks', () => {
    const png = withExtra([
      chunk('gAMA', Buffer.alloc(4)),
      chunk('cHRM', Buffer.alloc(32)),
      chunk('sRGB', Buffer.alloc(1)),
      chunk('pHYs', Buffer.alloc(9)),
      chunk('PLTE', Buffer.alloc(768)),
      chunk('tRNS', Buffer.alloc(256)),
    ]);
    expect(kinds(png)).toEqual([]);
  });

  it('rejects a chunk length of 0xFFFFFFFF as truncated', () => {
    const png = makePng();
    png.writeUInt32BE(0xff_ff_ff_ff, 8);
    expect(() => readPngInfo(png)).toThrow(/truncated/);
    expect(kinds(png)).toEqual(['image-format']);
  });

  it('rejects IDAT chunks that are not consecutive', () => {
    const png = Buffer.concat([
      PNG_SIGNATURE,
      ihdr(1200, 10),
      chunk('IDAT', Buffer.alloc(1)),
      chunk('tEXt', Buffer.from('a\0b')),
      chunk('IDAT', Buffer.alloc(1)),
      chunk('IEND'),
    ]);
    expect(() => readPngInfo(png)).toThrow(/consecutive/);
  });
});
