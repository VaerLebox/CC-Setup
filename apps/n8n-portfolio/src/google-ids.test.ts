import { describe, expect, it } from 'vitest';
import { checkWorkflow } from './check.js';
import { sanitizeWorkflow } from './sanitize.js';
import type { WorkflowMeta } from './types.js';

// Synthetic, ID-shaped values; not real resources.
const REAL_ID = '1aBcD3fGhIjKlMnOpQrStUvWxYz0123456789_-AbCdE';
const REAL_URL = `https://docs.google.com/spreadsheets/d/${REAL_ID}/edit#gid=0`;
const REAL_TITLE = 'Private budget 2026';

const META: WorkflowMeta = {
  slug: 'demo',
  requiredCredentials: [],
  origin: 'new',
  allowedValues: [],
};

function workflow(type: string, parameters: Record<string, unknown>) {
  return {
    name: 'Demo',
    nodes: [{ id: 'n1', name: 'Sheet', type, typeVersion: 4, position: [0, 0], parameters }],
    connections: {},
    settings: { executionOrder: 'v1' },
  };
}

const SHEETS = 'n8n-nodes-base.googleSheets';

function sanitizedParameters(type: string, parameters: Record<string, unknown>) {
  const result = sanitizeWorkflow(workflow(type, parameters));
  return { params: result.workflow.nodes[0]?.parameters, result };
}

describe('Google ID replacement in pull', () => {
  it('replaces a real documentId and drops cached title and URL', () => {
    const { params, result } = sanitizedParameters(SHEETS, {
      documentId: {
        __rl: true,
        value: REAL_ID,
        mode: 'list',
        cachedResultName: REAL_TITLE,
        cachedResultUrl: REAL_URL,
      },
    });
    expect(params?.documentId).toEqual({ __rl: true, value: 'YOUR_SHEET_ID', mode: 'id' });
    expect(result.replacements.map((r) => r.path)).toEqual(['nodes[0].parameters.documentId']);
    expect(JSON.stringify(result)).not.toContain(REAL_ID);
    expect(JSON.stringify(result)).not.toContain(REAL_TITLE);
  });

  it('replaces URL-mode values', () => {
    const { params } = sanitizedParameters(SHEETS, {
      documentId: { __rl: true, value: REAL_URL, mode: 'url' },
    });
    expect(params?.documentId).toEqual({ __rl: true, value: 'YOUR_SHEET_ID', mode: 'id' });
  });

  it('uses YOUR_FILE_ID for Drive and Docs nodes', () => {
    const { params } = sanitizedParameters('n8n-nodes-base.googleDrive', {
      fileId: { __rl: true, value: REAL_ID, mode: 'id' },
      folderId: REAL_ID,
    });
    expect(params).toEqual({
      fileId: { __rl: true, value: 'YOUR_FILE_ID', mode: 'id' },
      folderId: 'YOUR_FILE_ID',
    });
  });

  it('replaces a sheetName locator that carries a URL, keeps a plain tab name', () => {
    const url = sanitizedParameters(SHEETS, {
      sheetName: { __rl: true, value: REAL_URL, mode: 'url', cachedResultName: REAL_TITLE },
    });
    expect(url.params?.sheetName).toEqual({ __rl: true, value: 'YOUR_SHEET_ID', mode: 'id' });
    const name = sanitizedParameters(SHEETS, {
      sheetName: { __rl: true, value: 'Sheet1', mode: 'name' },
    });
    expect(name.params?.sheetName).toEqual({ __rl: true, value: 'Sheet1', mode: 'name' });
    expect(name.result.replacements).toEqual([]);
  });

  it('blocks a Google domain mid-string but keeps a plain tab name (alternation edge case)', () => {
    for (const value of ['see docs.google.com/x', 'x drive.google.com', '  https://example.com']) {
      const r = sanitizedParameters(SHEETS, { sheetName: { __rl: true, value, mode: 'name' } });
      expect(r.params?.sheetName).toEqual({ __rl: true, value: 'YOUR_SHEET_ID', mode: 'id' });
    }
    const plain = sanitizedParameters(SHEETS, {
      sheetName: { __rl: true, value: 'notes about https://x', mode: 'name' },
    });
    expect(plain.result.replacements).toEqual([]);
  });
  it('leaves placeholders, expressions and non-Google nodes untouched', () => {
    const own = {
      documentId: { __rl: true, value: 'YOUR_SHEET_ID', mode: 'id' },
      sheetName: { __rl: true, value: '={{ $json.tab }}', mode: 'id' },
      fileId: '={{ $json.id }}',
    };
    const google = sanitizedParameters(SHEETS, own);
    expect(google.params).toEqual(own);
    expect(google.result.replacements).toEqual([]);
    const other = { documentId: { __rl: true, value: REAL_ID, mode: 'id' } };
    expect(sanitizedParameters('n8n-nodes-base.set', other).params).toEqual(other);
  });

  it('finds locators nested in arrays', () => {
    const { params } = sanitizedParameters(SHEETS, {
      options: { list: [{ documentId: { __rl: true, value: REAL_ID, mode: 'id' } }] },
    });
    expect(JSON.stringify(params)).not.toContain(REAL_ID);
  });
});

