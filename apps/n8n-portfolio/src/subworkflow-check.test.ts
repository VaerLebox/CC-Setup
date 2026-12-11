import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildShowcase } from './build.js';
import { checkPortfolio, loadPortfolio, type FileFinding } from './check-files.js';
import { checkShowcaseFiles } from './showcase.js';
import { makePng } from './png.test-helper.js';

const fixtureRoot = path.resolve(import.meta.dirname, '..', 'fixtures', 'subworkflow');
const demoRoot = path.resolve(import.meta.dirname, '..', 'fixtures', 'demo');
const FOLDER = 'workflows/demo-dunning';
const MAIN = `${FOLDER}/workflow.json`;
const SUB = `${FOLDER}/sub-demo-level.json`;
const SUB_PNG = `${FOLDER}/screenshot-sub-demo-level.png`;
const README = `${FOLDER}/README.md`;
const META = `${FOLDER}/meta.json`;
const ID = ['AbC', '123', 'xyZ9'].join('');

let root = '';
let out = '';

beforeEach(() => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'subflow-'));
  root = path.join(tmp, 'in');
  out = path.join(tmp, 'out');
  fs.cpSync(fixtureRoot, root, { recursive: true });
});

afterEach(() => {
  fs.rmSync(path.dirname(root), { recursive: true, force: true });
});

const file = (relative: string): string => path.join(root, ...relative.split('/'));
const read = (relative: string): string => fs.readFileSync(file(relative), 'utf8');
const write = (relative: string, content: string | Buffer): void => {
  fs.writeFileSync(file(relative), content);
};
const json = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;

interface Doc {
  nodes: { type: string; parameters: Record<string, unknown> }[];
  settings: Record<string, unknown>;
}

interface MetaDoc {
  requiredCredentials: string[];
  allowedValues: unknown[];
  subWorkflows?: { name: string; requiredCredentials: string[] }[];
}

/** Knoten an `index`; negative Werte zählen vom Ende. */
function nodeAt(value: Doc, index: number): Doc['nodes'][number] {
  const found = value.nodes.at(index);
  if (found === undefined) {
    throw new Error('missing node');
  }
  return found;
}

function editJson(relative: string, change: (value: Doc) => void): void {
  const value = JSON.parse(read(relative)) as Doc;
  change(value);
  write(relative, json(value));
}

function editMeta(change: (meta: MetaDoc) => void): void {
  const meta = JSON.parse(read(META)) as MetaDoc;
  change(meta);
  write(META, json(meta));
}

function editText(relative: string, change: (text: string) => string): void {
  write(relative, change(read(relative)));
}

function found(): string[] {
  return checkPortfolio(root).findings.map((item: FileFinding) => `${item.file} ${item.kind}`);
}

describe('fixture with a sub-workflow (end to end)', () => {
  it('passes check and the demo stays green', () => {
    expect(checkPortfolio(root)).toEqual({ findings: [], errors: [] });
    expect(checkPortfolio(demoRoot)).toEqual({ findings: [], errors: [] });
  });

  it('loads and builds the sub files; meta.json is not published, README and manifest are unchanged', () => {
    const written = buildShowcase(root, out);
    expect(written).toEqual(
      [
        'CHANGELOG.md',
        'LICENSE',
        'README.md',
        MAIN,
        README,
        `${FOLDER}/screenshot.png`,
        SUB_PNG,
        SUB,
      ].sort(),
    );
    expect(fs.existsSync(path.join(out, ...META.split('/')))).toBe(false);
    expect(fs.readFileSync(path.join(out, 'README.md'), 'utf8')).toBe(read('showcase/README.md'));
    expect(loadPortfolio(root).manifest?.workflows).toEqual(['demo-dunning']);
  });

  it('refuses to build when a sub file has a finding, and checks the output again', () => {
    editText(SUB, (text) => text.replace('"Level"', '"someone@company.test"'));
    expect(() => buildShowcase(root, out)).toThrow(/build failed/);
    expect(fs.existsSync(out)).toBe(false);
  });
});

