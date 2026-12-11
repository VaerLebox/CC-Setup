import { describe, expect, it } from 'vitest';
import { checkJsonTexts, checkPlainText, checkWorkflow } from './check.js';
import { checkMarkdown } from './markdown.js';
import { isValidSubName, parseWorkflowMeta } from './parse.js';
import { subWorkflowFiles } from './paths.js';
import { sanitizeWorkflow } from './sanitize.js';
import { scanText } from './scan.js';
import { checkSubTriggers, checkWorkflowReferences, splitSubArgument } from './subworkflow.js';
import type { Finding, WorkflowMeta } from './types.js';

const META: WorkflowMeta = {
  slug: 'demo',
  requiredCredentials: [],
  origin: 'new',
  allowedValues: [],
};
// Synthetische Kennung, zusammengesetzt, damit kein Scanner die Testdatei meldet.
const ID = ['AbC', '123', 'xyZ9'].join('');

function workflow(
  parameters: Record<string, unknown>,
  type = 'n8n-nodes-base.executeWorkflow',
  typeVersion = 1.2,
  extra: Record<string, unknown> = {},
) {
  return {
    name: 'Demo',
    nodes: [{ id: 'n1', name: 'Call', type, typeVersion, position: [0, 0], parameters }],
    connections: {},
    settings: { executionOrder: 'v1' },
    ...extra,
  };
}

const list = (name: string, value = '') => ({
  __rl: true,
  mode: 'list',
  value,
  cachedResultName: name,
});
const kinds = (findings: Finding[]) => findings.map((item) => item.kind);

describe('meta.json subWorkflows (criterion: meta)', () => {
  const base = { slug: 'demo', requiredCredentials: [], origin: 'new', allowedValues: [] };
  const sub = (name: string) => ({ name, requiredCredentials: [] });

  it('stays valid without the field and does not invent it', () => {
    expect(parseWorkflowMeta(base).subWorkflows).toBeUndefined();
  });

  it('accepts up to two sorted unique names', () => {
    const parsed = parseWorkflowMeta({ ...base, subWorkflows: [sub('a'), sub('b')] });
    expect(parsed.subWorkflows?.map((item) => item.name)).toEqual(['a', 'b']);
    expect(parseWorkflowMeta({ ...base, subWorkflows: [] }).subWorkflows).toEqual([]);
  });

  it.each([
    ['a third entry', [sub('a'), sub('b'), sub('c')]],
    ['unsorted names', [sub('b'), sub('a')]],
    ['duplicate names', [sub('a'), sub('a')]],
    ['an uppercase name', [sub('X')]],
    ['an empty name', [sub('')]],
    ['a path-like name', [sub('../x')]],
    ['a 41 character name', [sub('a'.repeat(41))]],
    ['an unknown field', [{ ...sub('a'), id: 'x' }]],
    ['a bad credential name', [{ name: 'a', requiredCredentials: ['bad name!'] }]],
  ])('rejects %s', (_label, subWorkflows) => {
    expect(() => parseWorkflowMeta({ ...base, subWorkflows })).toThrow();
  });

  it('accepts a 40 character name and rejects unknown meta fields still', () => {
    expect(isValidSubName('a'.repeat(40))).toBe(true);
    expect(() => parseWorkflowMeta({ ...base, extra: 1 })).toThrow(/unknown fields/);
    expect(subWorkflowFiles('x')).toEqual({
      workflow: 'sub-x.json',
      screenshot: 'screenshot-sub-x.png',
    });
    expect(() => subWorkflowFiles('../x')).toThrow();
  });
});

