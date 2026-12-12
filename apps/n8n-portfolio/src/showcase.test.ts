import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BuildError, buildShowcase } from './build.js';
import { checkPortfolio, formatReport, loadPortfolio, type FileFinding } from './check-files.js';
import { checkShowcaseFiles } from './showcase.js';
import type { WorkflowMeta } from './types.js';

const demoRoot = path.resolve(import.meta.dirname, '..', 'fixtures', 'demo');
const SLUG = 'demo-order-alerts';
// Synthetische Werte, zusammengesetzt, damit kein Secret-Scanner die Testdatei meldet.
const FAKE_OPENAI = ['sk', '-test-FAKE', 'NOTREAL1234567890'].join('');

let root = '';
let out = '';

beforeEach(() => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'showcase-'));
  root = path.join(tmp, 'in');
  out = path.join(tmp, 'out');
  fs.cpSync(demoRoot, root, { recursive: true });
});

afterEach(() => {
  fs.rmSync(path.dirname(root), { recursive: true, force: true });
});

function file(relative: string): string {
  return path.join(root, ...relative.split('/'));
}

function read(relative: string): string {
  return fs.readFileSync(file(relative), 'utf8');
}

function write(relative: string, content: string): void {
  fs.mkdirSync(path.dirname(file(relative)), { recursive: true });
  fs.writeFileSync(file(relative), content);
}

function edit(relative: string, change: (text: string) => string): void {
  write(relative, change(read(relative)));
}

function summary(findings: FileFinding[]): string[] {
  return findings.map((item) => `${item.file} ${item.kind}`);
}

const README = `workflows/${SLUG}/README.md`;
const WORKFLOW = `workflows/${SLUG}/workflow.json`;

describe('demo fixture', () => {
  it('passes the check without findings', () => {
    expect(checkPortfolio(root)).toEqual({ findings: [], errors: [] });
    expect(checkPortfolio(demoRoot)).toEqual({ findings: [], errors: [] });
  });
});

describe('text rules on every Markdown file (N-I2)', () => {
  it.each([
    ['showcase/README.md', 'showcase/README.md'],
    [README, README],
    ['CHANGELOG.md', 'CHANGELOG.md'],
    ['showcase/LICENSE', 'showcase/LICENSE'],
  ])('finds a secret in %s', (name, expected) => {
    edit(name, (text) => `${text}\nkey ${FAKE_OPENAI}\n`);
    const found = checkPortfolio(root).findings.filter((item) => item.kind === 'secret-pattern');
    expect(found.map((item) => item.file)).toEqual([expected]);
    expect(JSON.stringify(found)).not.toContain(FAKE_OPENAI);
  });

  it.each([
    ['high entropy', 'aB3xK9mQ2zL7vN4pR8tY1wE6uI0oH5sD', 'high-entropy'],
    ['e-mail', 'someone@company.test', 'email'],
    ['local path', '/home/jane/project', 'local-path'],
    ['private url', 'http://192.168.0.5:5678', 'private-url'],
    ['ip address', '203.0.113.7', 'ip-address'],
  ])('finds %s in every Markdown file', (_name, payload, kind) => {
    for (const name of ['showcase/README.md', README, 'CHANGELOG.md']) {
      edit(name, (text) => `${text}\n<!-- ${payload} -->\n`);
    }
    const files = checkPortfolio(root)
      .findings.filter((item) => item.kind === kind)
      .map((item) => item.file);
    expect(files).toEqual(expect.arrayContaining(['showcase/README.md', README, 'CHANGELOG.md']));
  });

  it('applies README.md:<line> exceptions to the README of that prototype only', () => {
    const mail = 'Contact: someone@company.test';
    edit(README, (text) => `${text}\n${mail}\n`);
    edit('showcase/README.md', (text) => `${text}\n${mail}\n`);
    const lines = read(README).split('\n');
    const line = lines.findIndex((text) => text === mail) + 1;
    edit(`workflows/${SLUG}/meta.json`, (text) => {
      const meta = JSON.parse(text) as WorkflowMeta;
      meta.allowedValues = [{ path: `README.md:${String(line)}`, value: mail, reason: 'Demo' }];
      return JSON.stringify(meta);
    });
    expect(summary(checkPortfolio(root).findings)).toEqual(['showcase/README.md email']);
  });
});