describe('Google ID check', () => {
  it('blocks real IDs, URLs and cached values without printing them', () => {
    const findings = checkWorkflow(
      workflow(SHEETS, {
        documentId: { __rl: true, value: REAL_ID, mode: 'id', cachedResultName: REAL_TITLE },
        sheetName: { __rl: true, value: REAL_URL, mode: 'url' },
        fileId: REAL_ID,
      }),
      META,
    ).filter((f) => f.kind === 'google-id');
    expect(findings.map((f) => f.path)).toEqual([
      'nodes[0].parameters.documentId',
      'nodes[0].parameters.sheetName',
      'nodes[0].parameters.fileId',
    ]);
    expect(JSON.stringify(findings)).not.toContain(REAL_ID.slice(0, 8));
  });

  it('blocks cached values even when the ID is a placeholder', () => {
    const findings = checkWorkflow(
      workflow(SHEETS, {
        documentId: { __rl: true, value: 'YOUR_SHEET_ID', mode: 'id', cachedResultUrl: 'x' },
      }),
      META,
    );
    expect(findings.map((f) => f.kind)).toEqual(['google-id']);
  });

  it('accepts placeholders and does not mutate the checked document', () => {
    const clean = workflow(SHEETS, {
      documentId: { __rl: true, value: 'YOUR_SHEET_ID', mode: 'id' },
    });
    expect(checkWorkflow(clean, META)).toEqual([]);
    const dirty = workflow(SHEETS, { documentId: { __rl: true, value: REAL_ID, mode: 'id' } });
    checkWorkflow(dirty, META);
    expect(JSON.stringify(dirty)).toContain(REAL_ID);
  });

  it('ignores non-Google nodes and malformed nodes', () => {
    const other = workflow('n8n-nodes-base.set', { documentId: { __rl: true, value: REAL_ID } });
    expect(checkWorkflow(other, META).filter((f) => f.kind === 'google-id')).toEqual([]);
    const malformed = checkWorkflow({ nodes: [null, 5] }, META);
    expect(malformed.every((f) => f.kind !== 'google-id')).toBe(true);
  });
});

const SHEET_LOCATOR = { __rl: true, value: 'YOUR_SHEET_ID', mode: 'id' };
const FILE_LOCATOR = { __rl: true, value: 'YOUR_FILE_ID', mode: 'id' };