describe('U1: embedded workflows', () => {
  it.each(['parameter', 'localFile', 'url', 'foo'])('reports source %s', (source) => {
    const found = checkWorkflowReferences(workflow({ source }));
    expect(kinds(found)).toEqual(['workflow-reference']);
    expect(found[0]?.path).toBe('nodes[0].parameters.source');
  });

  it.each(['workflowJson', 'workflowPath', 'workflowUrl'])('reports the key %s', (key) => {
    const direct = checkWorkflowReferences(workflow({ [key]: 'x' }));
    expect(direct.map((item) => item.path)).toEqual([`nodes[0].parameters.${key}`]);
    const nested = checkWorkflowReferences(workflow({ nested: [{ [key]: 'x' }] }));
    expect(nested.map((item) => item.path)).toEqual([`nodes[0].parameters.[key#0][0].${key}`]);
  });

  it('accepts source database and a missing source', () => {
    expect(checkWorkflowReferences(workflow({ source: 'database' }))).toEqual([]);
    expect(checkWorkflowReferences(workflow({}))).toEqual([]);
  });

  it('does not parse or repair embedded JSON in the sanitizer, and pull-style check refuses it', () => {
    const embedded = JSON.stringify({
      nodes: [{ credentials: { slackApi: { id: '7', name: 'Prod' } } }],
      pinData: { a: [1] },
    });
    const raw = workflow({ source: 'parameter', workflowJson: embedded });
    const result = sanitizeWorkflow(raw);
    expect(result.workflow.nodes[0]?.parameters.workflowJson).toBe(embedded);
    expect(kinds(checkWorkflow(result.workflow, META))).toContain('workflow-reference');
    expect(
      kinds(checkWorkflow(result.workflow, META)).filter((kind) => kind === 'workflow-reference'),
    ).toHaveLength(2);
  });
});

describe('U2: workflowId by key, scrubbing only in call nodes', () => {
  it('accepts an empty id and the cleared selection', () => {
    expect(checkWorkflowReferences(workflow({ workflowId: '' }))).toEqual([]);
    expect(checkWorkflowReferences(workflow({ workflowId: list('Sub') }))).toEqual([]);
    expect(
      checkWorkflowReferences(workflow({ workflowId: { __rl: true, mode: 'list', value: '' } })),
    ).toEqual([]);
  });

  it('reports a workflowId nested at any depth under parameters (S3)', () => {
    const nested = { options: { list: [{ workflowId: ID }] } };
    const found = checkWorkflowReferences(workflow(nested));
    expect(kinds(found)).toContain('workflow-reference');
    expect(found[0]?.path).toBe('nodes[0].parameters.[key#0].[key#0][0].workflowId');
    expect(checkWorkflowReferences(workflow({ options: { workflowId: '' } }))).toEqual([]);
  });

  it.each([
    ['text id', ID],
    ['expression', '={{ $json.id }}'],
    ['mode id', { __rl: true, mode: 'id', value: '' }],
    ['mode url', { __rl: true, mode: 'url', value: '' }],
    ['filled value', list('Sub', ID)],
    ['cached url', { ...list('Sub'), cachedResultUrl: `/workflow/${ID}` }],
    ['number', 5],
    ['null', null],
  ])('reports %s in any node type', (_label, workflowId) => {
    for (const type of ['n8n-nodes-base.n8n', 'x.unknownType', 'n8n-nodes-base.executeWorkflow']) {
      expect(kinds(checkWorkflowReferences(workflow({ workflowId }, type)))).toContain(
        'workflow-reference',
      );
    }
  });

  it('clears version 1 to an empty text', () => {
    const result = sanitizeWorkflow(
      workflow({ workflowId: ID }, 'n8n-nodes-base.executeWorkflow', 1),
    );
    expect(result.workflow.nodes[0]?.parameters.workflowId).toBe('');
    expect(JSON.stringify(result.workflow)).not.toContain(ID);
  });

  it.each(['n8n-nodes-base.executeWorkflow', '@n8n/n8n-nodes-langchain.toolWorkflow'])(
    'clears every mode in %s, keeps the name and drops the url',
    (type) => {
      for (const mode of ['list', 'id', 'url']) {
        const id = {
          __rl: true,
          mode,
          value: ID,
          cachedResultName: 'Sub',
          cachedResultUrl: `/workflow/${ID}`,
        };
        const result = sanitizeWorkflow(workflow({ workflowId: id }, type, 1.2));
        expect(result.workflow.nodes[0]?.parameters.workflowId).toEqual(list('Sub'));
        expect(checkWorkflow(result.workflow, META)).toEqual([]);
      }
    },
  );

  it('leaves other node types and expressions alone so that check reports them', () => {
    const other = sanitizeWorkflow(workflow({ workflowId: ID }, 'n8n-nodes-base.n8n'));
    expect(other.workflow.nodes[0]?.parameters.workflowId).toBe(ID);
    const expression = sanitizeWorkflow(workflow({ workflowId: '={{ $json.id }}' }));
    expect(kinds(checkWorkflow(expression.workflow, META))).toContain('workflow-reference');
  });
});