describe('files (missing-file, unexpected-file)', () => {
  it.each([SUB, SUB_PNG])('reports %s missing when meta.subWorkflows lists it', (name) => {
    fs.rmSync(file(name));
    expect(found()).toContain(`${name} missing-file`);
  });

  it('reports sub files without an entry in meta.subWorkflows', () => {
    editMeta((meta) => {
      delete meta.subWorkflows;
    });
    expect(found().filter((item) => item.endsWith('unexpected-file'))).toHaveLength(2);
    expect(found()).toContain(`${MAIN} inconsistent`); // the call has no sub-workflow any more
  });

  it('reports a third entry (also with files)', () => {
    editMeta((meta) => {
      meta.subWorkflows = [
        ...(meta.subWorkflows ?? []),
        { name: 'x-one', requiredCredentials: [] },
        { name: 'x-two', requiredCredentials: [] },
      ];
    });
    expect(checkPortfolio(root).errors.join()).toMatch(/more than 2 entries/);
    expect(found().filter((item) => item.endsWith('unexpected-file'))).toHaveLength(2);
  });

  it('reports a stray sub file outside the file list', () => {
    write(`${FOLDER}/sub-other.json`, '{}\n');
    expect(found()).toContain(`${FOLDER} unexpected-file`);
  });

  it.skipIf(process.platform === 'win32')('refuses a sub file as a symbolic link', () => {
    const real = path.join(root, 'real.json');
    fs.copyFileSync(file(SUB), real);
    fs.rmSync(file(SUB));
    fs.symlinkSync(real, file(SUB));
    expect(checkPortfolio(root).errors).toContain(`${SUB}: is not a regular file.`);
    fs.rmSync(file(SUB));
    fs.symlinkSync(file(SUB_PNG), file(SUB));
    expect(checkPortfolio(root).errors.length).toBeGreaterThan(0);
  });
});

describe('rules of workflow.json apply to sub-*.json (U5)', () => {
  it.each([
    [
      'a private url',
      (text: string) => text.replace('"Level"', '"http://localhost:5678/x"'),
      'private-url',
    ],
    ['an e-mail', (text: string) => text.replace('"Level"', '"a@company.test"'), 'email'],
    [
      'a workshop term',
      (text: string) => text.replace('"Level"', '"CC-Setup"'),
      'workshop-reference',
    ],
    [
      'an issue reference',
      (text: string) => text.replace('"Level"', '"see #121"'),
      'workshop-reference',
    ],
    [
      'a workflow id',
      (text: string) => text.replace('"Level"', `"/workflow/${ID}"`),
      'workflow-reference',
    ],
  ])('reports %s', (_label, change, kind) => {
    editText(SUB, change);
    expect(found()).toContain(`${SUB} ${kind}`);
  });

  it('applies the workshop rule to cachedResultName and to escaped text', () => {
    editText(MAIN, (text) => text.replace('Dunning level (demo)', 'CC-Setup level'));
    expect(found()).toContain(`${MAIN} workshop-reference`);
  });

  it('reports unknown settings such as errorWorkflow', () => {
    editJson(SUB, (value) => {
      value.settings['errorWorkflow'] = 'x';
    });
    expect(found()).toContain(`${SUB} unknown-field`);
  });

  it('requires the canonical form', () => {
    write(SUB, JSON.stringify(JSON.parse(read(SUB))));
    expect(checkPortfolio(root).errors.join()).toMatch(/not in canonical form/);
  });

  it('applies the PNG check to screenshot-sub-*.png', () => {
    write(SUB_PNG, makePng({ width: 100 }));
    expect(found().some((item) => item.startsWith(`${SUB_PNG} image-`))).toBe(true);
  });
});

