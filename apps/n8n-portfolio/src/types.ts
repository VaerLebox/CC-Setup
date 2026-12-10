/** portfolio.json */
export interface PortfolioManifest {
  /** SemVer, z. B. "1.0.0" */
  version: string;
  /** Slugs in Anzeigereihenfolge (höchstens 4); jeder muss als Ordner existieren */
  workflows: string[];
}

/** workflows/<slug>/meta.json – nur Maschinendaten, wird nicht veröffentlicht (ADR 0005) */
export interface WorkflowMeta {
  /** /^[a-z0-9]+(-[a-z0-9]+)*$/, höchstens 60 Zeichen, gleich dem Ordnernamen */
  slug: string;
  /** Vom Sanitizer gemeldete Zugangsdaten-Typen, z. B. "openAiApi" */
  requiredCredentials: string[];
  origin: 'thesis' | 'new';
  allowedValues: AllowedValue[];
}

export interface AllowedValue {
  /** JSON-Pfad, z. B. "nodes[3].parameters.url", oder "README.md:<zeile>" für die README des Prototyps */
  path: string;
  value: string;
  reason: string;
}

export type OnError = 'stopWorkflow' | 'continueRegularOutput' | 'continueErrorOutput';

export interface SanitizedNode {
  id: string;
  name: string;
  type: string;
  typeVersion: number;
  position: [number, number];
  parameters: Record<string, unknown>;
  disabled?: boolean;
  notes?: string;
  notesInFlow?: boolean;
  retryOnFail?: boolean;
  maxTries?: number;
  waitBetweenTries?: number;
  alwaysOutputData?: boolean;
  executeOnce?: boolean;
  onError?: OnError;
  continueOnFail?: boolean;
}

export interface SanitizedWorkflow {
  name: string;
  nodes: SanitizedNode[];
  connections: Record<string, unknown>;
  settings: { executionOrder?: 'v0' | 'v1' };
}

export type FindingKind =
  | 'unknown-field'
  | 'too-large'
  | 'secret-pattern'
  | 'high-entropy'
  | 'email'
  | 'private-url'
  | 'unknown-host'
  | 'local-path'
  | 'ip-address'
  | 'invalid-exception'
  | 'markdown-link'
  | 'markdown-html'
  | 'workshop-reference'
  | 'missing-file'
  | 'unexpected-file'
  | 'inconsistent'
  | 'image-format'
  | 'image-metadata'
  | 'image-size'
  | 'google-id';

export interface Finding {
  kind: FindingKind;
  path: string;
  /** Maskiert: erste 4 Zeichen + "…(<Länge>)" */
  excerpt: string;
}

export interface Replacement {
  path: string;
  kind: 'email' | 'secret-header' | 'secret-url' | 'replacement';
}

export interface SanitizeResult {
  workflow: SanitizedWorkflow;
  requiredCredentials: string[];
  /** Was ersetzt wurde (Pfad + Art), ohne Originalwerte */
  replacements: Replacement[];
  findings: Finding[];
}

export interface PngInfo {
  width: number;
  height: number;
  /** Chunk-Typen in Dateireihenfolge */
  chunks: string[];
}
