import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { checkJsonTexts, checkPlainText, checkWorkflow } from './check.js';
import { MAX_GROWTH, TIMEOUT_MS, measureGrowth } from './growth.test-helper.js';
import { sanitizeWorkflow } from './sanitize.js';
import type { Finding, FindingKind, WorkflowMeta } from './types.js';

const here = path.dirname(fileURLToPath(import.meta.url));

// Synthetische Werte, zusammengesetzt, damit kein Secret-Scanner die Testdatei meldet.
const FAKE_OPENAI = ['sk', '-test-FAKE', 'NOTREAL1234567890'].join('');
const FAKE_GITHUB = ['gh', 'p_', 'FAKEFAKEFAKEFAKEFAKE0123456789ab'].join('');
const FAKE_PAT = ['github', '_pat_', 'FAKEFAKEFAKEFAKEFAKE0123'].join('');
const FAKE_SLACK = ['xo', 'xb-', '0000000000-FAKEFAKEFAKE'].join('');
const FAKE_AWS = ['AK', 'IA', 'FAKEFAKEFAKEFAKE'].join('');
const FAKE_GOOGLE = ['AI', 'za', 'FAKEFAKEFAKEFAKEFAKEFAKEFAKEFAKEFAKE0'].join('');
const FAKE_JWT = ['ey', 'JFAKEHEAD.', 'ey', 'JFAKEBODY.fakesig'].join('');
const FAKE_PEM = ['-----BEGIN ', 'PRIVATE KEY', '-----'].join('');
const FAKE_RANDOM = 'aB3xK9mQ2zL7vN4pR8tY1wE6uI0oH5sD';

function makeMeta(allowedValues: WorkflowMeta['allowedValues'] = []): WorkflowMeta {
  return {
    slug: 'demo',
    requiredCredentials: [],
    origin: 'new',
    allowedValues,
  };
}

function makeWorkflow(parameters: Record<string, unknown>, extra: Record<string, unknown> = {}) {
  return {
    name: 'Demo',
    nodes: [
      {
        id: 'n1',
        name: 'Node',
        type: 'n8n-nodes-base.set',
        typeVersion: 1,
        position: [0, 0],
        parameters,
      },
    ],
    connections: {},
    settings: { executionOrder: 'v1' },
    ...extra,
  };
}

function kinds(findings: Finding[]): FindingKind[] {
  return findings.map((item) => item.kind);
}

function check(parameters: Record<string, unknown>, meta = makeMeta()): Finding[] {
  return checkWorkflow(makeWorkflow(parameters), meta);
}

describe('checkWorkflow: clean input', () => {
  it('has no findings for a clean workflow', () => {
    const findings = check({
      url: 'https://api.example.com/v1/items',
      text: 'Hello user@example.com, node-1 and 123e4567-e89b-42d3-a456-426614174000',
      code: 'return items.map((item) => item.json);',
    });
    expect(findings).toEqual([]);
  });

  it('has no findings for the sanitized synthetic export', () => {
    const raw: unknown = JSON.parse(
      fs.readFileSync(path.join(here, '..', 'fixtures', 'raw-export.json'), 'utf8'),
    );
    const { workflow, findings } = sanitizeWorkflow(raw);
    expect(findings).toEqual([]);
    expect(checkWorkflow(workflow, makeMeta())).toEqual([]);
  });

  it('accepts the sanitizer placeholder for URL credentials', () => {
    expect(check({ url: 'https://YOUR_USER:YOUR_PASSWORD@api.example.com/x' })).toEqual([]);
  });

  it('accepts a placeholder bearer token and template hosts', () => {
    expect(check({ a: 'Bearer YOUR_API_TOKEN', b: 'https://{{ $json.host }}/path' })).toEqual([]);
  });
});