describe('workflow-reference in published files', () => {
  it.each([
    ['README.md', README],
    ['root README', 'showcase/README.md'],
    ['CHANGELOG.md', 'CHANGELOG.md'],
  ])('finds an id in %s, also in comments', (_label, name) => {
    editText(name, (text) => `${text}\n<!-- /workflow/${ID} -->\n`);
    expect(found().some((item) => item.endsWith('workflow-reference'))).toBe(true);
  });

  it('finds an id in meta.json, also inside an allowedValues value', () => {
    editMeta((meta) => {
      meta.allowedValues = [{ path: 'nodes[0].x', value: `/api/v1/workflows/${ID}`, reason: 'r' }];
    });
    expect(found()).toContain(`${META} workflow-reference`);
  });

  it('does not report a lowercase documentation path', () => {
    editText(README, (text) => `${text}\nSee /workflow/templates in the docs.\n`);
    expect(checkPortfolio(root)).toEqual({ findings: [], errors: [] });
  });

  it.each([
    ['source parameter', { source: 'parameter', workflowJson: '{}' }],
    ['unknown source', { source: 'foo' }],
    ['localFile', { source: 'localFile', workflowPath: 'x.json' }],
    ['url', { source: 'url', workflowUrl: 'https://n8n.io/x.json' }],
    ['a filled workflowId', { workflowId: { __rl: true, mode: 'list', value: 'x1' } }],
  ])('reports %s in any published json', (_label, parameters) => {
    for (const name of [MAIN, SUB]) {
      const original = read(name);
      editJson(name, (value) => {
        nodeAt(value, -1).parameters = parameters;
      });
      expect(found()).toContain(`${name} workflow-reference`);
      write(name, original);
    }
  });
});

