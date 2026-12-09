import { describe, expect, it } from 'vitest';
import { PortfolioInputError } from './guards.js';
import { MAX_DEPTH, sanitizeWorkflow } from './sanitize.js';

function errorMessage(input: unknown): string {
  try {
    sanitizeWorkflow(input);
  } catch (error) {
    return (error as Error).message;
  }
  throw new Error('expected sanitizeWorkflow to throw');
}

function wrapNode(parameters: Record<string, unknown>): Record<string, unknown> {
  return {
    name: 'WF',
    nodes: [
      {
        id: 'a',
        name: 'n',
        type: 'n8n-nodes-base.httpRequest',
        typeVersion: 1,
        position: [0, 0],
        parameters,
      },
    ],
    connections: {},
  };
}

function paramsOf(raw: unknown): Record<string, unknown> {
  const node = sanitizeWorkflow(raw).workflow.nodes[0];
  if (node === undefined) {
    throw new Error('missing node');
  }
  return node.parameters;
}

describe('sanitizeWorkflow – URL credentials and query secrets (H1, H2)', () => {
  it.each([
    ['plain', 'https://admin:hunter2@host.test/x', 'https://YOUR_USER:YOUR_PASSWORD@host.test/x'],
    [
      'special characters',
      'https://admin:S3cr!t#$%@host.test/x',
      'https://YOUR_USER:YOUR_PASSWORD@host.test/x',
    ],
    ['at sign in password', 'ftp://u:p@ss@host.test', 'ftp://YOUR_USER:YOUR_PASSWORD@host.test'],
    [
      'slash and question mark in password',
      'https://u:pa/ss?x@host.test/x',
      'https://YOUR_USER:YOUR_PASSWORD@host.test/x',
    ],
    ['user only', 'https://admin@host.test/x', 'https://YOUR_USER:YOUR_PASSWORD@host.test/x'],
    [
      'inside text',
      'call https://u:pw@host.test/a now',
      'call https://YOUR_USER:YOUR_PASSWORD@host.test/a now',
    ],
  ])('replaces userinfo (%s), keeps the host, kind secret-url', (_label, url, expected) => {
    const result = sanitizeWorkflow(wrapNode({ url }));
    expect(result.workflow.nodes[0]?.parameters.url).toBe(expected);
    expect(result.replacements).toEqual([{ path: 'nodes[0].parameters.url', kind: 'secret-url' }]);
    expect(JSON.stringify(result)).not.toMatch(/hunter2|S3cr|example\.com|ss@|pa\/ss/);
  });

  it('does not treat an e-mail in the query as userinfo', () => {
    const url = 'https://host.test/x?mail=a@b.test';
    expect(paramsOf(wrapNode({ url })).url).toBe('https://host.test/x?mail=user@example.com');
  });

  it.each([
    [
      'http://localhost:5678/webhook/x?to=jane@mail.test',
      'http://localhost:5678/webhook/x?to=user@example.com',
    ],
    ['https://registry.test:443/@scope/pkg', 'https://registry.test:443/@scope/pkg'],
    ['https://host.test:8080/x?mail=a@b.test', 'https://host.test:8080/x?mail=user@example.com'],
    ['https://host.test/x#a@b.test', 'https://host.test/x#user@example.com'],
  ])('keeps host, port and path without credentials (%s)', (url, expected) => {
    const result = sanitizeWorkflow(wrapNode({ url }));
    expect(result.workflow.nodes[0]?.parameters.url).toBe(expected);
    expect(result.replacements.some((r) => r.kind === 'secret-url')).toBe(false);
  });

  it.each([
    [
      'https://u:pw@host.test/p?email=a@b.test',
      'https://YOUR_USER:YOUR_PASSWORD@host.test/p?email=user@example.com',
    ],
    [
      'https://u:pw@host.test#a@b.test',
      'https://YOUR_USER:YOUR_PASSWORD@host.test#user@example.com',
    ],
    [
      'https://u:pa/ss?x@host.test/p?e=a@b.test',
      'https://YOUR_USER:YOUR_PASSWORD@host.test/p?e=user@example.com',
    ],
  ])('keeps the real host with credentials plus later @ (%s)', (url, expected) => {
    const result = sanitizeWorkflow(wrapNode({ url }));
    expect(result.workflow.nodes[0]?.parameters.url).toBe(expected);
    expect(JSON.stringify(result)).not.toMatch(/pw@|u:pa|b\.test/);
  });

  it('replaces secret query parameters in URLs', () => {
    const url = 'https://api.test/v1?api_key=FAKEKEY123&key=AIzaFAKE&q=widgets#frag';
    const result = sanitizeWorkflow(wrapNode({ url }));
    expect(result.workflow.nodes[0]?.parameters.url).toBe(
      'https://api.test/v1?api_key=YOUR_API_KEY&key=YOUR_KEY&q=widgets#frag',
    );
    expect(result.replacements.map((r) => r.kind)).toEqual(['secret-url']);
  });

  it('leaves non-secret URLs untouched and is idempotent', () => {
    const url = 'https://api.test/v1?q=widgets&page=2';
    expect(paramsOf(wrapNode({ url })).url).toBe(url);
    const first = sanitizeWorkflow(
      wrapNode({ url: 'https://u:p@h.test/?token=FAKE1', note: 'a@real.test' }),
    );
    const second = sanitizeWorkflow(first.workflow);
    expect(second.workflow).toEqual(first.workflow);
    expect(second.replacements).toEqual([]);
  });
});