describe('U3: workflow-reference text rule', () => {
  const text = `see /workflow/${ID} here`;
  const api = `GET /api/v1/executions/${ID}`;

  it.each([text, api, `/api/v1/credentials/${ID}`, `/api/v1/workflows/${ID}`])(
    'matches %s',
    (value) => {
      const hits = scanText(value).filter((hit) => hit.kind === 'workflow-reference');
      expect(hits).toHaveLength(1);
    },
  );

  it.each([
    '/workflow/templates',
    '/workflow/short1',
    '/workflows/AbC123xyZ9',
    '/api/v1/users/AbC123xyZ9',
  ])('does not match %s', (value) => {
    expect(scanText(value).filter((hit) => hit.kind === 'workflow-reference')).toEqual([]);
  });

  it('finds it in a sticky note and in code, masked in the finding', () => {
    for (const parameters of [{ content: text }, { jsCode: `const u = "${api}";` }]) {
      const found = checkWorkflow(workflow(parameters, 'n8n-nodes-base.stickyNote'), META);
      expect(kinds(found)).toContain('workflow-reference');
      expect(JSON.stringify(found)).not.toContain(ID);
    }
  });

  it('finds it in README code blocks and HTML comments', () => {
    for (const markdown of [`\`\`\`\n${text}\n\`\`\``, `<!-- ${text} -->`]) {
      const found = checkMarkdown(markdown, { path: 'README.md', files: new Set() });
      expect(kinds(found)).toContain('workflow-reference');
    }
  });

  it('finds it in meta.json, portfolio.json and plain files, also in released values', () => {
    expect(kinds(checkJsonTexts({ note: text }))).toEqual(['workflow-reference']);
    expect(kinds(checkPlainText(text))).toEqual(['workflow-reference']);
    const ignored = new Set(['allowedValues[0].value']);
    expect(kinds(checkJsonTexts({ allowedValues: [{ value: text }] }, ignored))).toEqual([
      'workflow-reference',
    ]);
  });

  it('cannot be released through allowedValues', () => {
    const meta = {
      ...META,
      allowedValues: [{ path: 'nodes[0].parameters.content', value: text, reason: 'x' }],
    };
    const found = checkWorkflow(workflow({ content: text }, 'n8n-nodes-base.stickyNote'), meta);
    expect(kinds(found)).toEqual(
      expect.arrayContaining(['workflow-reference', 'invalid-exception']),
    );
    const line = { ...META, allowedValues: [{ path: 'README.md:1', value: text, reason: 'x' }] };
    expect(
      kinds(
        checkMarkdown(text, {
          path: 'README.md',
          files: new Set(),
          exceptions: line.allowedValues,
        }),
      ),
    ).toEqual(expect.arrayContaining(['workflow-reference', 'invalid-exception']));
  });
});

