import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { checkPlainText, checkWorkflow } from './check.js';
import { checkPortfolio, runCheck } from './check-files.js';
import type { WorkflowMeta } from './types.js';

// Synthetische Werte, zusammengesetzt, damit kein Secret-Scanner die Testdatei meldet.
const FAKE_OPENAI = ['sk', '-test-FAKE', 'NOTREAL1234567890'].join('');
const FAKE_STRIPE = ['sk', '_live_', '51HFAKEFAKEfake'].join('');
const FAKE_SLACK_HOOK = ['https://hooks.slack.com/services/', 'T000/B000/XXXXXXXX'].join('');

const meta: WorkflowMeta = {
  slug: 'demo',
  title: 'Demo',
  summary: 'S',
  problem: 'P',
  solution: 'S',
  steps: [],
  setup: [],
  requiredCredentials: [],
  origin: 'new',
  allowedValues: [],
};

function node(overrides: Record<string, unknown>, parameters: Record<string, unknown> = {}) {
  return {
    id: 'n1',
    name: 'Node',
    type: 'n8n-nodes-base.set',
    typeVersion: 1,
    position: [0, 0],
    parameters,
    ...overrides,
  };
}

function workflow(nodes: unknown[], connections: Record<string, unknown> = {}) {
  return { name: 'Demo', nodes, connections, settings: { executionOrder: 'v1' } };
}

function kindsOf(wf: unknown): string[] {
  return checkWorkflow(wf, meta).map((item) => item.kind);
}

function withParameters(parameters: Record<string, unknown>): string[] {
  return kindsOf(workflow([node({}, parameters)]));
}

describe('bypass attempts: location of the secret', () => {
  it('finds secrets in node names, ids, types and sticky notes', () => {
    expect(kindsOf(workflow([node({ name: `Call ${FAKE_OPENAI}` })]))).toContain('secret-pattern');
    expect(kindsOf(workflow([node({ id: FAKE_OPENAI })]))).toContain('secret-pattern');
    expect(kindsOf(workflow([node({ type: FAKE_OPENAI })]))).toContain('secret-pattern');
    const sticky = node(
      { type: 'n8n-nodes-base.stickyNote' },
      { content: `## Notes\nkey: ${FAKE_OPENAI}`, height: 80, width: 200 },
    );
    expect(kindsOf(workflow([sticky]))).toContain('secret-pattern');
  });

  it('finds secrets in node notes and in connection keys (node names)', () => {
    expect(kindsOf(workflow([node({ notes: FAKE_OPENAI })]))).toContain('secret-pattern');
    const connections = { [FAKE_OPENAI]: { main: [[{ node: 'Node', type: 'main', index: 0 }]] } };
    expect(kindsOf(workflow([node({})], connections))).toContain('secret-pattern');
  });

  it('finds secrets in the workflow name and rejects unknown settings keys', () => {
    expect(kindsOf({ ...workflow([]), name: FAKE_OPENAI })).toContain('secret-pattern');
    expect(kindsOf({ ...workflow([]), settings: { [FAKE_OPENAI]: 1 } })).toContain('unknown-field');
  });

  it('finds secrets in deeply nested arrays', () => {
    expect(withParameters({ a: [[{ b: [{ c: FAKE_OPENAI }] }]] })).toContain('secret-pattern');
  });

  it('rejects a string where a number or boolean belongs', () => {
    expect(kindsOf(workflow([node({ typeVersion: FAKE_OPENAI })]))).toContain('unknown-field');
    expect(kindsOf(workflow([node({ disabled: FAKE_OPENAI })]))).toContain('unknown-field');
    expect(kindsOf(workflow([node({ position: [FAKE_OPENAI, 0] })]))).toContain('unknown-field');
  });

  it('flags a secret in CHANGELOG.md, including CRLF and CR line breaks', () => {
    expect(checkPlainText(`ok\r\n${FAKE_OPENAI}`).map((item) => item.path)).toEqual(['line 2']);
    expect(checkPlainText(`ok\r${FAKE_OPENAI}`).map((item) => item.path)).toEqual(['line 2']);
  });
});

describe('bypass attempts: encodings that are caught', () => {
  it('flags base64 and hex encoded tokens through the entropy check', () => {
    const base64 = Buffer.from(FAKE_OPENAI).toString('base64');
    const hex = Buffer.from(FAKE_OPENAI).toString('hex');
    expect(withParameters({ a: base64 })).toContain('high-entropy');
    expect(withParameters({ a: hex })).toContain('high-entropy');
  });

  it('flags a secret inside an expression or a URL query', () => {
    const parameters = {
      a: `={{ "${FAKE_OPENAI}" }}`,
      b: `https://api.openai.com/v1?key=${FAKE_OPENAI}`,
    };
    const paths = checkWorkflow(workflow([node({}, parameters)]), meta).map((item) => item.path);
    expect(paths).toContain('nodes[0].parameters.a');
    expect(paths).toContain('nodes[0].parameters.b');
  });
});

