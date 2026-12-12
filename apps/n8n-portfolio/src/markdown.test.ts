import { describe, expect, it } from 'vitest';
import {
  MAX_MARKDOWN_BYTES,
  checkMarkdown,
  collectLinkTargets,
  findWorkshopReferences,
  resolveRelativeTarget,
} from './markdown.js';
import type { AllowedValue, Finding, FindingKind } from './types.js';

// Synthetische Werte, zusammengesetzt, damit kein Secret-Scanner die Testdatei meldet.
const FAKE_OPENAI = ['sk', '-test-FAKE', 'NOTREAL1234567890'].join('');
const FAKE_RANDOM = 'aB3xK9mQ2zL7vN4pR8tY1wE6uI0oH5sD';

const FILES = new Set([
  'README.md',
  'LICENSE',
  'CHANGELOG.md',
  'workflows/demo/README.md',
  'workflows/demo/workflow.json',
  'workflows/demo/screenshot.png',
]);

function check(
  text: string,
  options: { path?: string; exceptions?: AllowedValue[] } = {},
): Finding[] {
  return checkMarkdown(text, {
    path: options.path ?? 'README.md',
    files: FILES,
    exceptions: options.exceptions ?? [],
  });
}

function kinds(text: string, options: { path?: string; exceptions?: AllowedValue[] } = {}) {
  return check(text, options).map((item) => item.kind);
}

describe('text rules on the raw text (N-I2)', () => {
  const payloads: [string, string, FindingKind][] = [
    ['secret pattern', `key ${FAKE_OPENAI}`, 'secret-pattern'],
    ['high entropy', `token ${FAKE_RANDOM}`, 'high-entropy'],
    ['e-mail', 'write to someone@company.test', 'email'],
    ['local path', 'see /home/jane/project', 'local-path'],
    ['private url', 'open http://localhost:5678', 'private-url'],
    ['ip address', 'server 203.0.113.7', 'ip-address'],
  ];
  const contexts: [string, (payload: string) => string][] = [
    ['plain text', (payload) => `Hello\n${payload}\n`],
    ['a code block', (payload) => `Hello\n\n\`\`\`\n${payload}\n\`\`\`\n`],
    ['an HTML comment', (payload) => `Hello\n<!--\n${payload}\n-->\n`],
  ];

  for (const [rule, payload, kind] of payloads) {
    for (const [where, wrap] of contexts) {
      it(`finds ${rule} in ${where}`, () => {
        expect(kinds(wrap(payload))).toContain(kind);
      });
    }
  }

  it('allows example.* e-mail addresses', () => {
    expect(kinds('mail to someone@example.com')).toEqual([]);
  });

  it('finds values hidden behind Markdown escapes and HTML entities', () => {
    expect(kinds('mail jane\\@company.test')).toContain('email');
    expect(kinds('mail jane&#64;company.test')).toContain('email');
    expect(kinds('mail jane&#x40;company.test')).toContain('email');
    expect(kinds('mail jane&commat;company.test')).toContain('email');
  });

  it('reports the line number and masks the value (N-I8)', () => {
    const found = check(`one\ntwo\nkey ${FAKE_OPENAI}\n`);
    expect(found).toEqual([{ kind: 'secret-pattern', path: 'line 3', excerpt: 'sk-t…(29)' }]);
    expect(JSON.stringify(found)).not.toContain(FAKE_OPENAI);
  });
});