describe('separation check on all published files (N-I14, N-T5)', () => {
  it.each(['VaerLebox', 'CC-Setup', 'cc-setup', 'github.com', '#33'])(
    'finds %s in every published text file, including workflow.json',
    (term) => {
      edit('showcase/README.md', (text) => `${text}\nSee ${term}.\n`);
      edit(README, (text) => `${text}\nSee ${term}.\n`);
      edit('CHANGELOG.md', (text) => `${text}\nSee ${term}.\n`);
      edit('showcase/LICENSE', (text) => `${text}\nSee ${term}.\n`);
      edit(WORKFLOW, (text) => {
        const workflow = JSON.parse(text) as { name: string };
        workflow.name = `Flow ${term}`;
        return `${JSON.stringify(workflow, null, 2)}\n`;
      });
      const files = checkPortfolio(root)
        .findings.filter((item) => item.kind === 'workshop-reference')
        .map((item) => item.file);
      expect(files.sort()).toEqual(
        ['CHANGELOG.md', README, WORKFLOW, 'showcase/LICENSE', 'showcase/README.md'].sort(),
      );
    },
  );

  it.each([
    'thesis',
    'THESIS',
    'Bachelorarbeit',
    'masterarbeit',
    "Bachelor's Thesis",
    "master's thesis",
    'Masterthesis',
    'Bachelorthesis',
    'Abschlussthesis',
    'Abschlussarbeit',
  ])('finds thesis term %s in every published text file, including workflow.json', (term) => {
    edit('showcase/README.md', (text) => `${text}\nSee ${term}.\n`);
    edit(README, (text) => `${text}\nSee ${term}.\n`);
    edit('CHANGELOG.md', (text) => `${text}\nSee ${term}.\n`);
    edit('showcase/LICENSE', (text) => `${text}\nSee ${term}.\n`);
    edit(WORKFLOW, (text) => {
      const workflow = JSON.parse(text) as { name: string };
      workflow.name = `Note about my ${term}`;
      return `${JSON.stringify(workflow, null, 2)}\n`;
    });
    const files = checkPortfolio(root)
      .findings.filter((item) => item.kind === 'workshop-reference')
      .map((item) => item.file);
    expect(files.sort()).toEqual(
      ['CHANGELOG.md', README, WORKFLOW, 'showcase/LICENSE', 'showcase/README.md'].sort(),
    );
  });

  it('does not flag words that merely contain "thesis"', () => {
    edit(
      'CHANGELOG.md',
      (text) =>
        `${text}\nA hypothesis, a synthesis, a parenthesis, an antithesis, a prosthesis, an epenthesis.\n`,
    );
    expect(checkPortfolio(root).findings).toEqual([]);
  });

  it('checks sticky-note content and Code-node strings in workflow.json, not only the name', () => {
    edit(WORKFLOW, (text) => {
      const workflow = JSON.parse(text) as { nodes: object[] };
      workflow.nodes.push(
        {
          id: 'sticky-1',
          name: 'Note',
          type: 'n8n-nodes-base.stickyNote',
          typeVersion: 1,
          position: [0, 0],
          parameters: { content: 'Part of my Masterthesis' },
        },
        {
          id: 'code-1',
          name: 'Code',
          type: 'n8n-nodes-base.code',
          typeVersion: 2,
          position: [200, 0],
          parameters: { jsCode: "return [{ json: { s: 'Bachelorarbeit' } }];" },
        },
      );
      return `${JSON.stringify(workflow, null, 2)}\n`;
    });
    const hits = checkPortfolio(root).findings.filter((f) => f.kind === 'workshop-reference');
    expect(hits).toHaveLength(2);
  });

  it('allows origin: thesis in meta.json, which is never published', () => {
    edit(`workflows/${SLUG}/meta.json`, (text) =>
      text.replace(/"origin":\s*"[^"]*"/, '"origin": "thesis"'),
    );
    expect(checkPortfolio(root).errors).toEqual([]);
    expect(checkPortfolio(root).findings).toEqual([]);
  });

  it('cannot be released through allowedValues', () => {
    edit(WORKFLOW, (text) => {
      const workflow = JSON.parse(text) as { name: string };
      workflow.name = 'Flow VaerLebox';
      return `${JSON.stringify(workflow, null, 2)}\n`;
    });
    edit(`workflows/${SLUG}/meta.json`, (text) => {
      const meta = JSON.parse(text) as WorkflowMeta;
      meta.allowedValues = [{ path: 'name', value: 'Flow VaerLebox', reason: 'Demo' }];
      return JSON.stringify(meta);
    });
    const kinds = checkPortfolio(root).findings.map((item) => item.kind);
    expect(kinds).toContain('workshop-reference');
  });

  it('does not check meta.json, which is never published', () => {
    edit(`workflows/${SLUG}/meta.json`, (text) => text.replace('"new"', '"new", "x": "CC-Setup"'));
    expect(checkPortfolio(root).errors.length).toBeGreaterThan(0); // unknown field, not a finding
    expect(checkPortfolio(root).findings).toEqual([]);
  });
});