describe('U4: triggers and settings', () => {
  const node = (type: string, index = 0) => ({
    id: `n${String(index)}`,
    name: `N${String(index)}`,
    type,
    typeVersion: 1,
    position: [0, 0],
    parameters: {},
  });
  const flow = (...types: string[]) => ({
    name: 'S',
    nodes: types.map((type, index) => node(type, index)),
    connections: {},
    settings: {},
  });

  it('accepts exactly one execute trigger', () => {
    expect(
      checkSubTriggers(flow('n8n-nodes-base.executeWorkflowTrigger', 'n8n-nodes-base.set')),
    ).toEqual([]);
  });

  it.each([
    [[]],
    [['n8n-nodes-base.set']],
    [['n8n-nodes-base.executeWorkflowTrigger', 'n8n-nodes-base.executeWorkflowTrigger']],
    [['n8n-nodes-base.executeWorkflowTrigger', 'n8n-nodes-base.scheduleTrigger']],
    [['n8n-nodes-base.executeWorkflowTrigger', 'n8n-nodes-base.WEBHOOK']],
    [['n8n-nodes-base.executeWorkflowTrigger', '@n8n/n8n-nodes-langchain.chatTRIGGER']],
    [['n8n-nodes-base.executeWorkflowTrigger', 'n8n-nodes-base.cron']],
  ])('reports %j', (types) => {
    expect(kinds(checkSubTriggers(flow(...types)))).toContain('inconsistent');
  });

  it('keeps only executionOrder in settings', () => {
    const raw = workflow({}, 'n8n-nodes-base.set', 1, {
      settings: { executionOrder: 'v1', errorWorkflow: ID, callerPolicy: 'any', callerIds: ID },
    });
    const result = sanitizeWorkflow(raw);
    expect(result.workflow.settings).toEqual({ executionOrder: 'v1' });
    expect(JSON.stringify(result.workflow)).not.toContain(ID);
    const unsanitized = checkWorkflow(raw, META);
    expect(kinds(unsanitized)).toContain('unknown-field');
  });
});

describe('U5: same functions for sub-workflows', () => {
  const sub = workflow({}, 'n8n-nodes-base.set', 1, {
    id: ID,
    versionId: ID,
    meta: { instanceId: ID },
    pinData: { x: [1] },
  });

  it('drops ids, pinData and instance data', () => {
    const result = sanitizeWorkflow({
      ...sub,
      nodes: [
        { ...(sub.nodes[0] ?? {}), credentials: { slackApi: { id: '77', name: 'Prod Slack' } } },
      ],
    });
    const text = JSON.stringify(result.workflow);
    for (const secret of [ID, 'pinData', 'instanceId', 'Prod Slack', '"77"']) {
      expect(text).not.toContain(secret);
    }
    expect(result.requiredCredentials).toEqual(['slackApi']);
    expect(checkWorkflow(result.workflow, META, 'sub-x.json')).toEqual([]);
  });

  it.each(['http://localhost:5678/workflow/1', 'https://acme.app.n8n.cloud/webhook/x'])(
    'reports host %s',
    (url) => {
      const found = checkWorkflow(
        workflow({ url }, 'n8n-nodes-base.httpRequest', 4),
        META,
        'sub-x.json',
      );
      expect(kinds(found)).toContain('private-url');
    },
  );

  it('runs cachedResultName through the text rules', () => {
    const mail = checkWorkflow(
      workflow({ workflowId: list('mail someone@company.test') }),
      META,
      'sub-x.json',
    );
    expect(kinds(mail)).toContain('email');
  });
});

describe('--sub argument', () => {
  it('splits the optional --sub value', () => {
    expect(splitSubArgument(['a', 'b'], 2)).toEqual({ fixed: ['a', 'b'], sub: undefined });
    expect(splitSubArgument(['a', 'b', '--sub', 'n'], 2)).toEqual({ fixed: ['a', 'b'], sub: 'n' });
    expect(splitSubArgument(['a', 'b', '--sub'], 2)).toBeUndefined();
    expect(splitSubArgument(['a', 'b', '--x', 'n'], 2)).toBeUndefined();
    expect(splitSubArgument(['a'], 2)).toBeUndefined();
  });
});