describe('exceptions with README.md:<line> (N-I2, N-T5)', () => {
  const mail = 'Contact: someone@company.test';
  const exception = (path: string, value = mail): AllowedValue => ({
    path,
    value,
    reason: 'Demo mailbox',
  });

  it('allows an e-mail on exactly that line', () => {
    expect(check(`one\n${mail}\n`, { exceptions: [exception('README.md:2')] })).toEqual([]);
  });

  it('does not allow the same value on another line', () => {
    const found = check(`${mail}\n${mail}\n`, { exceptions: [exception('README.md:2')] });
    expect(found.map((item) => `${item.kind} ${item.path}`)).toEqual(['email line 1']);
  });

  it('reports a stale or wrong exception as invalid-exception', () => {
    expect(kinds('nothing here\n', { exceptions: [exception('README.md:1')] })).toContain(
      'invalid-exception',
    );
    expect(kinds(`${mail}\n`, { exceptions: [exception('README.md:9')] })).toContain(
      'invalid-exception',
    );
    expect(kinds(`${mail}\n`, { exceptions: [exception('README.md:1', 'other')] })).toContain(
      'invalid-exception',
    );
  });

  it('ignores exceptions for workflow.json paths', () => {
    const found = check('plain\n', {
      exceptions: [exception('nodes[0].parameters.mail', 'someone@company.test')],
    });
    expect(found).toEqual([]);
  });

  it.each([
    ['secret pattern', `key ${FAKE_OPENAI}`, 'secret-pattern'],
    ['high entropy', `token ${FAKE_RANDOM}`, 'high-entropy'],
    ['private url', 'open http://localhost:5678', 'private-url'],
  ])('never allows a %s', (_name, line, kind) => {
    const found = kinds(`${line}\n`, { exceptions: [exception('README.md:1', line)] });
    expect(found).toContain(kind);
    expect(found).toContain('invalid-exception');
  });

  it.each(['VaerLebox', 'CC-Setup', 'cc-setup', 'github.com', '#33'])(
    'never allows the workshop reference %s',
    (term) => {
      const line = `see ${term}`;
      const found = kinds(`${line}\n`, { exceptions: [exception('README.md:1', line)] });
      expect(found).toContain('workshop-reference');
    },
  );
});

describe('workshop references (N-I14, N-T5)', () => {
  it.each([
    'VaerLebox',
    'vaerlebox',
    'CC-Setup',
    'cc-setup',
    'CC_SETUP',
    'cc setup',
    'github.com',
    'GitHub.com',
    'https://github.com/someone',
    'api.github.com',
    'fixed in #33',
    'PR #7',
  ])('finds %s', (text) => {
    expect(findWorkshopReferences(`line one\n${text}\n`)).toEqual([
      expect.objectContaining({ kind: 'workshop-reference', path: 'line 2' }),
    ]);
  });

  it('finds references hidden behind escapes and entities', () => {
    expect(findWorkshopReferences('Vaer&#76;ebox')).toHaveLength(1);
    expect(findWorkshopReferences('CC\\-Setup')).toHaveLength(1);
  });

  it.each([
    'a heading # Title',
    'color #abcdef and entity &#39;',
    'item#12345678',
    'see [section](#details)',
    'plain text about setup',
  ])('does not flag %s', (text) => {
    expect(findWorkshopReferences(text)).toEqual([]);
  });

  it('masks the value', () => {
    const [found] = findWorkshopReferences('VaerLebox');
    expect(found?.excerpt).toBe('Vaer…(9)');
  });

  it('is part of checkMarkdown', () => {
    expect(kinds('See https://github.com/someone for more.')).toContain('workshop-reference');
  });
});