describe('sub-workflow consistency (inconsistent)', () => {
  it('reports a call without a matching sub-workflow', () => {
    editText(MAIN, (text) => text.replace('Dunning level (demo)', 'Other flow'));
    expect(found()).toEqual(
      expect.arrayContaining([`${MAIN} inconsistent`, `${SUB} inconsistent`]),
    );
  });

  it('reports a call node when there is no sub-workflow at all', () => {
    editMeta((meta) => {
      delete meta.subWorkflows;
    });
    fs.rmSync(file(SUB));
    fs.rmSync(file(SUB_PNG));
    expect(found()).toContain(`${MAIN} inconsistent`);
  });

  it('reports a sub-workflow that is never called', () => {
    editJson(MAIN, (value) => {
      nodeAt(value, 1).type = 'n8n-nodes-base.noOp';
      nodeAt(value, 1).parameters = {};
    });
    expect(found()).toContain(`${SUB} inconsistent`);
  });

  it.each([
    ['a webhook', 'n8n-nodes-base.webhook'],
    ['a schedule trigger', 'n8n-nodes-base.scheduleTrigger'],
    ['a second execute trigger', 'n8n-nodes-base.executeWorkflowTrigger'],
  ])('reports %s in the sub-workflow', (_label, type) => {
    editJson(SUB, (value) => {
      value.nodes.push({
        id: 's9',
        name: 'Extra',
        type,
        typeVersion: 1,
        position: [0, 0],
        parameters: {},
      } as Doc['nodes'][number]);
    });
    expect(found()).toContain(`${SUB} inconsistent`);
  });

  it('reports a sub-workflow without its own trigger', () => {
    editJson(SUB, (value) => {
      value.nodes.shift();
    });
    expect(found()).toContain(`${SUB} inconsistent`);
  });

  it('requires the README to embed the image and link the file', () => {
    editText(README, (text) => text.replace('screenshot-sub-demo-level.png', 'screenshot.png'));
    expect(found()).toContain(`${README} inconsistent`);
    editText(README, (text) =>
      text.replace('[sub-demo-level.json](sub-demo-level.json)', '`sub-demo-level.json`'),
    );
    expect(
      found().filter((item) => item === `${README} inconsistent`).length,
    ).toBeGreaterThanOrEqual(2);
  });

  it.each([
    [
      'an HTML comment',
      (text: string) =>
        `<!--\n1. Import sub-demo-level.json\n-->\n${text.replace(/import/gi, 'load')}`,
    ],
    [
      'a code block',
      (text: string) =>
        `\`\`\`\nImport sub-demo-level.json\n\`\`\`\n${text.replace(/import/gi, 'load')}`,
    ],
    [
      'the word important',
      (text: string) =>
        `${text.replace(/import/gi, 'load')}\nImportant: sub-demo-level.json workflow.json\n`,
    ],
  ])('does not count import steps inside %s', (_label, change) => {
    editText(README, change);
    expect(found()).toContain(`${README} inconsistent`);
  });

  it('reports two sub-workflows with the same name', () => {
    editMeta((meta) => {
      meta.subWorkflows = [
        { name: 'demo-level', requiredCredentials: [] },
        { name: 'demo-twin', requiredCredentials: [] },
      ];
    });
    write(`${FOLDER}/sub-demo-twin.json`, read(SUB));
    write(`${FOLDER}/screenshot-sub-demo-twin.png`, fs.readFileSync(file(SUB_PNG)));
    expect(found().filter((item) => item === `${FOLDER}/workflow.json inconsistent`).length).toBe(
      1,
    );
  });

  it('requires the union of main and sub credentials under Required credentials', () => {
    editMeta((meta) => {
      meta.subWorkflows = [{ name: 'demo-level', requiredCredentials: ['openAiApi'] }];
    });
    expect(found()).toContain(`${README} inconsistent`);
    editText(README, (text) => text.replace('- `slackApi`', '- `slackApi`\n- `openAiApi`'));
    expect(checkPortfolio(root)).toEqual({ findings: [], errors: [] });
  });

  it('requires only the sub credentials when the main workflow has none', () => {
    editMeta((meta) => {
      meta.requiredCredentials = [];
      meta.subWorkflows = [{ name: 'demo-level', requiredCredentials: ['openAiApi'] }];
    });
    expect(found()).toContain(`${README} inconsistent`);
  });

  it.each([
    ['links', (text: string) => `${text}\n[x](workflows/demo-dunning/sub-demo-level.json)\n`],
    ['names', (text: string) => `${text}\nSee screenshot-sub-demo-level.png\n`],
    ['names in upper case', (text: string) => `${text}\nSUB-X.JSON\n`],
  ])('does not allow the root README to mention a sub file (%s)', (_label, change) => {
    editText('showcase/README.md', change);
    expect(found()).toContain('showcase/README.md inconsistent');
  });

  it('handles a long adversarial run of "sub-" without a file ending (no ReDoS)', () => {
    editText('showcase/README.md', (text) => `${text}\n${'sub-'.repeat(50_000)}\n`);
    expect(found()).not.toContain('showcase/README.md inconsistent');
    editText('showcase/README.md', (text) => `${text}\n${'sub-'.repeat(50_000)}x.png\n`);
    expect(found()).toContain('showcase/README.md inconsistent');
  });
});