describe('checkWorkflow: one finding per kind', () => {
  const cases: [FindingKind, string][] = [
    ['secret-pattern', `key ${FAKE_OPENAI}`],
    ['secret-pattern', FAKE_GITHUB],
    ['secret-pattern', FAKE_PAT],
    ['secret-pattern', FAKE_SLACK],
    ['secret-pattern', FAKE_AWS],
    ['secret-pattern', FAKE_GOOGLE],
    ['secret-pattern', FAKE_JWT],
    ['secret-pattern', `Bearer ${FAKE_RANDOM.slice(0, 12)}`],
    ['secret-pattern', FAKE_PEM],
    ['high-entropy', `value=${FAKE_RANDOM}`],
    ['email', 'contact jane.doe@company.test please'],
    ['private-url', 'http://localhost:5678/x'],
    ['private-url', 'http://127.0.0.1:5678/x'],
    ['private-url', 'http://192.168.1.20/x'],
    ['private-url', 'http://172.20.0.1/x'],
    ['private-url', 'http://printer.local/x'],
    ['private-url', 'https://svc.internal/x'],
    ['private-url', 'https://abc.ngrok-free.app/x'],
    ['private-url', 'https://abc.trycloudflare.com/x'],
    ['private-url', 'https://tenant.app.n8n.cloud/webhook/x'],
    ['private-url', 'https://api.example.com/webhook/123e4567-e89b-42d3-a456-426614174000'],
    ['private-url', 'https://[::1]:8080/x'],
    ['private-url', 'connect to localhost now'],
    ['unknown-host', 'https://api.somevendor.test/v1'],
    ['local-path', 'C:\\Users\\someone\\file.txt'],
    ['local-path', 'open /home/someone/file.txt'],
    ['local-path', 'cd /mnt/c/Users/someone'],
    ['ip-address', 'server 8.8.8.8 is up'],
  ];

  it.each(cases)('reports %s for %j', (kind, text) => {
    const findings = check({ value: text });
    expect(kinds(findings)).toContain(kind);
    expect(findings.every((item) => item.path.length > 0)).toBe(true);
  });

  it('does not flag lookalikes', () => {
    const findings = check({
      a: 'https://api.example.com/home/page and risk-assessment',
      b: 'version 1.2.3.4.5',
      c: 'sk-short',
      d: 'a-long-but-boring-path-segment-with-only-words-in-it',
    });
    expect(findings).toEqual([]);
  });

  it('reports an IPv6 address', () => {
    expect(kinds(check({ value: '2001:db8:0:0:0:0:0:1' }))).toContain('ip-address');
  });

  it('reports findings in keys, notes and Code-node source', () => {
    const workflow = makeWorkflow(
      { jsCode: `const key = "${FAKE_OPENAI}";`, [FAKE_GITHUB]: 1 },
      { connections: { [FAKE_OPENAI]: {} } },
    );
    const node = workflow.nodes[0];
    if (node === undefined) throw new Error('fixture');
    Object.assign(node, { notes: `mail me at someone@company.test` });
    const paths = checkWorkflow(workflow, makeMeta()).map((item) => `${item.kind}@${item.path}`);
    expect(paths).toContain('secret-pattern@nodes[0].parameters.jsCode');
    expect(paths).toContain('email@nodes[0].notes');
    expect(
      paths.some((item) => item.startsWith('secret-pattern@nodes[0].parameters.[key#1]')),
    ).toBe(true);
    expect(paths.some((item) => item.startsWith('secret-pattern@connections.[key#0]'))).toBe(true);
    expect(JSON.stringify(paths)).not.toContain(FAKE_GITHUB);
    expect(JSON.stringify(paths)).not.toContain(FAKE_OPENAI);
  });
});

describe('checkWorkflow: URL credentials (#49)', () => {
  const cases = [
    'postgres://user:secret@db.example.com/app',
    'https://us@er:pa/ss@example.com/x',
    'https://user%3Aname:pw@example.com/x',
    'https://user:pa ss@example.com/x',
    'https://user:pa"ss@example.com/x',
    'https://user:pa?ss#frag@example.com/x',
    'redis://:onlypassword@example.com:6379',
  ];
  it.each(cases)('reports %j', (url) => {
    expect(kinds(check({ url }))).toContain('secret-pattern');
  });

  it('does not report valid URLs with ports or an @ in query, path or fragment', () => {
    const findings = check({
      a: 'https://api.example.com:8443/v1/items',
      b: 'https://api.example.com/v1?mail=user@example.com',
      c: 'https://api.example.com/@handle',
      d: 'https://api.example.com/v1#user@example.com',
    });
    expect(findings).toEqual([]);
  });

  it('cannot be allowed through allowedValues', () => {
    const url = 'postgres://user:secret@db.example.com/app';
    const findings = check(
      { url },
      makeMeta([{ path: 'nodes[0].parameters.url', value: url, reason: 'no' }]),
    );
    expect(kinds(findings)).toEqual(
      expect.arrayContaining(['secret-pattern', 'invalid-exception']),
    );
  });
});