describe('link and image targets (N-I9, N-E2)', () => {
  const rejected: [string, string][] = [
    ['http link', '[x](http://n8n.io)'],
    ['data link', '[x](data:text/html;base64,AAAA)'],
    ['javascript link', '[x](javascript:alert(1))'],
    ['protocol-relative link', '[x](//n8n.io/a)'],
    ['other host', '[x](https://example.com/a)'],
    ['subdomain of an allowed host', '[x](https://evil.n8n.io/a)'],
    ['lookalike host', '[x](https://n8n.io.evil.test/a)'],
    ['userinfo trick', '[x](https://n8n.io@evil.test/a)'],
    ['port', '[x](https://n8n.io:8443/a)'],
    ['mailto link', '[x](mailto:someone@example.com)'],
    ['escape upwards', '[x](../outside.md)'],
    ['escape via subfolder', '[x](workflows/../../outside.md)'],
    ['.github folder', '[x](.github/workflows/x.yml)'],
    ['.github with other case', '[x](.GitHub/x.yml)'],
    ['absolute path', '[x](/etc/passwd)'],
    ['backslash path', '[x](workflows\\demo\\README.md)'],
    ['missing file', '[x](workflows/demo/missing.md)'],
    ['empty target', '[x]()'],
    ['bad percent escape', '[x](%E0%A4%A)'],
    ['image from n8n.io', '![x](https://n8n.io/logo.png)'],
    ['image from another host', '![x](https://example.com/logo.png)'],
    ['image via http', '![x](http://img.shields.io/badge/a-b-green)'],
    [
      'dynamic badge',
      '![x](https://img.shields.io/badge/dynamic/json?url=https://n8n.io&query=$.a)',
    ],
    ['endpoint badge', '![x](https://img.shields.io/badge/endpoint?url=https://n8n.io/a.json)'],
    ['non-badge shields path', '![x](https://img.shields.io/github/stars/a/b)'],
    ['badge as link', '[x](https://img.shields.io/badge/a-b-green)'],
    ['relative image that is missing', '![x](workflows/demo/other.png)'],
  ];

  it.each(rejected)('rejects %s', (_name, text) => {
    expect(kinds(`${text}\n`)).toContain('markdown-link');
  });

  const accepted: [string, string][] = [
    ['relative file', '[x](workflows/demo/README.md)'],
    ['relative folder', '[x](workflows/demo)'],
    ['relative folder with slash', '[x](workflows/demo/)'],
    ['dot-slash path', '[x](./workflows/demo/README.md)'],
    ['anchor on a file', '[x](workflows/demo/README.md#setup)'],
    ['anchor on the page', '[x](#setup)'],
    ['percent-encoded path', '[x](workflows/demo/READ%4DE.md)'],
    ['title after the target', '[x](workflows/demo "Demo")'],
    ['n8n.io link', '[x](https://n8n.io/integrations)'],
    ['docs.n8n.io link', '[x](https://docs.n8n.io/workflows/)'],
    ['relative image', '![x](workflows/demo/screenshot.png)'],
    ['static badge', '![x](https://img.shields.io/badge/n8n-workflows-orange)'],
    ['badge inside a link', '[![x](https://img.shields.io/badge/a-b-green)](https://n8n.io)'],
    ['image inside a link', '[![x](workflows/demo/screenshot.png)](workflows/demo)'],
  ];

  it.each(accepted)('accepts %s', (_name, text) => {
    expect(check(`${text}\n`)).toEqual([]);
  });

  it('resolves relative targets against the folder of the file', () => {
    expect(
      check('[up](../../README.md) ![s](screenshot.png)\n', { path: 'workflows/demo/README.md' }),
    ).toEqual([]);
    expect(kinds('[up](../../../README.md)\n', { path: 'workflows/demo/README.md' })).toContain(
      'markdown-link',
    );
  });

  describe('syntaxes', () => {
    const bad = 'https://example.com/a';
    it.each([
      ['inline link', `[x](${bad})`],
      ['inline image', `![x](${bad})`],
      ['reference definition', `[x]: ${bad}`],
      ['reference definition in angle brackets', `[x]: <${bad}>`],
      ['indented reference definition', `   [x]: ${bad}`],
      ['autolink', `<${bad}>`],
      ['bare URL', `see ${bad} now`],
      ['bare URL with trailing dot', `see ${bad}.`],
      ['bare www address', 'see www.example.com now'],
      ['HTML href', `<a href="${bad}">x</a>`],
      ['HTML href single quotes', `<a href='${bad}'>x</a>`],
      ['HTML href unquoted', `<a href=${bad}>x</a>`],
      ['HTML href in upper case', `<A HREF="${bad}">x</A>`],
      ['HTML src', `<img src="${bad}" alt="x">`],
      ['HTML src on a new line', `<img\n  src="${bad}"\n  alt="x">`],
      ['srcset with one candidate', `<img srcset="${bad} 2x" alt="x">`],
      ['source srcset', `<picture><source srcset="${bad}"></picture>`],
    ])('finds a bad target in %s', (_name, text) => {
      expect(kinds(`${text}\n`)).toContain('markdown-link');
    });

    it('checks every srcset candidate', () => {
      const text = `<img srcset="workflows/demo/screenshot.png 1x, https://example.com/b.png 2x" alt="x">`;
      expect(kinds(text)).toContain('markdown-link');
      const good =
        '<img srcset="workflows/demo/screenshot.png 1x, workflows/demo/screenshot.png 2x" alt="x">';
      expect(check(good)).toEqual([]);
      const third =
        '<img srcset="workflows/demo/screenshot.png 1x,workflows/demo/screenshot.png 2x,data:image/png;base64,AAAA 3x">';
      expect(kinds(third)).toContain('markdown-link');
    });

    it('does not report a target twice as bare URL', () => {
      const found = check('![x](https://example.com/a.png)\n');
      expect(found.filter((item) => item.kind === 'markdown-link')).toHaveLength(1);
    });

    it('accepts a static badge defined by reference', () => {
      const text = '![n8n][badge]\n\n[badge]: https://img.shields.io/badge/n8n-workflows-orange\n';
      expect(check(text)).toEqual([]);
    });

    it('does not treat a footnote definition as a link', () => {
      expect(check('Text[^1]\n\n[^1]: A note about setup.\n')).toEqual([]);
    });

    it('reports the line and masks the target', () => {
      const found = check('one\n\n[x](https://example.com/secret-path)\n');
      expect(found).toEqual([{ kind: 'markdown-link', path: 'line 3', excerpt: 'http…(31)' }]);
    });
  });

  it('collects targets of all syntaxes with image flag and line', () => {
    const text = ['[a](one.md)', '![b](two.png)', '[c]: three.md', '<https://n8n.io>'].join('\n');
    expect(collectLinkTargets(text)).toEqual([
      { value: 'one.md', image: false, line: 1 },
      { value: 'two.png', image: true, line: 2 },
      { value: 'https://n8n.io', image: false, line: 4 },
      { value: 'three.md', image: false, line: 3 },
    ]);
  });

  it('resolveRelativeTarget normalizes and refuses unsafe paths', () => {
    expect(resolveRelativeTarget('a/../b.md', 'README.md')).toBe('b.md');
    expect(resolveRelativeTarget('./', 'README.md')).toBe('.');
    expect(resolveRelativeTarget('..', 'README.md')).toBeUndefined();
    expect(resolveRelativeTarget('a\u0000b', 'README.md')).toBeUndefined();
    expect(resolveRelativeTarget('x/.github/y', 'README.md')).toBeUndefined();
  });
});