describe('Google ID replacement: expressions', () => {
  it('replaces "=" expressions with a literal ID or URL in documentId and sheetName', () => {
    const { params } = sanitizedParameters(SHEETS, {
      documentId: { __rl: true, value: `=${REAL_ID}`, mode: 'id' },
      sheetName: { __rl: true, value: `=${REAL_URL}`, mode: 'url' },
    });
    expect(params?.documentId).toEqual(SHEET_LOCATOR);
    expect(params?.sheetName).toEqual(SHEET_LOCATOR);
  });

  it('keeps purely dynamic expressions', () => {
    const own = {
      documentId: { __rl: true, value: '={{ $json.documentIdentifierLongName }}', mode: 'id' },
      fileId: "={{ $('Previous Node').item.json.fileIdentifierLong }}",
      folderId: '={{ $node["Lookup"].json.folderIdentifierLong }}',
    };
    const result = sanitizedParameters(SHEETS, own);
    expect(result.params).toEqual(own);
    expect(result.result.replacements).toEqual([]);
  });

  it.each([
    `={{ $ifEmpty($json.id, '${REAL_ID}') }}`,
    `={{ $if($json.ok, "${REAL_ID}", $json.other) }}`,
    `={{ $json["${REAL_ID}"] }}`,
    `={{ $json.id || '${REAL_URL}' }}`,
  ])('does not treat a literal inside a $-call or index as harmless: %#', (value) => {
    const { params } = sanitizedParameters(SHEETS, { fileId: value });
    expect(params?.fileId).toBe('YOUR_FILE_ID');
    const findings = checkWorkflow(workflow(SHEETS, { fileId: value }), META);
    expect(findings.some((f) => f.kind === 'google-id')).toBe(true);
    expect(JSON.stringify(findings)).not.toContain(REAL_ID.slice(0, 8));
  });
});

describe('Google ID replacement: keys and shapes', () => {
  it.each(['sheetId', 'presentationId', 'documentURL', 'parents', 'driveId', 'spreadsheetId'])(
    'replaces a raw string in %s',
    (key) => {
      const { params } = sanitizedParameters('n8n-nodes-base.googleSlides', { [key]: REAL_ID });
      expect(params?.[key]).toBe('YOUR_FILE_ID');
    },
  );

  it('uses the sheet placeholder for sheetId on Google Sheets', () => {
    expect(sanitizedParameters(SHEETS, { sheetId: REAL_ID }).params?.sheetId).toBe('YOUR_SHEET_ID');
  });

  it('replaces IDs inside string arrays and keeps harmless entries', () => {
    const { params } = sanitizedParameters('n8n-nodes-base.googleDrive', {
      parents: [REAL_ID, 'YOUR_FILE_ID', `=${REAL_ID}`],
    });
    expect(params?.parents).toEqual(['YOUR_FILE_ID', 'YOUR_FILE_ID', 'YOUR_FILE_ID']);
  });

  it('handles locators with __rl "true" and without __rl marker', () => {
    const { params } = sanitizedParameters(SHEETS, {
      documentId: { __rl: 'true', value: REAL_ID, mode: 'id', cachedResultName: REAL_TITLE },
      sheetName: { value: REAL_URL, mode: 'url', cachedResultUrl: REAL_URL },
    });
    expect(params?.documentId).toEqual({ __rl: 'true', value: 'YOUR_SHEET_ID', mode: 'id' });
    expect(params?.sheetName).toEqual({ value: 'YOUR_SHEET_ID', mode: 'id' });
  });
});

describe('Google ID cache fields', () => {
  it('removes cache fields from locators of non-Google nodes and keeps the value', () => {
    const { params, result } = sanitizedParameters('n8n-nodes-base.set', {
      documentId: { ...FILE_LOCATOR, cachedResultName: REAL_TITLE, cachedResultUrl: REAL_URL },
    });
    expect(params?.documentId).toEqual(FILE_LOCATOR);
    expect(result.replacements.map((r) => r.path)).toEqual(['nodes[0].parameters.documentId']);
    expect(JSON.stringify(result)).not.toContain(REAL_TITLE);
  });

  it('removes cache fields next to a placeholder ID on Google nodes', () => {
    const { params } = sanitizedParameters(SHEETS, {
      documentId: { ...SHEET_LOCATOR, cachedResultName: REAL_TITLE },
    });
    expect(params?.documentId).toEqual(SHEET_LOCATOR);
  });

  it('check flags cache fields on non-Google nodes', () => {
    const findings = checkWorkflow(
      workflow('n8n-nodes-base.set', {
        documentId: { ...FILE_LOCATOR, cachedResultName: REAL_TITLE },
      }),
      META,
    );
    expect(findings.map((f) => f.kind)).toEqual(['google-id']);
    expect(JSON.stringify(findings)).not.toContain(REAL_TITLE);
  });
});
