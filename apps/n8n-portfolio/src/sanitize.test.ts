import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PortfolioInputError } from './guards.js';
import { MAX_DEPTH, sanitizeWorkflow } from './sanitize.js';

function loadRaw(): Record<string, unknown> {
  const url = new URL('../fixtures/raw-export.json', import.meta.url);
  return JSON.parse(readFileSync(url, 'utf8')) as Record<string, unknown>;
}

function nodeAt(result: ReturnType<typeof sanitizeWorkflow>, index: number) {
  const node = result.workflow.nodes[index];
  if (node === undefined) {
    throw new Error('missing node');
  }
  return node;
}

function errorMessage(input: unknown): string {
  try {
    sanitizeWorkflow(input);
  } catch (error) {
    return (error as Error).message;
  }
  throw new Error('expected sanitizeWorkflow to throw');
}

/** All string values (3+ characters) of the input, recursively. */
function stringValues(value: unknown): string[] {
  if (typeof value === 'string') {
    return value.length >= 3 ? [value] : [];
  }
  if (Array.isArray(value)) {
    return (value as unknown[]).flatMap(stringValues);
  }
  if (typeof value === 'object' && value !== null) {
    return Object.values(value).flatMap(stringValues);
  }
  return [];
}

describe('sanitizeWorkflow – allowlists', () => {
  it('keeps only name, nodes, connections and settings.executionOrder', () => {
    const { workflow } = sanitizeWorkflow(loadRaw());
    expect(Object.keys(workflow).sort()).toEqual(['connections', 'name', 'nodes', 'settings']);
    expect(workflow.name).toBe('Synthetic demo workflow');
    expect(workflow.settings).toEqual({ executionOrder: 'v1' });
    expect(workflow.connections).toEqual(loadRaw().connections);
  });

  it.each([
    'id',
    'active',
    'isArchived',
    'createdAt',
    'updatedAt',
    'versionId',
    'activeVersionId',
    'activeVersion',
    'versionCounter',
    'staticData',
    'pinData',
    'meta',
    'tags',
    'shared',
    'nodeGroups',
  ])('removes top-level field %s without reporting it', (field) => {
    const raw = loadRaw();
    expect(field in raw).toBe(true);
    const result = sanitizeWorkflow(raw);
    expect(field in result.workflow).toBe(false);
    expect(result.findings).toEqual([]);
  });

  it.each([
    'description',
    'sourceWorkflowId',
    'triggerCount',
    'parentFolder',
    'zz-random-field-91',
  ])('drops unknown top-level field %s without reporting it or outputting its value', (field) => {
    const result = sanitizeWorkflow({ ...loadRaw(), [field]: { note: 'FAKE-LEAK-9' } });
    expect(field in result.workflow).toBe(false);
    expect(Object.keys(result.workflow).sort()).toEqual([
      'connections',
      'name',
      'nodes',
      'settings',
    ]);
    expect(result.findings).toEqual([]);
    expect(JSON.stringify(result)).not.toContain('FAKE-LEAK-9');
  });

  it('drops other settings (errorWorkflow, callerIds)', () => {
    const json = JSON.stringify(sanitizeWorkflow(loadRaw()).workflow);
    expect(json).not.toContain('FAKEERRORWF');
    expect(json).not.toContain('FAKE-CALLER');
  });

  it('serialized output contains no removed fake values', () => {
    const json = JSON.stringify(sanitizeWorkflow(loadRaw()).workflow);
    for (const fake of [
      'FAKE-PINNED-CUSTOMER',
      'FAKE-STATIC-DATA',
      'FAKE-INSTANCE-ID',
      'FAKECRED',
      'FAKEEXTCRED',
      '0000000000aa',
      'FAKEPROJECT',
      'fake-corp.test',
    ]) {
      expect(json).not.toContain(fake);
    }
  });

  it('removes credentials and webhookId from nodes and keeps allowlisted fields', () => {
    const result = sanitizeWorkflow(loadRaw());
    const hook = nodeAt(result, 0);
    const http = nodeAt(result, 1);
    expect('webhookId' in hook).toBe(false);
    expect('credentials' in http).toBe(false);
    expect('extendsCredential' in http).toBe(false);
    expect('customTelemetryTags' in http).toBe(false);
    expect(http).toMatchObject({
      id: 'node-0002',
      typeVersion: 4.2,
      position: [220, 0],
      retryOnFail: true,
      maxTries: 3,
      waitBetweenTries: 1000,
      onError: 'continueRegularOutput',
    });
    expect(nodeAt(result, 3)).toMatchObject({
      alwaysOutputData: true,
      executeOnce: false,
      continueOnFail: false,
    });
    expect(nodeAt(result, 2)).toMatchObject({ disabled: false, notesInFlow: true });
  });

  it('reports credential types sorted and unique', () => {
    expect(sanitizeWorkflow(loadRaw()).requiredCredentials).toEqual([
      'httpHeaderAuth',
      'openAiApi',
      'smtp',
    ]);
  });

  it('drops unknown top-level fields and reports unknown node fields', () => {
    const raw = loadRaw();
    raw.surpriseField = 'FAKE-SURPRISE';
    const nodes = raw.nodes as Record<string, unknown>[];
    (nodes[0] as Record<string, unknown>).weirdNodeField = 'x';
    const result = sanitizeWorkflow(raw);
    expect(result.findings).toEqual([
      { kind: 'unknown-field', path: 'nodes[0].weirdNodeField', excerpt: 'weir…(14)' },
    ]);
    expect(JSON.stringify(result.workflow)).not.toContain('FAKE-SURPRISE');
  });

  it('reports an invalid executionOrder instead of copying it', () => {
    const raw = loadRaw();
    raw.settings = { executionOrder: 'v9' };
    const result = sanitizeWorkflow(raw);
    expect(result.workflow.settings).toEqual({});
    expect(result.findings.map((f) => f.path)).toEqual(['settings.executionOrder']);
  });
});

