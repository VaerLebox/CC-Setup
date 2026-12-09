import { describe, expect, it } from 'vitest';
import { checkPlainText, checkWorkflow } from './check.js';
import type { WorkflowMeta } from './types.js';

// Synthetische Werte; die Basic-Daten sind base64 von "admin:secretpass".
const BASIC = ['Basic ', 'YWRtaW46c2VjcmV0cGFzcw=='].join('');

function makeMeta(allowedValues: WorkflowMeta['allowedValues'] = []): WorkflowMeta {
  return {
    slug: 'demo',
    title: 'Demo',
    summary: 'S',
    problem: 'P',
    solution: 'S',
    steps: [],
    setup: [],
    requiredCredentials: [],
    origin: 'new',
    allowedValues,
  };
}

function workflow(parameters: Record<string, unknown>, extra: Record<string, unknown> = {}) {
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
        ...extra,
      },
    ],
    connections: {},
    settings: { executionOrder: 'v1' },
  };
}

function kinds(parameters: Record<string, unknown>, meta = makeMeta()): string[] {
  return checkWorkflow(workflow(parameters), meta).map((item) => item.kind);
}

describe('H1: Basic auth credentials', () => {
  it('flags a Basic header in a workflow string', () => {
    expect(kinds({ a: `Authorization: '${BASIC}'` })).toContain('secret-pattern');
  });

  it('flags a Basic header in a node note and in companion text', () => {
    const found = checkWorkflow(workflow({}, { notes: BASIC }), makeMeta());
    expect(found.map((item) => item.kind)).toContain('secret-pattern');
    expect(checkPlainText(`Use ${BASIC} here`).map((item) => item.kind)).toContain(
      'secret-pattern',
    );
  });

  it('cannot be allowed through allowedValues', () => {
    const meta = makeMeta([{ path: 'nodes[0].parameters.a', value: BASIC, reason: 'x' }]);
    expect(kinds({ a: BASIC }, meta)).toEqual(['secret-pattern', 'invalid-exception']);
  });

  it('ignores the YOUR_ placeholder and ordinary prose', () => {
    expect(kinds({ a: 'Authorization: Basic YOUR_BASIC_TOKEN' })).toEqual([]);
    expect(kinds({ a: 'Basic Configuration of the node' })).toEqual([]);
  });
});

describe('M1: an exception covers exactly one finding', () => {
  const value = 'mail marc.real@gmx.de via 8.8.8.8 and https://partner.somevendor.test/hook';

  it('rejects an exception for a string with several findings', () => {
    const meta = makeMeta([{ path: 'nodes[0].parameters.a', value, reason: 'partner api' }]);
    const found = kinds({ a: value }, meta);
    expect(found).toContain('invalid-exception');
    expect(found).toContain('email');
  });

  it('rejects an exception for a very long string', () => {
    const long = `${'x '.repeat(200)}someone@company.test`;
    const meta = makeMeta([{ path: 'nodes[0].parameters.a', value: long, reason: 'x' }]);
    expect(kinds({ a: long }, meta)).toContain('invalid-exception');
  });

  it('accepts an exception for a single finding', () => {
    const single = 'https://api.somevendor.test/v1';
    const meta = makeMeta([{ path: 'nodes[0].parameters.a', value: single, reason: 'x' }]);
    expect(kinds({ a: single }, meta)).toEqual([]);
  });
});

describe('M2: private addresses cannot be allowed', () => {
  it('rejects an exception for a private-url', () => {
    const url = 'http://192.168.178.20/x';
    const meta = makeMeta([{ path: 'nodes[0].parameters.a', value: url, reason: 'x' }]);
    const found = kinds({ a: url }, meta);
    expect(found).toContain('private-url');
    expect(found).toContain('invalid-exception');
  });

  it.each([
    'https://nas.fritz.box/x',
    'https://abc.myfritz.net/x',
    'https://printer.home.arpa/x',
    'https://pc.tail1234.ts.net/x',
    'https://marc.duckdns.org/hook',
    'https://a.dynv6.net/x',
    'https://a.ddns.net/x',
    'https://a.no-ip.org/x',
    'https://fritz.box/',
  ])('classifies %s as private-url', (url) => {
    expect(kinds({ a: url })).toEqual(['private-url']);
  });
});

describe('N2: second line of defence without the sanitizer', () => {
  it('flags a password remainder behind the URL placeholder', () => {
    expect(kinds({ a: 'https://YOUR_USER:YOUR_PASSWORD@ss@host.test/x' })).toContain(
      'secret-pattern',
    );
  });

  it('still accepts the plain placeholder', () => {
    expect(kinds({ a: 'https://YOUR_USER:YOUR_PASSWORD@api.example.com/x' })).toEqual([]);
  });

  it('flags a bare UUID as webhook path but not elsewhere', () => {
    const uuid = '123e4567-e89b-42d3-a456-426614174000';
    expect(kinds({ path: uuid })).toContain('high-entropy');
    expect(kinds({ other: uuid })).toEqual([]);
    expect(kinds({ path: 'my-hook' })).toEqual([]);
  });
});

describe('N3: more detections', () => {
  it.each(['\\\\NAS\\share\\file', '\\\\\\\\NAS\\\\share'])('flags UNC path %s', (value) => {
    expect(kinds({ a: value })).toContain('local-path');
  });

  it.each(['fe80::1', '2001:db8::1', '[fe80::1]', '::1'])('flags IPv6 %s', (value) => {
    expect(kinds({ a: `host ${value} up` })).toContain('ip-address');
  });

  it('does not flag regex escapes or times', () => {
    expect(kinds({ a: '^\\\\w\\\\s+$ at 12:30:45 and std::vector' })).toEqual([]);
  });
});

describe('round 2 review fixes', () => {
  const path = 'nodes[0].parameters.a';

  it.each([
    'https://partner-api.de/x?mail=marc.real@gmx.de',
    'https://partner-api.de/x?ip=10.0.0.5',
    'https://partner-api.de/x?p=C:\\Users\\marc\\secret.txt',
    'https://partner-api.de/x?h=fe80::1',
  ])('does not release findings nested in an excepted URL: %s', (value) => {
    const meta = makeMeta([{ path, value, reason: 'partner api' }]);
    expect(kinds({ a: value }, meta)).toContain('invalid-exception');
  });

  it('flags a private URL nested in an unknown-host URL', () => {
    const value = 'https://partner-api.de/x?u=https://marc.duckdns.org/hook';
    expect(kinds({ a: value })).toContain('private-url');
    const meta = makeMeta([{ path, value, reason: 'x' }]);
    expect(kinds({ a: value }, meta)).toContain('invalid-exception');
  });

  it('flags lowercase basic auth but not prose', () => {
    expect(kinds({ a: 'basic YWRtaW46c2VjcmV0cGFzcw==' })).toContain('secret-pattern');
    expect(kinds({ a: 'basic configuration of the node' })).toEqual([]);
  });
});
