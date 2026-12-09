import { describe, expect, it } from 'vitest';
import { MAX_FILE_NAME_LENGTH, sanitizeFileName } from './file-name.js';

describe('sanitizeFileName', () => {
  it('lässt normale Dateinamen unverändert', () => {
    expect(sanitizeFileName('Urlaub 2026.jpg')).toBe('Urlaub 2026.jpg');
  });

  it('entfernt Pfadanteile (Path Traversal)', () => {
    expect(sanitizeFileName('../../etc/passwd')).toBe('passwd');
    expect(sanitizeFileName('..\\..\\Windows\\system32\\evil.dll')).toBe('evil.dll');
    expect(sanitizeFileName('/absolut/pfad/bild.png')).toBe('bild.png');
  });

  it('ersetzt verbotene Zeichen und Steuerzeichen', () => {
    expect(sanitizeFileName('a<b>c:d"e|f?g*h.txt')).toBe('a_b_c_d_e_f_g_h.txt');
    expect(sanitizeFileName('zeile\nzwei.txt')).toBe('zeile_zwei.txt');
  });

  it('verhindert versteckte Dateien und Punkt-Namen', () => {
    expect(sanitizeFileName('.bashrc')).toBe('bashrc');
    expect(sanitizeFileName('..')).toBe('datei');
    expect(sanitizeFileName('.')).toBe('datei');
  });

  it('liefert einen Ersatznamen für leere Eingaben', () => {
    expect(sanitizeFileName('')).toBe('datei');
    expect(sanitizeFileName('   ')).toBe('datei');
    expect(sanitizeFileName('ordner/')).toBe('datei');
  });

  it('entschärft reservierte Windows-Namen', () => {
    expect(sanitizeFileName('CON')).toBe('_CON');
    expect(sanitizeFileName('nul.txt')).toBe('_nul.txt');
    expect(sanitizeFileName('com1.log')).toBe('_com1.log');
    expect(sanitizeFileName('console.log')).toBe('console.log');
  });

  it('entfernt Punkte und Leerzeichen am Ende', () => {
    expect(sanitizeFileName('bericht.pdf. . ')).toBe('bericht.pdf');
  });

  it('bleibt bei vielen Leerzeichen schnell (kein ReDoS)', () => {
    const start = performance.now();
    const result = sanitizeFileName(`a${' '.repeat(100_000)}b`);
    expect(performance.now() - start).toBeLessThan(500);
    // Nach dem Kürzen auf 200 Zeichen bleibt "a" plus Leerzeichen; diese werden erneut entfernt (#2).
    expect(result).toBe('a');
  });

  it('kürzt lange Namen und behält die Endung', () => {
    const result = sanitizeFileName(`${'a'.repeat(500)}.jpeg`);
    expect(result).toHaveLength(MAX_FILE_NAME_LENGTH);
    expect(result.endsWith('.jpeg')).toBe(true);
  });

  it('verwirft überlange Endungen beim Kürzen', () => {
    const result = sanitizeFileName(`${'a'.repeat(300)}.${'b'.repeat(40)}`);
    expect(result).toHaveLength(MAX_FILE_NAME_LENGTH);
    expect(result).toBe('a'.repeat(MAX_FILE_NAME_LENGTH));
  });

  describe('abschließende Punkte und Leerraum', () => {
    it('entfernt Punkte und Leerraum vor der Endung', () => {
      expect(sanitizeFileName('bericht . .pdf')).toBe('bericht.pdf');
      expect(sanitizeFileName('a...txt')).toBe('a.txt');
    });

    it('entfernt beliebigen Unicode-Leerraum am Ende', () => {
      expect(sanitizeFileName('a .')).toBe('a');
      expect(sanitizeFileName('a\u00a0.')).toBe('a');
      expect(sanitizeFileName('a\u2003\u3000')).toBe('a');
      expect(sanitizeFileName('a\u00a0.txt')).toBe('a.txt');
    });

    it('trimmt erneut nach dem Kürzen (Leerzeichen)', () => {
      const result = sanitizeFileName(`${'a'.repeat(199)} ${'b'.repeat(10)}`);
      expect(result).toBe('a'.repeat(199));
    });

    it('trimmt erneut nach dem Kürzen (Punkte, lange Endung entfällt)', () => {
      const result = sanitizeFileName(`${'a'.repeat(199)}..${'b'.repeat(30)}`);
      expect(result).toBe('a'.repeat(199));
    });

    it('trimmt den Stamm vor einer behaltenen Endung nach dem Kürzen', () => {
      const result = sanitizeFileName(`${'a'.repeat(190)}${' '.repeat(20)}.txt`);
      expect(result).toBe(`${'a'.repeat(190)}.txt`);
      const cut = sanitizeFileName(`${'a'.repeat(195)} ${'b'.repeat(30)}.txt`);
      expect(cut).toBe(`${'a'.repeat(195)}.txt`);
    });

    it('bleibt bei langen Punkt-Folgen schnell (kein ReDoS)', () => {
      const start = performance.now();
      const dots = sanitizeFileName(`a${'.'.repeat(100_000)}b`);
      const mixed = sanitizeFileName(`a${'. '.repeat(50_000)}b`);
      expect(performance.now() - start).toBeLessThan(500);
      expect(dots.length).toBeLessThanOrEqual(MAX_FILE_NAME_LENGTH);
      expect(mixed.length).toBeLessThanOrEqual(MAX_FILE_NAME_LENGTH);
    });
  });

  describe('Kürzen und Endungen', () => {
    it('bereinigt den Rest erneut, wenn eine lange Endung wegfällt', () => {
      const result = sanitizeFileName(`${'a'.repeat(150)}. .x.${'b'.repeat(60)}`);
      expect(result).toBe(`${'a'.repeat(150)}.x`);
      expect(sanitizeFileName(result)).toBe(result);
    });
  });

  describe('Surrogatpaare', () => {
    it('schneidet kein Paar in der Mitte durch', () => {
      const result = sanitizeFileName(`${'a'.repeat(199)}\u{1F600}`);
      expect(result).toBe('a'.repeat(199));
    });

    it('behält ein Paar vor der Endung oder kürzt es ganz', () => {
      const result = sanitizeFileName(`${'a'.repeat(195)}\u{1F600}x.txt`);
      expect(result).toBe(`${'a'.repeat(195)}.txt`);
    });

    it('ersetzt einzelne Surrogate durch U+FFFD', () => {
      expect(sanitizeFileName('\ud800 ')).toBe('\ufffd');
      expect(sanitizeFileName('a\udc00b.txt')).toBe('a\ufffdb.txt');
      expect(sanitizeFileName('\u{1F600}.png')).toBe('\u{1F600}.png');
    });
  });

  describe('reservierte Windows-Gerätenamen', () => {
    it.each([
      ['CON .txt', '_CON.txt'],
      ['nul.tar.gz', '_nul.tar.gz'],
      ['Aux.', '_Aux'],
      ['CONIN$', '_CONIN$'],
      ['conout$.log', '_conout$.log'],
      ['COM¹', '_COM¹'],
      ['LPT³.txt', '_LPT³.txt'],
      ['com²', '_com²'],
    ])('entschärft %s', (input, expected) => {
      expect(sanitizeFileName(input)).toBe(expected);
    });

    it('lässt ähnliche, aber unkritische Namen unverändert', () => {
      expect(sanitizeFileName('console.log')).toBe('console.log');
      expect(sanitizeFileName('com10.txt')).toBe('com10.txt');
      expect(sanitizeFileName('conin.txt')).toBe('conin.txt');
      expect(sanitizeFileName('a.con')).toBe('a.con');
    });

    it('hält die Längengrenze auch mit Präfix ein', () => {
      const result = sanitizeFileName(`nul.${'b'.repeat(15)}${'c'.repeat(400)}`);
      expect(result.length).toBeLessThanOrEqual(MAX_FILE_NAME_LENGTH);
      expect(result.startsWith('_nul')).toBe(true);
      const longStem = sanitizeFileName(`con ${'x'.repeat(300)}`);
      expect(longStem.length).toBeLessThanOrEqual(MAX_FILE_NAME_LENGTH);
    });

    it('erkennt Gerätenamen, die erst durch das Kürzen entstehen', () => {
      const result = sanitizeFileName(`con${' '.repeat(300)}x`);
      expect(result).toBe('_con');
    });
  });

  describe('Invarianten (deterministisch zufällige Eingaben)', () => {
    const pieces = [
      '.',
      '..',
      ' ',
      '  ',
      '\u00a0',
      '\u2003',
      '\t',
      '/',
      '\\',
      '<',
      ':',
      '*',
      'CON',
      'nul',
      'Aux',
      'com1',
      'COM¹',
      'LPT³',
      'CONIN$',
      'CONOUT$',
      'prn',
      'a',
      'bericht',
      '.txt',
      '.tar.gz',
      'é',
      '\u0301',
      '\u0000',
      'x'.repeat(30),
      '\u{1F600}',
      '\ud800',
    ];

    // Kleiner deterministischer Zufallsgenerator (mulberry32), damit Fehler reproduzierbar sind.
    function createRandom(seed: number): () => number {
      let state = seed;
      return () => {
        state = (state + 0x6d2b79f5) | 0;
        let t = Math.imul(state ^ (state >>> 15), 1 | state);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      };
    }

    function randomInput(random: () => number): string {
      const targetLength = Math.floor(random() * 1001);
      let value = '';
      while (value.length < targetLength) {
        const piece = pieces[Math.floor(random() * pieces.length)] ?? '';
        const repeat = random() < 0.1 ? 1 + Math.floor(random() * 50) : 1;
        value += piece.repeat(repeat);
      }
      return value.slice(0, targetLength);
    }

    const RESERVED = /^(con|prn|aux|nul|conin\$|conout\$|com[0-9¹²³]|lpt[0-9¹²³])$/i;
    // eslint-disable-next-line no-control-regex -- Steuerzeichen sollen gerade geprüft werden.
    const FORBIDDEN = /[\u0000-\u001f\u007f<>:"/\\|?*]/u;
    const LONE_SURROGATE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;

    // Liefert den Namen der ersten verletzten Invariante oder null. Bewusst ohne expect() pro
    // Prüfung: 3000 x 10 expect()-Aufrufe samt JSON.stringify der Eingabe als Kontext waren auf
    // langsamen CI-Runnern der Zeitfresser (#56); die Eingabe wird nur im Fehlerfall ausgegeben.
    function findViolation(result: string): string | null {
      const beforeFirstDot = (result.split('.')[0] ?? '').trimEnd();
      const checks: [string, boolean][] = [
        ['nicht leer', result.length > 0],
        ['maximale Länge', result.length <= MAX_FILE_NAME_LENGTH],
        ['kein Punkt/Leerraum am Ende', !/[.\s]$/u.test(result)],
        ['kein Punkt am Anfang', !/^\./u.test(result)],
        ['keine verbotenen Zeichen', !FORBIDDEN.test(result)],
        ['kein Leerraum/Punkt vor der Endung', !/[.\s]\.[^.]*$/u.test(result)],
        ['keine einzelnen Surrogate', !LONE_SURROGATE.test(result)],
        ['kein reservierter Gerätename', !RESERVED.test(beforeFirstDot)],
      ];
      const failed = checks.find(([, ok]) => !ok);
      return failed ? failed[0] : null;
    }

    it('hält alle Invarianten bei 3000 Eingaben ein', () => {
      const random = createRandom(20260101);
      for (let i = 0; i < 3000; i++) {
        const input = randomInput(random);
        const result = sanitizeFileName(input);
        const violation =
          findViolation(result) ?? (sanitizeFileName(result) === result ? null : 'idempotent');
        if (violation !== null) {
          expect.fail(`${violation}: ${JSON.stringify(input)} -> ${JSON.stringify(result)}`);
        }
      }
    });
  });
});