describe('checkWorkflow: structure and size', () => {
  it('reports unknown workflow and node fields', () => {
    const workflow = makeWorkflow({}, { pinData: {}, surprise: 1 });
    Object.assign(workflow.nodes[0] ?? {}, { credentials: {} });
    const paths = checkWorkflow(workflow, makeMeta()).map((item) => item.path);
    expect(paths).toEqual(expect.arrayContaining(['pinData', 'surprise', 'nodes[0].credentials']));
  });

  it.each([
    'description',
    'sourceWorkflowId',
    'triggerCount',
    'parentFolder',
    'zz-random-field-91',
  ])('still reports unknown top-level field %s', (field) => {
    const workflow = makeWorkflow({}, { [field]: 1 });
    const found = checkWorkflow(workflow, makeMeta());
    expect(found).toEqual(
      expect.arrayContaining([expect.objectContaining({ kind: 'unknown-field', path: field })]),
    );
  });

  it('reports invalid shapes', () => {
    expect(kinds(checkWorkflow('text', makeMeta()))).toEqual(['unknown-field']);
    expect(kinds(checkWorkflow({}, makeMeta())).length).toBe(4);
    const workflow = makeWorkflow({}, { settings: { executionOrder: 'v9', timezone: 'x' } });
    const paths = checkWorkflow(workflow, makeMeta()).map((item) => item.path);
    expect(paths).toEqual(['settings.executionOrder', 'settings.timezone']);
  });

  it('reports malformed nodes', () => {
    const bad = {
      name: 'X',
      connections: {},
      settings: {},
      nodes: [
        'not-an-object',
        {
          id: 1,
          name: 'n',
          type: 't',
          typeVersion: 'one',
          position: [0],
          parameters: [],
          notes: 5,
          disabled: 'yes',
          maxTries: 'many',
          onError: 'explode',
        },
      ],
    };
    const paths = checkWorkflow(bad, makeMeta()).map((item) => item.path);
    expect(paths).toEqual(
      expect.arrayContaining([
        'nodes[0]',
        'nodes[1].id',
        'nodes[1].typeVersion',
        'nodes[1].position',
        'nodes[1].parameters',
        'nodes[1].notes',
        'nodes[1].disabled',
        'nodes[1].maxTries',
        'nodes[1].onError',
      ]),
    );
  });

  it('reports forbidden keys and masks unsafe keys in paths', () => {
    const raw = JSON.parse(
      '{"name":"X","connections":{},"settings":{},"nodes":[],"__proto__":{"a":1},"weird key!":1}',
    ) as unknown;
    const findings = checkWorkflow(raw, makeMeta());
    expect(findings.map((item) => item.path)).toEqual(
      expect.arrayContaining(['__proto__', '[key#5]']),
    );
  });

  it('rejects documents above 1 MB', () => {
    const findings = check({ text: 'a '.repeat(600_000) });
    expect(findings).toEqual([{ kind: 'too-large', path: '', excerpt: 'docu…(8)' }]);
  });

  it('rejects documents that are nested too deeply', () => {
    let value: unknown = 'x';
    for (let i = 0; i < 100; i++) value = { a: value };
    expect(kinds(checkWorkflow(value, makeMeta()))).toEqual(['unknown-field']);
  });
});

describe('checkWorkflow: allowedValues', () => {
  const url = 'https://api.somevendor.test/v1';

  it('suppresses a finding with exact path and value', () => {
    const meta = makeMeta([{ path: 'nodes[0].parameters.url', value: url, reason: 'Public API' }]);
    expect(check({ url }, meta)).toEqual([]);
  });

  it('does not suppress when the path differs', () => {
    const meta = makeMeta([{ path: 'nodes[0].parameters.other', value: url, reason: 'x' }]);
    const found = kinds(check({ url }, meta));
    expect(found).toEqual(expect.arrayContaining(['unknown-host', 'invalid-exception']));
  });

  it('does not suppress when the value differs (and flags the stale entry)', () => {
    const meta = makeMeta([
      { path: 'nodes[0].parameters.url', value: 'https://api.otherhost.test/v1', reason: 'x' },
    ]);
    const found = checkWorkflow(makeWorkflow({ url }), meta);
    expect(kinds(found)).toEqual(expect.arrayContaining(['unknown-host', 'invalid-exception']));
    expect(found.find((item) => item.kind === 'invalid-exception')?.path).toBe('allowedValues[0]');
  });

  it('flags a stale exception whose path no longer exists', () => {
    const meta = makeMeta([{ path: 'nodes[9].parameters.url', value: url, reason: 'x' }]);
    expect(kinds(check({ url: 'https://api.example.com' }, meta))).toEqual(['invalid-exception']);
  });

  it.each([
    ['secret-pattern', `key ${FAKE_OPENAI}`],
    ['high-entropy', FAKE_RANDOM],
  ] as const)('cannot allow %s findings', (kind, value) => {
    const meta = makeMeta([{ path: 'nodes[0].parameters.value', value, reason: 'trust me' }]);
    const found = kinds(check({ value }, meta));
    expect(found).toContain(kind);
    expect(found).toContain('invalid-exception');
  });

  it('keeps other kinds in the same string flagged', () => {
    const value = `${url} and ${FAKE_OPENAI}`;
    const meta = makeMeta([{ path: 'nodes[0].parameters.value', value, reason: 'x' }]);
    expect(kinds(check({ value }, meta))).toContain('secret-pattern');
  });
});

