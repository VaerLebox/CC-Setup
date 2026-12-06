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
    expect(result).toHaveLength(MAX_FILE_NAME_LENGTH);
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
});