describe('sanitizeWorkflow – secret names and values (H2, L1)', () => {
  it.each([
    'X-Auth',
    'X-Access-Key',
    'key',
    'private_key',
    'passwd',
    'X-Signature',
    'credential',
    'session',
    'Authorization',
    'x-api-key',
    'Client-Secret',
    'PASSWORD',
  ])('treats header name %s as secret', (name) => {
    const params = paramsOf(wrapNode({ headers: { [name]: 'FAKEVALUE1' } }));
    expect(JSON.stringify(params)).not.toContain('FAKEVALUE1');
  });

  it.each(['Accept', 'Content-Type', 'author', 'monkey'])('keeps header %s', (name) => {
    expect(paramsOf(wrapNode({ headers: { [name]: 'plain' } })).headers).toEqual({
      [name]: 'plain',
    });
  });

  it('replaces secret values of any type (number, boolean, object, null)', () => {
    const params = paramsOf(
      wrapNode({
        headerParameters: {
          parameters: [
            { name: 'password', value: 123456 },
            { name: 'token', value: { v: 'FAKEOBJ' } },
            { name: 'secret', value: true },
            { name: 'apikey', value: null },
          ],
        },
        headers: { 'X-Token': 42 },
      }),
    );
    const json = JSON.stringify(params);
    expect(json).not.toMatch(/123456|FAKEOBJ|true|null|42/);
    expect(json).toContain('YOUR_PASSWORD');
    expect(json).toContain('YOUR_X_TOKEN');
  });

  it.each([
    ['fullwidth letter', 'Ａuthorization'],
    ['zero width space', 'To​ken'],
    ['soft hyphen', 'Pass­word'],
  ])('detects obfuscated secret names (%s)', (_label, name) => {
    const params = paramsOf(wrapNode({ headers: { [name]: 'FAKEVALUE2' } }));
    expect(JSON.stringify(params)).not.toContain('FAKEVALUE2');
  });
});

describe('sanitizeWorkflow – jsonHeaders / jsonQuery (H2)', () => {
  it('cleans JSON-text headers and query', () => {
    const params = paramsOf(
      wrapNode({
        jsonHeaders: '{ "Authorization": "Bearer FAKEtok123", "Accept": "text/plain" }',
        jsonQuery: '{"api_key": 12345, "q": "x@real.test"}',
      }),
    );
    expect(JSON.parse(params.jsonHeaders as string)).toEqual({
      Authorization: 'YOUR_AUTHORIZATION',
      Accept: 'text/plain',
    });
    expect(JSON.parse(params.jsonQuery as string)).toEqual({
      api_key: 'YOUR_API_KEY',
      q: 'user@example.com',
    });
  });

  it('keeps the expression prefix and records masked paths', () => {
    const result = sanitizeWorkflow(wrapNode({ jsonHeaders: '={"Cookie": "FAKE-C"}' }));
    expect(result.workflow.nodes[0]?.parameters.jsonHeaders).toBe('={"Cookie":"YOUR_COOKIE"}');
    expect(result.replacements).toEqual([
      { path: 'nodes[0].parameters.jsonHeaders.Cookie', kind: 'secret-header' },
    ]);
  });

  it('passes empty text through', () => {
    expect(paramsOf(wrapNode({ jsonHeaders: '' })).jsonHeaders).toBe('');
  });

  it.each(['{not json FAKE-SENTINEL', '[1,2]', '"text"', '={{ $json.headers }}'])(
    'fails closed for unusable text %s without echoing it',
    (text) => {
      const message = errorMessage(wrapNode({ jsonHeaders: text }));
      expect(message).toMatch(/JSON/);
      expect(message).not.toContain('FAKE-SENTINEL');
    },
  );

  it('rejects JSON text that nests too deeply', () => {
    const text = '{"a":'.repeat(MAX_DEPTH + 1) + '1' + '}'.repeat(MAX_DEPTH + 1);
    expect(() => sanitizeWorkflow(wrapNode({ jsonQuery: text }))).toThrow(PortfolioInputError);
  });

  it('drops forbidden keys inside JSON text', () => {
    const params = paramsOf(wrapNode({ jsonHeaders: '{"__proto__": {"x": 1}, "A": "b"}' }));
    expect(params.jsonHeaders).toBe('{"A":"b"}');
  });
});