describe('HTML allowlist (N-E2)', () => {
  it('accepts the allowed tags and attributes', () => {
    const html = [
      '<p align="center">',
      '<a href="workflows/demo"><img src="workflows/demo/screenshot.png" width="280" height="100" alt="x"></a>',
      '<br>',
      '</p>',
      '<picture><source media="(prefers-color-scheme: dark)" srcset="workflows/demo/screenshot.png"><img src="workflows/demo/screenshot.png" alt="x"></picture>',
      'H<sub>2</sub>O and x<sup>2</sup>',
      '<details><summary>More</summary>Text</details>',
      '<br/>',
    ].join('\n');
    expect(check(`${html}\n`)).toEqual([]);
  });

  it.each([
    ['script', '<script>alert(1)</script>'],
    ['script with src', '<script src="workflows/demo/README.md"></script>'],
    ['iframe', '<iframe src="workflows/demo/README.md"></iframe>'],
    ['object', '<object data="x"></object>'],
    ['style tag', '<style>a{}</style>'],
    ['link tag', '<link rel="stylesheet" href="workflows/demo/README.md">'],
    ['meta tag', '<meta http-equiv="refresh" content="0">'],
    ['form', '<form action="x"></form>'],
    ['svg', '<svg onload="x"></svg>'],
    ['upper-case script', '<SCRIPT>x</SCRIPT>'],
    ['style attribute', '<p style="color:red">x</p>'],
    ['onerror attribute', '<img src="workflows/demo/screenshot.png" onerror="x">'],
    ['onclick attribute', '<a href="workflows/demo" onclick="x">x</a>'],
    ['id attribute', '<p id="x">x</p>'],
    ['class attribute', '<p class="x">x</p>'],
    ['data attribute', '<p data-x="1">x</p>'],
    ['xlink:href attribute', '<a xlink:href="workflows/demo">x</a>'],
    ['closing tag of a forbidden element', '</iframe>'],
    ['doctype', '<!DOCTYPE html>'],
    ['processing instruction', '<?php echo 1; ?>'],
    ['CDATA', '<![CDATA[x]]>'],
    ['unterminated comment', '<!-- never closed'],
    ['unterminated attribute value', '<p align="center>x'],
    ['unterminated tag', '<p align="center"'],
    ['broken attribute syntax', '<p "x">x</p>'],
  ])('rejects %s', (_name, html) => {
    expect(kinds(`${html}\n`)).toContain('markdown-html');
  });

  it('accepts comments but still checks their text', () => {
    expect(check('<!-- note for editors -->\n')).toEqual([]);
    expect(kinds(`<!-- ${FAKE_OPENAI} -->\n`)).toContain('secret-pattern');
  });

  it('does not take autolinks or comparisons for tags', () => {
    expect(check('<https://n8n.io> and 1 < 2 and a <3\n')).toEqual([]);
  });

  it('reports the line of the tag', () => {
    const found = check('one\n\n<iframe src="x"></iframe>\n');
    expect(found.filter((item) => item.kind === 'markdown-html')[0]?.path).toBe('line 3');
  });
});