describe('import steps in the README (in order)', () => {
  it('passes with the three steps in order', () => {
    expect(checkPortfolio(root).findings).toEqual([]);
  });

  it.each([
    [
      'importing the sub-workflow',
      'Import [sub-demo-level.json](sub-demo-level.json) into n8n first.',
      'Open [sub-demo-level.json](sub-demo-level.json) first.',
    ],
    ['importing workflow.json', 'Import `workflow.json` into n8n.', 'Open `workflow.json`.'],
    [
      'selecting in the calling node',
      'In the node "Calculate level", select',
      'In the node "Calculate level", look at',
    ],
  ])('reports a missing step: %s', (_label, from, to) => {
    editText(README, (text) => text.replace(from, to));
    expect(found()).toContain(`${README} inconsistent`);
  });

  it('reports a wrong order', () => {
    editText(README, (text) =>
      text
        .replace(
          '1. Import [sub-demo-level.json](sub-demo-level.json) into n8n first.',
          '1. Import `workflow.json` into n8n.',
        )
        .replace(
          '2. Import `workflow.json` into n8n.',
          '2. Import [sub-demo-level.json](sub-demo-level.json) into n8n.',
        ),
    );
    expect(found()).toContain(`${README} inconsistent`);
  });

  it('does not count the selection step before the imports', () => {
    editText(README, (text) => {
      const select =
        '3. In the node "Calculate level", select "Dunning level (demo)" from the workflow list.\n';
      return text.replace(select, '').replace('## Setup\n\n', `## Setup\n\n${select}`);
    });
    expect(found()).toContain(`${README} inconsistent`);
  });
});

describe('allowedValues scope (U7)', () => {
  const mail = 'someone@company.test';
  const mailPath = 'nodes[1].parameters.text';
  const entry = (pathValue: string) => ({ path: pathValue, value: mail, reason: 'demo' });

  function putMail(name: string): void {
    editJson(name, (value) => {
      nodeAt(value, -1).parameters.text = mail;
    });
  }

  it('releases a prefixed value only in its sub file', () => {
    putMail(SUB);
    editJson(SUB, (value) => {
      nodeAt(value, 1).parameters.text = mail;
    });
    editMeta((meta) => {
      meta.allowedValues = [entry(`sub-demo-level.json:${mailPath}`)];
    });
    expect(checkPortfolio(root)).toEqual({ findings: [], errors: [] });
  });

  it('does not let a prefixed entry release the same path in workflow.json', () => {
    putMail(MAIN);
    editJson(MAIN, (value) => {
      nodeAt(value, 1).parameters.text = mail;
    });
    editMeta((meta) => {
      meta.allowedValues = [entry(`sub-demo-level.json:${mailPath}`)];
    });
    expect(found()).toEqual(expect.arrayContaining([`${MAIN} email`, `${SUB} invalid-exception`]));
  });

  it('does not let an unprefixed entry release a value in a sub file', () => {
    editJson(SUB, (value) => {
      nodeAt(value, 1).parameters.text = mail;
    });
    editMeta((meta) => {
      meta.allowedValues = [entry(mailPath)];
    });
    expect(found()).toEqual(expect.arrayContaining([`${SUB} email`, `${MAIN} invalid-exception`]));
  });

  it('ignores a prefix for a name that is not in meta.subWorkflows', () => {
    editMeta((meta) => {
      meta.allowedValues = [entry(`sub-unknown.json:${mailPath}`)];
    });
    expect(found()).toContain(`${MAIN} invalid-exception`);
  });
});

describe('file list in showcase.ts', () => {
  const listed = [{ name: 'x', requiredCredentials: [] }];
  const meta = {
    slug: 'demo',
    requiredCredentials: [],
    origin: 'new' as const,
    allowedValues: [],
    subWorkflows: listed,
  };
  const unexpected = (name: string): boolean =>
    checkShowcaseFiles(
      new Map([[`workflows/demo/${name}`, Buffer.from('{}')]]),
      undefined,
      new Map([['demo', meta]]),
      [],
    ).some((item) => item.kind === 'unexpected-file');

  it('accepts sub-x.json and screenshot-sub-x.png for a listed name', () => {
    expect(unexpected('sub-x.json')).toBe(false);
    expect(unexpected('screenshot-sub-x.png')).toBe(false);
  });

  it.each([
    'sub-y.json',
    'screenshot-sub-y.png',
    'sub-.json',
    'sub-a/b.json',
    'Sub-x.json',
    'screenshot-sub-x.PNG',
    'sub-x.json.png',
    '.sub-x.json',
    'sub-x.json\n',
  ])('rejects %j', (name) => {
    expect(unexpected(name)).toBe(true);
  });
});
