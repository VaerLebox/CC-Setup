/** portfolio.json */
export interface PortfolioManifest {
  /** SemVer, z. B. "1.0.0" */
  version: string;
  title: string;
  /** Einleitung, Englisch, höchstens 1000 Zeichen */
  introEn: string;
  /** Kurze deutsche Zusammenfassung, höchstens 600 Zeichen */
  summaryDe: string;
  /** Slugs in Anzeigereihenfolge; jeder muss als Ordner existieren */
  workflows: string[];
}

/** workflows/<slug>/meta.json – alle Texte Englisch, reiner Text (kein HTML, kein Markdown) */
export interface WorkflowMeta {
  /** /^[a-z0-9]+(-[a-z0-9]+)*$/, höchstens 60 Zeichen, gleich dem Ordnernamen */
  slug: string;
  title: string;
  /** Ein Satz für die Karte, höchstens 200 Zeichen */
  summary: string;
  problem: string;
  solution: string;
  steps: string[];
  setup: string[];
  /** Vom Sanitizer gemeldete Zugangsdaten-Typen, z. B. "openAiApi" */
  requiredCredentials: string[];
  origin: 'thesis' | 'new';
  allowedValues: AllowedValue[];
}

export interface AllowedValue {
  /** JSON-Pfad, z. B. "nodes[3].parameters.url" */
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
  | 'invalid-exception';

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