describe('sanitizeWorkflow – replacements', () => {
  it('replaces e-mail addresses in parameters and notes but keeps example domains', () => {
    const result = sanitizeWorkflow(loadRaw());
    expect(nodeAt(result, 2).parameters.prompt).toBe(
      'Write to user@example.com and cc ok@example.com',
    );
    expect(nodeAt(result, 2).notes).toBe('Ask user@example.com before changing the prompt.');
    expect(nodeAt(result, 3).parameters.toEmail).toBe('user@example.com');
    const emails = result.replacements.filter((r) => r.kind === 'email').map((r) => r.path);
    expect(emails).toEqual([
      'nodes[2].parameters.prompt',
      'nodes[2].notes',
      'nodes[3].parameters.toEmail',
    ]);
  });

  it('replaces secret header and query values with YOUR_<NAME> placeholders', () => {
    const http = nodeAt(sanitizeWorkflow(loadRaw()), 1);
    const params = http.parameters as {
      headerParameters: { parameters: { name: string; value: string }[] };
      queryParameters: { parameters: { name: string; value: string }[] };
      headers: Record<string, string>;
    };
    expect(params.headerParameters.parameters).toEqual([
      { name: 'Authorization', value: 'YOUR_AUTHORIZATION' },
      { name: 'X-Api-Key', value: 'YOUR_X_API_KEY' },
      { name: 'Accept', value: 'application/json' },
    ]);
    expect(params.queryParameters.parameters).toEqual([
      { name: 'api_key', value: 'YOUR_API_KEY' },
      { name: 'q', value: 'widgets' },
    ]);
    expect(params.headers).toEqual({ Cookie: 'YOUR_COOKIE', 'Accept-Language': 'en' });
  });

  it('records path and kind only, never original values', () => {
    const { replacements } = sanitizeWorkflow(loadRaw());
    const secrets = replacements.filter((r) => r.kind === 'secret-header').map((r) => r.path);
    expect(secrets).toEqual([
      'nodes[1].parameters.headerParameters.parameters[0].value',
      'nodes[1].parameters.headerParameters.parameters[1].value',
      'nodes[1].parameters.queryParameters.parameters[0].value',
      'nodes[1].parameters.headers.Cookie',
    ]);
    for (const replacement of replacements) {
      expect(Object.keys(replacement).sort()).toEqual(['kind', 'path']);
    }
    const json = JSON.stringify(replacements);
    expect(json).not.toContain('FAKE-');
    expect(json).not.toContain('fake-corp');
  });

  it('is idempotent: sanitizing the output again changes nothing', () => {
    const first = sanitizeWorkflow(loadRaw());
    const second = sanitizeWorkflow(first.workflow);
    expect(second.workflow).toEqual(first.workflow);
    expect(second.replacements).toEqual([]);
    expect(second.findings).toEqual([]);
  });
});