describe('sanitizeWorkflow – names and connections (M1)', () => {
  const raw = {
    name: 'WF of marc@real.test',
    nodes: [
      {
        id: 'id-marc@real.test',
        name: 'Mail marc@real.test',
        type: 't',
        typeVersion: 1,
        position: [0, 0],
      },
      { id: 'b', name: 'Next', type: 't', typeVersion: 1, position: [1, 1] },
    ],
    connections: {
      'Mail marc@real.test': { main: [[{ node: 'Next', type: 'main', index: 0 }]] },
      Next: { main: [[{ node: 'Mail marc@real.test', type: 'main', index: 0 }]] },
    },
  };

  it('replaces e-mails in workflow name, node names and connections consistently', () => {
    const { workflow } = sanitizeWorkflow(raw);
    expect(workflow.name).toBe('WF of user@example.com');
    expect(workflow.nodes[0]?.name).toBe('Mail user@example.com');
    expect(workflow.nodes[0]?.id).toBe('user@example.com');
    expect(Object.keys(workflow.connections).sort()).toEqual(['Mail user@example.com', 'Next']);
    expect(JSON.stringify(workflow)).not.toContain('real.test');
    const target = (workflow.connections.Next as { main: { node: string }[][] }).main[0]?.[0]?.node;
    expect(target).toBe('Mail user@example.com');
  });

  it('never puts unmasked input text into replacement or finding paths', () => {
    const result = sanitizeWorkflow({ ...raw, 'extra marc@real.test': 1 });
    const paths = [...result.replacements, ...result.findings].map((x) => x.path);
    expect(paths).toContain('connections.[key#0]');
    expect(paths).toContain('[key#3]');
    expect(paths.join('|')).not.toMatch(/marc|real\.test|Mail/);
  });

  it('masks odd keys in nested replacement paths', () => {
    const result = sanitizeWorkflow(wrapNode({ 'we ird@real.test': 'a@real.test' }));
    expect(result.replacements.map((r) => r.path)).toEqual(['nodes[0].parameters.[key#0]']);
  });
});

describe('sanitizeWorkflow – webhook path (M2)', () => {
  const hook = (parameters: Record<string, unknown>, webhookId?: string) => ({
    name: 'WF',
    nodes: [
      {
        id: 'h',
        name: 'Hook',
        type: 'n8n-nodes-base.webhook',
        typeVersion: 2,
        position: [0, 0],
        ...(webhookId === undefined ? {} : { webhookId }),
        parameters,
      },
    ],
    connections: {},
  });

  it('replaces a UUID path', () => {
    const result = sanitizeWorkflow(hook({ path: '3f2a1b4c-1111-4222-8333-444455556666' }));
    expect(result.workflow.nodes[0]?.parameters.path).toBe('YOUR_WEBHOOK_PATH');
    expect(result.replacements).toEqual([
      { path: 'nodes[0].parameters.path', kind: 'replacement' },
    ]);
  });

  it('replaces a path equal to the removed webhookId', () => {
    const result = sanitizeWorkflow(hook({ path: 'custom-id' }, 'custom-id'));
    expect(result.workflow.nodes[0]?.parameters.path).toBe('YOUR_WEBHOOK_PATH');
  });

  it('keeps readable paths and is idempotent', () => {
    expect(paramsOf(hook({ path: 'demo-hook' }, 'other-id')).path).toBe('demo-hook');
    const first = sanitizeWorkflow(hook({ path: '3f2a1b4c-1111-4222-8333-444455556666' }));
    const second = sanitizeWorkflow(first.workflow);
    expect(second.workflow).toEqual(first.workflow);
    expect(second.replacements).toEqual([]);
  });
});

describe('sanitizeWorkflow – e-mail edge cases (L2)', () => {
  it.each([
    ['märc@real.test', 'user@example.com'],
    ['иван@real.test', 'user@example.com'],
    ['x@münchen.test', 'user@example.com'],
    ['élise.dupont@real.test!', 'user@example.com!'],
  ])('replaces non-ASCII address %s completely', (input, expected) => {
    expect(paramsOf(wrapNode({ text: input })).text).toBe(expected);
  });
});

describe('sanitizeWorkflow – error messages (no echo)', () => {
  it('contain no input text for sentinel values', () => {
    const raw = {
      name: 'x',
      nodes: [
        {
          id: 'a',
          name: 'n',
          type: 't',
          typeVersion: 1,
          position: [1, 2],
          disabled: 'FAKE-SENTINEL-1',
        },
      ],
      connections: {},
    };
    const message = errorMessage(raw);
    expect(message.length).toBeGreaterThan(0);
    expect(message).not.toContain('FAKE-SENTINEL');
  });

  it('mask odd keys in the path of an unsupported value', () => {
    const message = errorMessage(wrapNode({ 'k marc@real.test': () => 1 }));
    expect(message).not.toMatch(/marc|real\.test/);
  });
});