describe('consistency (inconsistent)', () => {
  const inconsistent = (): string[] =>
    checkPortfolio(root)
      .findings.filter((item) => item.kind === 'inconsistent')
      .map((item) => `${item.file} ${item.excerpt}`);

  it('requires the root README to link every slug folder', () => {
    edit('showcase/README.md', (text) =>
      text
        .replaceAll(`(workflows/${SLUG})`, '(workflows)')
        .replaceAll(`href="workflows/${SLUG}"`, 'href="workflows"'),
    );
    expect(inconsistent()).toEqual(['showcase/README.md work…(27)']);
  });

  it('requires the root README to link every screenshot', () => {
    edit('showcase/README.md', (text) =>
      text.replaceAll(`workflows/${SLUG}/screenshot.png`, 'x.png'),
    );
    const found = checkPortfolio(root).findings.map((item) => item.kind);
    expect(found).toContain('inconsistent');
    expect(found).toContain('markdown-link');
  });

  it('rejects a root README that mentions a slug outside portfolio.json', () => {
    edit('showcase/README.md', (text) => `${text}\nAlso see workflows/other-flow.\n`);
    expect(inconsistent()).toEqual(['showcase/README.md othe…(10)']);
  });

  it('requires a Required credentials heading in the prototype README', () => {
    edit(README, (text) => text.replace('## Required credentials', '## Credentials'));
    expect(inconsistent()).toEqual([`${README} Requ…(20)`]);
  });

  it('requires every credential under that heading', () => {
    edit(`workflows/${SLUG}/meta.json`, (text) =>
      text.replace('["slackApi"]', '["slackApi", "openAiApi"]'),
    );
    expect(inconsistent()).toEqual([`${README} open…(9)`]);
  });

  it('does not accept a credential mentioned only in another section', () => {
    edit(README, (text) =>
      text.replace(
        '## Required credentials\n\n- `slackApi`\n',
        '## Required credentials\n\nNone.\n\n## Notes\n\n`slackApi`\n',
      ),
    );
    expect(inconsistent()).toEqual([`${README} slac…(8)`]);
  });

  it('accepts credentials in a subsection of the heading', () => {
    edit(README, (text) => text.replace('- `slackApi`', '### Chat\n\n- `slackApi`'));
    expect(inconsistent()).toEqual([]);
  });

  it('needs no heading when the prototype has no credentials', () => {
    edit(`workflows/${SLUG}/meta.json`, (text) => text.replace('["slackApi"]', '[]'));
    edit(README, (text) => text.replace('## Required credentials', '## Credentials'));
    expect(inconsistent()).toEqual([]);
  });
});