describe('masking', () => {
  it('never returns a full secret in findings', () => {
    const secrets = [FAKE_OPENAI, FAKE_GITHUB, FAKE_AWS, FAKE_JWT, FAKE_RANDOM, FAKE_PEM];
    const findings = check({ a: secrets.join(' | '), b: 'someone@company.test' });
    expect(findings.length).toBeGreaterThan(5);
    const output = JSON.stringify(findings);
    for (const secret of [...secrets, 'someone@company.test']) {
      expect(output).not.toContain(secret);
      expect(output).not.toContain(secret.slice(0, 12));
    }
    expect(findings.every((item) => /^.{0,4}…\(\d+\)$/u.test(item.excerpt))).toBe(true);
  });

  it('replaces control characters in excerpts', () => {
    const findings = check({ a: '\u001b[31m\nsomeone@company.test' });
    expect(findings.find((item) => item.kind === 'email')?.excerpt).toBe('some…(20)');
    const control = checkPlainText('x\u001b[2Jroot@company.test');
    expect(control.every((item) => !item.excerpt.includes('\u001b'))).toBe(true);
  });
});

describe('performance (N-D2)', () => {
  function randomText(length: number): string {
    let seed = 42;
    let out = '';
    for (let i = 0; i < length; i++) {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      out += String.fromCharCode(32 + (seed % 95));
    }
    return out;
  }

  // Wachstumsprüfung statt absoluter Zeit (gemeinsame Hilfsfunktion), plus großzügige Obergrenze.
  const MAX_ABSOLUTE_MS = 10_000;

  function expectLinear(make: (length: number) => string, length: number): void {
    const { ratio, largeMs } = measureGrowth(make, length, (text) => {
      checkWorkflow(makeWorkflow({ text }), makeMeta());
    });
    expect(ratio).toBeLessThan(MAX_GROWTH);
    expect(largeMs).toBeLessThan(MAX_ABSOLUTE_MS);
  }

  it(
    'scales linearly for 1 MB of random text',
    () => {
      expectLinear(randomText, 1_000_000);
    },
    TIMEOUT_MS,
  );

  it(
    'scales linearly on adversarial repetitive input',
    () => {
      const unit = ['://:@', 'a@', 'http://', 'A'.repeat(40), '1.1.1.', 'C:\\'].join(' ');
      expectLinear(
        (length) => unit.repeat(Math.ceil(length / unit.length)).slice(0, length),
        900_000,
      );
    },
    TIMEOUT_MS,
  );
});

describe('companion texts (N-I2)', () => {
  const bad: [string, string][] = [
    ['secret', FAKE_OPENAI],
    ['entropy', FAKE_RANDOM],
    ['email', 'mail jane@company.test'],
    ['path', '/home/someone/x'],
    ['url', 'http://localhost:5678'],
    ['ip', '10.1.2.3'],
  ];

  it.each(bad)('flags %s in JSON texts with the JSON path', (_name, text) => {
    const findings = checkJsonTexts({ steps: ['fine', text] });
    expect(findings.length).toBeGreaterThan(0);
    expect(findings.every((item) => item.path === 'steps[1]')).toBe(true);
  });

  it.each(bad)('flags %s in plain text with the line number', (_name, text) => {
    const findings = checkPlainText(`# Changelog\n\n${text}\n`);
    expect(findings.length).toBeGreaterThan(0);
    expect(findings.every((item) => item.path === 'line 3')).toBe(true);
  });

  it('allows unknown public hosts and example addresses in companion texts', () => {
    expect(checkJsonTexts({ a: 'See https://docs.somevendor.test and me@example.org' })).toEqual(
      [],
    );
    expect(checkPlainText('## 1.0.0\n- First release\r\n')).toEqual([]);
  });

  it('honors ignored paths and flags keys', () => {
    const root = { allowedValues: [{ value: 'someone@company.test' }] };
    expect(checkJsonTexts(root, new Set(['allowedValues[0].value']))).toEqual([]);
    expect(checkJsonTexts({ [FAKE_OPENAI]: 'x' }).length).toBe(1);
  });

  it('stops on deeply nested JSON', () => {
    let value: unknown = 'x';
    for (let i = 0; i < 100; i++) value = { a: value };
    expect(kinds(checkJsonTexts(value))).toEqual(['unknown-field']);
  });
});