describe('sanitizeWorkflow – input handling', () => {
  it('never mutates its input', () => {
    const raw = loadRaw();
    const before = structuredClone(raw);
    sanitizeWorkflow(raw);
    expect(raw).toEqual(before);
  });

  it('does not share object references with the input', () => {
    const raw = loadRaw();
    const result = sanitizeWorkflow(raw);
    expect(result.workflow.connections).not.toBe(raw.connections);
    expect(nodeAt(result, 0).parameters).not.toBe(
      (raw.nodes as { parameters: unknown }[])[0]?.parameters,
    );
  });

  it.each([null, 'text', 42, [], undefined])('rejects non-object input %j', (input) => {
    expect(() => sanitizeWorkflow(input)).toThrow(PortfolioInputError);
  });

  it.each([
    ['missing name', { nodes: [], connections: {} }],
    ['nodes not an array', { name: 'x', nodes: {}, connections: {} }],
    ['connections not an object', { name: 'x', nodes: [], connections: [] }],
    ['node not an object', { name: 'x', nodes: [1], connections: {} }],
    [
      'node with bad position',
      {
        name: 'x',
        nodes: [{ id: 'a', name: 'n', type: 't', typeVersion: 1, position: [1] }],
        connections: {},
      },
    ],
    [
      'node with bad typeVersion',
      {
        name: 'x',
        nodes: [{ id: 'a', name: 'n', type: 't', typeVersion: 'one', position: [1, 2] }],
        connections: {},
      },
    ],
    [
      'node with bad optional type',
      {
        name: 'x',
        nodes: [
          { id: 'a', name: 'n', type: 't', typeVersion: 1, position: [1, 2], disabled: 'yes' },
        ],
        connections: {},
      },
    ],
    [
      'node with bad onError',
      {
        name: 'x',
        nodes: [
          { id: 'a', name: 'n', type: 't', typeVersion: 1, position: [1, 2], onError: 'boom' },
        ],
        connections: {},
      },
    ],
    [
      'node with non-object parameters',
      {
        name: 'x',
        nodes: [
          { id: 'a', name: 'n', type: 't', typeVersion: 1, position: [1, 2], parameters: 'p' },
        ],
        connections: {},
      },
    ],
    [
      'node with bad credentials',
      {
        name: 'x',
        nodes: [
          { id: 'a', name: 'n', type: 't', typeVersion: 1, position: [1, 2], credentials: 'c' },
        ],
        connections: {},
      },
    ],
    [
      'unsupported value type',
      {
        name: 'x',
        nodes: [
          {
            id: 'a',
            name: 'n',
            type: 't',
            typeVersion: 1,
            position: [1, 2],
            parameters: { f: () => 1 },
          },
        ],
        connections: {},
      },
    ],
    ['non-finite number', { name: 'x', nodes: [], connections: { a: Number.POSITIVE_INFINITY } }],
  ])('rejects %s with an error that does not echo values', (_label, input) => {
    expect(() => sanitizeWorkflow(input)).toThrow(PortfolioInputError);
    const message = errorMessage(input);
    for (const value of stringValues(input)) {
      expect(message).not.toContain(value);
    }
  });

  it('defaults missing parameters to an empty object', () => {
    const result = sanitizeWorkflow({
      name: 'x',
      nodes: [{ id: 'a', name: 'n', type: 't', typeVersion: 1, position: [1, 2] }],
      connections: {},
    });
    expect(nodeAt(result, 0).parameters).toEqual({});
    expect(result.workflow.settings).toEqual({});
  });

  it('ignores non-object settings', () => {
    const result = sanitizeWorkflow({ name: 'x', nodes: [], connections: {}, settings: 'oops' });
    expect(result.workflow.settings).toEqual({});
  });
});