describe('size and runtime limits (N-D1, N-D2)', () => {
  it('accepts up to 100 KB and rejects more', () => {
    expect(MAX_MARKDOWN_BYTES).toBe(100 * 1024);
    expect(check('a '.repeat(MAX_MARKDOWN_BYTES / 2))).toEqual([]);
    expect(check('a '.repeat(MAX_MARKDOWN_BYTES / 2 + 1))).toEqual([
      { kind: 'too-large', path: '', excerpt: 'file' },
    ]);
  });

  it('counts bytes, not characters', () => {
    expect(kinds('ä'.repeat(MAX_MARKDOWN_BYTES / 2 + 1))).toEqual(['too-large']);
  });

  function randomText(length: number): string {
    const alphabet = 'ab c<>[]()!#"\'=/\n:.-_&;@\\';
    let state = 12345;
    let out = '';
    for (let i = 0; i < length; i++) {
      state = (state * 1103515245 + 12345) % 2147483648;
      out += alphabet.charAt(state % alphabet.length);
    }
    return out;
  }

  const SIZE = MAX_MARKDOWN_BYTES - 16;

  // Load-independent ReDoS guard: compares the runtime for n and 4n bytes instead of
  // using an absolute limit. Linear work gives about 4x, quadratic 16x, cubic 64x.
  // The minimum of several runs filters out CI load spikes.
  const MAX_GROWTH = 10;
  const RUNS = 3;
  // Several runs of 100 KB add up on slow CI runners, so the default 5 s is too tight.
  const TIMEOUT_MS = 60_000;

  function minDuration(make: (length: number) => string, length: number): number {
    const text = make(length);
    check(text); // warm-up
    let best = Infinity;
    for (let i = 0; i < RUNS; i++) {
      const started = performance.now();
      check(text);
      best = Math.min(best, performance.now() - started);
    }
    return best;
  }

  function growth(make: (length: number) => string): number {
    const small = Math.max(minDuration(make, SIZE / 4), 0.05);
    return minDuration(make, SIZE) / small;
  }

  it(
    'scales linearly for links and HTML in 100 KB of random text',
    () => {
      expect(growth(randomText)).toBeLessThan(MAX_GROWTH);
    },
    TIMEOUT_MS,
  );

  it.each([
    ['open brackets', '['],
    ['link starts', '](a'],
    ['tag starts', '<a x="'],
    ['single-quoted attribute starts', "<a x='"],
    ['unterminated tags', '<a '],
    ['angle brackets', '<'],
    ['exclamation marks', '<!'],
    ['autolink starts', '<a:'],
    ['reference definitions', '[a]: '],
    ['scheme starts', 'a://'],
    ['www starts', 'www.'],
    ['backslashes', '\\'],
    ['entities', '&#6'],
  ])(
    'scales linearly on repeated %s',
    (_name, unit) => {
      expect(growth((length) => unit.repeat(Math.floor(length / unit.length)))).toBeLessThan(
        MAX_GROWTH,
      );
    },
    TIMEOUT_MS,
  );
});