describe('known gaps found in review of #36 (reported as bugs)', () => {
  // it.fails: grün, solange die Lücke existiert; schlägt fehl, sobald sie behoben ist.
  // Dann `.fails` entfernen.
  it.fails('flags a Stripe live key (sk_live_ uses an underscore)', () => {
    expect(withParameters({ a: FAKE_STRIPE })).toContain('secret-pattern');
  });

  it.fails('flags a lowercase "bearer" token', () => {
    expect(withParameters({ a: 'Authorization: bearer abcdefgh12345678' })).toContain(
      'secret-pattern',
    );
  });

  it.fails('flags a Slack webhook URL (the path is the secret)', () => {
    expect(withParameters({ a: FAKE_SLACK_HOOK })).not.toEqual([]);
  });

  it.fails('flags a zero-width character inside a token', () => {
    expect(withParameters({ a: FAKE_OPENAI.replace('sk', 'sk​') })).not.toEqual([]);
  });

  it.fails('does not flag a long camelCase identifier (false positive)', () => {
    expect(withParameters({ a: 'getCustomerOrderLineItemsWithDiscountAndShipping_v2' })).toEqual(
      [],
    );
  });

  it.fails('does not flag a file name like logo@2x.png as an email (false positive)', () => {
    expect(withParameters({ a: 'logo@2x.png' })).toEqual([]);
  });
});

describe('false positives that must stay allowed', () => {
  it('allows typical workflow content', () => {
    const parameters = {
      a: '={{ $json.customer.order_id }}',
      b: 'https://api.github.com/repos/some-org/some-repository-name/issues/comments',
      c: 'n8n-nodes-base.googleSheetsTrigger',
      d: '123e4567-e89b-42d3-a456-426614174000',
      e: '| a | b |\n|---|---|',
      f: '='.repeat(80),
      g: 'customer_order_line_items_with_discount_and_shipping',
      h: 'Hello {{ $json.name }}, 5 > 3 and a@example.com',
    };
    expect(withParameters(parameters)).toEqual([]);
  });
});

describe('malformed and huge input', () => {
  it.each([null, undefined, 42, 'text', [], true])(
    'fails closed on a non-object root (%s)',
    (root) => {
      expect(checkWorkflow(root, meta)).not.toEqual([]);
    },
  );

  it('does not crash on a cyclic structure', () => {
    const parameters: Record<string, unknown> = {};
    parameters.self = parameters;
    const cyclic = workflow([node({}, parameters)]);
    expect(() => checkWorkflow(cyclic, meta)).not.toThrow();
    expect(checkWorkflow(cyclic, meta)).not.toEqual([]);
  });

  it('limits the number of findings on a document full of secrets', () => {
    const parameters = Object.fromEntries(
      Array.from({ length: 5000 }, (_, index) => [`k${String(index)}`, FAKE_OPENAI]),
    );
    const findings = checkWorkflow(workflow([node({}, parameters)]), meta);
    expect(findings.length).toBeLessThanOrEqual(500);
    expect(findings.length).toBeGreaterThan(0);
  });

  it('rejects a document over 1 MB made of many small strings', () => {
    const parameters = Object.fromEntries(
      Array.from({ length: 30000 }, (_, index) => [`k${String(index)}`, 'x'.repeat(40)]),
    );
    expect(withParameters(parameters)).toEqual(['too-large']);
  });
});

describe('CLI exit code fails closed', () => {
  let root = '';
  const manifest = JSON.stringify({
    version: '1.0.0',
    title: 'P',
    introEn: 'I',
    summaryDe: 'K',
    workflows: [],
  });

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'portfolio-bypass-'));
  });
  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  function exitCode(folder = root): number {
    try {
      return runCheck(folder, () => undefined);
    } catch {
      return 1; // ein unbehandelter Fehler beendet den Prozess ebenfalls mit Exit-Code 1
    }
  }

  it('returns 1 for a missing package folder', () => {
    expect(exitCode(path.join(root, 'does-not-exist'))).toBe(1);
  });

  it('returns 1 for an empty folder without portfolio.json', () => {
    expect(exitCode()).toBe(1);
  });

  it('returns 1 for an empty portfolio.json and for a JSON null', () => {
    fs.writeFileSync(path.join(root, 'portfolio.json'), '');
    expect(exitCode()).toBe(1);
    fs.writeFileSync(path.join(root, 'portfolio.json'), 'null');
    expect(exitCode()).toBe(1);
  });

  it('never returns 0 when workflows is a file instead of a folder', () => {
    fs.writeFileSync(path.join(root, 'portfolio.json'), manifest);
    fs.writeFileSync(path.join(root, 'workflows'), 'not a folder');
    expect(exitCode()).toBe(1);
  });

  it('does not leak a secret from an unparsable meta.json into the report', () => {
    fs.writeFileSync(
      path.join(root, 'portfolio.json'),
      manifest.replace('"workflows":[]', '"workflows":["demo"]'),
    );
    fs.mkdirSync(path.join(root, 'workflows', 'demo'), { recursive: true });
    fs.writeFileSync(path.join(root, 'workflows', 'demo', 'meta.json'), `{"x":"${FAKE_OPENAI}"}`);
    fs.writeFileSync(path.join(root, 'workflows', 'demo', 'workflow.json'), '{}');
    const report = checkPortfolio(root);
    expect(report.errors.length).toBeGreaterThan(0);
    expect(JSON.stringify(report)).not.toContain(FAKE_OPENAI);
    expect(exitCode()).toBe(1);
  });
});