describe('sanitizeWorkflow – prototype pollution (N-T4)', () => {
  const crafted = `{
    "name": "x",
    "__proto__": { "polluted": true },
    "nodes": [{
      "id": "a", "name": "n", "type": "t", "typeVersion": 1, "position": [0, 0],
      "constructor": { "prototype": { "polluted": true } },
      "parameters": {
        "ok": 1,
        "__proto__": { "polluted": true },
        "nested": { "constructor": "evil", "prototype": "evil", "keep": "yes" }
      }
    }],
    "connections": { "__proto__": { "polluted": true }, "A": { "main": [] } },
    "settings": { "executionOrder": "v1", "__proto__": { "polluted": true } },
    "pinData": { "__proto__": { "polluted": true } }
  }`;

  it('never copies __proto__, constructor or prototype keys and reports them', () => {
    const result = sanitizeWorkflow(JSON.parse(crafted));
    const output = JSON.stringify(result.workflow);
    expect(output).not.toContain('__proto__');
    expect(output).not.toContain('polluted');
    expect(output).not.toContain('evil');
    expect(Object.hasOwn(result.workflow.connections, '__proto__')).toBe(false);
    const node = nodeAt(result, 0);
    expect(Object.hasOwn(node.parameters, '__proto__')).toBe(false);
    expect(node.parameters).toEqual({ ok: 1, nested: { keep: 'yes' } });
    expect(result.findings.every((f) => f.kind === 'unknown-field')).toBe(true);
    expect(result.findings.map((f) => f.path).sort()).toEqual(
      [
        '__proto__',
        'connections.__proto__',
        'nodes[0].constructor',
        'nodes[0].constructor.prototype',
        'nodes[0].parameters.__proto__',
        'nodes[0].parameters.nested.constructor',
        'nodes[0].parameters.nested.prototype',
        'pinData.__proto__',
        'settings.__proto__',
      ].sort(),
    );
  });

  it('does not pollute Object.prototype', () => {
    sanitizeWorkflow(JSON.parse(crafted));
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('does not report secrets as excerpt beyond 4 characters', () => {
    const result = sanitizeWorkflow(JSON.parse(crafted));
    expect(result.findings.find((f) => f.path === '__proto__')?.excerpt).toBe('__pr…(9)');
  });
});

describe('sanitizeWorkflow – depth limit (N-T4, N-D1)', () => {
  function nested(depth: number): unknown {
    let value: unknown = 'leaf';
    for (let i = 0; i < depth; i++) {
      value = { a: value };
    }
    return value;
  }

  it('accepts input up to the limit', () => {
    const raw = { name: 'x', nodes: [], connections: { deep: nested(MAX_DEPTH - 3) } };
    expect(() => sanitizeWorkflow(raw)).not.toThrow();
  });

  it('rejects deeper input with a clear error', () => {
    const raw = { name: 'x', nodes: [], connections: { deep: nested(MAX_DEPTH + 1) } };
    expect(() => sanitizeWorkflow(raw)).toThrow(/nesting depth/i);
  });

  it('rejects extremely deep input (100000 levels) without a stack overflow', () => {
    const raw = { name: 'x', nodes: [], connections: { deep: nested(100_000) } };
    expect(() => sanitizeWorkflow(raw)).toThrow(PortfolioInputError);
  });

  it('rejects deep nesting inside removed fields such as pinData', () => {
    const raw = { name: 'x', nodes: [], connections: {}, pinData: nested(MAX_DEPTH + 5) };
    expect(() => sanitizeWorkflow(raw)).toThrow(PortfolioInputError);
  });

  it('rejects cyclic input', () => {
    const cyclic: Record<string, unknown> = { name: 'x', nodes: [], connections: {} };
    cyclic.connections = cyclic;
    expect(() => sanitizeWorkflow(cyclic)).toThrow(PortfolioInputError);
  });
});

describe('sanitizeWorkflow path hardening', () => {
  it('reports __proto__ inside a dropped top-level field without emitting it', () => {
    const raw = loadRaw();
    raw.tags = JSON.parse('{"__proto__": {"x": 1}}');
    const result = sanitizeWorkflow(raw);
    expect(result.findings.some((f) => f.kind === 'unknown-field')).toBe(true);
    expect(JSON.stringify(result.workflow)).not.toContain('__proto__');
    expect(JSON.stringify(result.workflow)).not.toContain('tags');
  });

  it('masks secret-looking keys in finding paths', () => {
    const key = 'ghp_abcdefghijklmnopqrstuvwxyz0123456789';
    const raw = loadRaw();
    const nodes = raw.nodes as Record<string, unknown>[];
    nodes[0] = { ...nodes[0], [key]: 1 };
    raw.tags = JSON.parse(`{"${key}": {"__proto__": 1}}`);
    const result = sanitizeWorkflow(raw);
    expect(result.findings.length).toBeGreaterThan(0);
    expect(JSON.stringify(result.findings)).not.toContain('ghp_abcdefghijklmnop');
  });
});