describe('workflow.json checks', () => {
  it('does not mistake JSON escapes in code for UNC paths, but finds real paths', () => {
    const code = (jsCode: string): string => {
      const workflow = JSON.parse(read(WORKFLOW)) as { nodes: object[] };
      workflow.nodes = [
        {
          id: 'n9',
          name: 'Code',
          type: 'n8n-nodes-base.code',
          typeVersion: 2,
          position: [0, 0],
          parameters: { jsCode },
        },
      ];
      return `${JSON.stringify(workflow, null, 2)}\n`;
    };
    const escapes = code("const a = 'x\\nstream\\nend'; const r = /\\bset\\b/;");
    expect(escapes).toContain('\\\\nstream\\\\n');
    write(WORKFLOW, escapes);
    expect(checkPortfolio(root).findings).toEqual([]);
    for (const realPath of ['/home/jane/x', 'C:\\Users\\jane\\x', '\\\\server\\share']) {
      write(WORKFLOW, code(`const p = "${realPath}";`));
      const hits = checkPortfolio(root).findings.filter((item) => item.kind === 'local-path');
      expect(hits.length, realPath).toBeGreaterThan(0);
      expect(hits[0]?.path, realPath).toBe('nodes[0].parameters.jsCode');
    }
  });

  it('reports invalid JSON as an error', () => {
    write(WORKFLOW, '{ broken');
    expect(checkPortfolio(root).errors).toContain(`${WORKFLOW}: is not valid JSON.`);
  });
});

describe('checkShowcaseFiles', () => {
  it('flags files that are not part of the showcase (unexpected-file)', () => {
    const files = new Map<string, Uint8Array>([
      ['README.md', Buffer.from('# x\n')],
      ['index.html', Buffer.from('<p>x</p>')],
      [`workflows/${SLUG}/meta.json`, Buffer.from('{}')],
      ['workflows/x/extra.md', Buffer.from('x')],
    ]);
    const found = checkShowcaseFiles(files, undefined, new Map(), []);
    expect(summary(found).sort()).toEqual([
      'index.html unexpected-file',
      `workflows/${SLUG}/meta.json unexpected-file`,
      'workflows/x/extra.md unexpected-file',
    ]);
  });
});

describe('build', () => {
  it('copies exactly the published files and never meta.json', () => {
    const names = buildShowcase(root, out);
    expect(names).toEqual([
      'CHANGELOG.md',
      'LICENSE',
      'README.md',
      `workflows/${SLUG}/README.md`,
      `workflows/${SLUG}/screenshot.png`,
      `workflows/${SLUG}/workflow.json`,
    ]);
    const onDisk: string[] = [];
    const walk = (folder: string): void => {
      for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
        const full = path.join(folder, entry.name);
        if (entry.isDirectory()) {
          walk(full);
        } else {
          onDisk.push(path.relative(out, full).split(path.sep).join('/'));
        }
      }
    };
    walk(out);
    expect(onDisk.sort()).toEqual([...names].sort());
    expect(onDisk.some((name) => name.endsWith('meta.json'))).toBe(false);
    expect(fs.readFileSync(path.join(out, 'README.md'), 'utf8')).toBe(read('showcase/README.md'));
  });

  it('replaces an existing output folder and writes identical bytes on every run', () => {
    fs.mkdirSync(out, { recursive: true });
    fs.writeFileSync(path.join(out, 'old.html'), '<p>old</p>');
    buildShowcase(root, out);
    expect(fs.existsSync(path.join(out, 'old.html'))).toBe(false);
    const first = fs.readFileSync(path.join(out, 'README.md'));
    buildShowcase(root, out);
    expect(fs.readFileSync(path.join(out, 'README.md')).equals(first)).toBe(true);
  });

  it('fails on check findings and writes nothing', () => {
    edit('showcase/README.md', (text) => `${text}\nkey ${FAKE_OPENAI}\n`);
    let error: unknown;
    try {
      buildShowcase(root, out);
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(BuildError);
    const problems = (error as BuildError).problems.join('\n');
    expect(problems).toContain('FINDING showcase/README.md');
    expect(problems).not.toContain(FAKE_OPENAI);
    expect(fs.existsSync(out)).toBe(false);
  });

  it('checks the output again and removes it when the written bytes differ', () => {
    const realWrite = fs.writeFileSync.bind(fs);
    const spy = vi.spyOn(fs, 'writeFileSync').mockImplementation((target, data, options) => {
      const text = String(target).endsWith(`${path.sep}README.md`)
        ? `${typeof data === 'string' ? data : Buffer.from(data.buffer).toString('utf8')}\nVaerLebox\n`
        : data;
      realWrite(target, text, options);
    });
    try {
      expect(() => buildShowcase(root, out)).toThrow(BuildError);
    } finally {
      spy.mockRestore();
    }
    expect(fs.existsSync(out)).toBe(false);
  });

  it('reports the findings of the output check by file', () => {
    const realWrite = fs.writeFileSync.bind(fs);
    const spy = vi.spyOn(fs, 'writeFileSync').mockImplementation((target, data, options) => {
      const text = String(target).endsWith(`${path.sep}LICENSE`) ? 'VaerLebox' : data;
      realWrite(target, text, options);
    });
    let problems: string[] = [];
    try {
      buildShowcase(root, out);
    } catch (error) {
      problems = (error as BuildError).problems;
    } finally {
      spy.mockRestore();
    }
    expect(problems).toEqual(
      expect.arrayContaining([
        expect.stringContaining('FINDING LICENSE line 1 workshop-reference Vaer…(9)'),
      ]),
    );
  });

  it('builds the real package', () => {
    const files = buildShowcase(path.resolve(import.meta.dirname, '..'), out);
    expect(files).toEqual([
      'CHANGELOG.md',
      'LICENSE',
      'README.md',
      'workflows/contact-request-intake-via-webhook/README.md',
      'workflows/contact-request-intake-via-webhook/screenshot.png',
      'workflows/contact-request-intake-via-webhook/workflow.json',
      'workflows/customer-message-classification/README.md',
      'workflows/customer-message-classification/screenshot.png',
      'workflows/customer-message-classification/workflow.json',
      'workflows/invoice-extraction-from-emails/README.md',
      'workflows/invoice-extraction-from-emails/screenshot.png',
      'workflows/invoice-extraction-from-emails/workflow.json',
      'workflows/overdue-invoice-reminders/README.md',
      'workflows/overdue-invoice-reminders/screenshot-sub-dunning-level.png',
      'workflows/overdue-invoice-reminders/screenshot.png',
      'workflows/overdue-invoice-reminders/sub-dunning-level.json',
      'workflows/overdue-invoice-reminders/workflow.json',
    ]);
    // Generous timeout: the real build reads and checks all files and is slow on loaded CI runners.
  }, 60_000);

  it('loadPortfolio hands over exactly the bytes that were checked', () => {
    const loaded = loadPortfolio(root);
    expect(loaded.report).toEqual({ findings: [], errors: [] });
    expect([...loaded.files.keys()].sort()).toEqual([
      'CHANGELOG.md',
      'LICENSE',
      'README.md',
      README,
      `workflows/${SLUG}/screenshot.png`,
      WORKFLOW,
    ]);
    expect(loaded.metas.get(SLUG)?.requiredCredentials).toEqual(['slackApi']);
    expect(formatReport(loaded.report)).toEqual(['check: OK']);
  });
});
