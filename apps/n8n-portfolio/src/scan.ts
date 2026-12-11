import type { FindingKind } from './types.js';

/** Ein Treffer der Textprüfung; `value` ist der Originaltext und darf nie ausgegeben werden. */
export interface Hit {
  kind: FindingKind;
  value: string;
}

/** Maskierte Darstellung für Befunde: erste 4 Zeichen + Länge (CI-Logs sind öffentlich). */
export function mask(value: string): string {
  // Nur druckbare Zeichen anzeigen, damit Steuerzeichen das Log nicht manipulieren können.
  const head = Array.from(value.slice(0, 4), (char) =>
    /[\p{L}\p{N}\p{P}\p{S}]/u.test(char) ? char : '?',
  ).join('');
  return `${head}…(${String(value.length)})`;
}

// Alle Muster folgen der Regel aus #36 (N-D2): keine verschachtelten Quantoren (kein
// katastrophales Backtracking); manche Quantoren sind nach oben offen, die Laufzeit bleibt linear.
const SECRET_PATTERNS: readonly RegExp[] = [
  /\bsk-[A-Za-z0-9_-]{10,}/g,
  /\bgh[pousr]_[A-Za-z0-9]{20,}/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/g,
  /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g,
  /\bAIza[A-Za-z0-9_-]{30,}/g,
  /\beyJ[A-Za-z0-9_-]{5,}\.eyJ[A-Za-z0-9_-]{5,}/g,
  /-----BEGIN [A-Z0-9 ]{1,40}-----/g,
  /\b[sr]k_(?:live|test)_[A-Za-z0-9]{8,}/g,
  // Google-Ressourcenpfade ohne Schema (HTTP-Request an die API, Notizen mit `docs.google.com/d/<id>`).
  /\/(?:spreadsheets\/(?:d\/)?|(?:document|file|presentation|forms)\/d\/|files\/|folders\/)[A-Za-z0-9_-]{15,}/g,
  // Bei Webhook-URLs ist der Pfad selbst das Geheimnis.
  /\bhooks\.slack\.com\/services\/[A-Za-z0-9/_-]{6,}/gi,
  /\bdiscord(?:app)?\.com\/api\/webhooks\/\d+\/[A-Za-z0-9_-]{8,}/gi,
  /\bapi\.telegram\.org\/bot[A-Za-z0-9:_-]{8,}/gi,
];
const BEARER = /\bBearer\s+([A-Za-z0-9._~+/=-]{8,})/gi;
/** `Basic <base64>` in beliebiger Schreibweise; normale Sätze fängt BASE64_SHAPE ab. */
const BASIC = /\bBasic\s+([A-Za-z0-9+/]{8,}={0,2})/gi;
/** Base64 enthält fast immer Ziffern, Sonderzeichen oder Großbuchstaben mitten im Wort. */
const BASE64_SHAPE = /[0-9+/=]|.[A-Z]/;
/** Unsichtbare Formatzeichen (z. B. Zero-Width-Space), mit denen sich Muster zerteilen ließen. */
const INVISIBLE = /\p{Cf}/gu;
const SCHEME_START = /\b[a-z][a-z0-9+.-]{0,20}:\/\//gi;
const USERINFO_WINDOW = 300;
/** Platzhalter, den der Sanitizer für URL-Zugangsdaten einsetzt (siehe sanitize.ts). */
const URL_PLACEHOLDER_USERINFO = 'YOUR_USER:YOUR_PASSWORD@';
/** Platzhalter, hinter dem noch ein `@` in der Authority steht: Rest eines echten Passworts. */
const PLACEHOLDER_REMAINDER =
  /\b[a-z][a-z0-9+.-]{0,20}:\/\/YOUR_USER:YOUR_PASSWORD@[^\s/?#"'<>]{0,200}@/gi;

const ENTROPY_TOKEN = /[A-Za-z0-9+/_=-]{32,}/g;
const ENTROPY_LIMIT = 4.2;
const HEX_ENTROPY_LIMIT = 3.0;
const HEX = /^[0-9a-f]+$/i;
/** Ein Webhook-Pfad, der nur aus einer UUID besteht, ist ein Geheimnis (N-I2). */
export const UUID_ONLY = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

/** Dateiendungen, die nie eine Domain-Endung sind (`logo@2x.png`). */
const ASSET_EXTENSIONS: ReadonlySet<string> = new Set([
  'png',
  'jpg',
  'jpeg',
  'gif',
  'svg',
  'webp',
  'avif',
  'bmp',
  'ico',
]);
/** Reine camelCase-/PascalCase-Bezeichner mit optionalem Versionssuffix, z. B. `getFooBar_v2`. */
const CAMEL_IDENTIFIER = /^[A-Za-z][a-z]{2,}(?:[A-Z][a-z]{2,})+(?:[_-]?v?\d{1,3})?$/;

const EMAIL = /[\p{L}\p{N}._%+-]{1,64}@([\p{L}\p{N}-]{1,63}(?:\.[\p{L}\p{N}-]{1,63})+)/gu;
const EXAMPLE_DOMAINS: ReadonlySet<string> = new Set(['example.com', 'example.org', 'example.net']);

const URL_TOKEN = /\b[a-z][a-z0-9+.-]{0,20}:\/\/[^\s"'<>]+/gi;
const URL_HOST = /^[a-z][a-z0-9+.-]*:\/\/(?:[^/?#@]*@)?(\[[^\]]*\]|[^/?#:]*)/i;
const LOCALHOST_WORD = /(?<![\w.-])localhost(?![\w-])/gi;
const LOCAL_PATH =
  /(?<![\w.~%-])(?:\/(?:home|Users|root)\/[^\s/]|\/mnt\/[a-z]\/)|\b[A-Za-z]:[\\/]{1,2}(?:Users|Documents and Settings)[\\/]/g;
const IPV4 =
  /(?<![\d.])(?:25[0-5]|2[0-4]\d|1?\d?\d)(?:\.(?:25[0-5]|2[0-4]\d|1?\d?\d)){3}(?!\.?\d)/g;
const IPV6 =
  /(?<![\w:])(?:[0-9a-f]{1,4}:){7}[0-9a-f]{1,4}(?![\w:])|(?<![\w:])(?:[0-9a-f]{1,4}:){1,6}:(?:[0-9a-f]{1,4}(?::[0-9a-f]{1,4}){0,5})?(?![\w:])|(?<![\w:])::1(?![\w:])|\[[0-9a-f:]{2,39}\]/gi;
const UNC_PATH = /(?<![\w\\])\\{2,4}[A-Za-z0-9_.-]{2,}\\{1,2}[^\s\\]/g;

/** Öffentliche API-Hosts, die in Workflows vorkommen dürfen (exakter Host, kein Suffix). */
const KNOWN_HOSTS: ReadonlySet<string> = new Set([
  'api.openai.com',
  'api.anthropic.com',
  'generativelanguage.googleapis.com',
  'www.googleapis.com',
  'sheets.googleapis.com',
  'gmail.googleapis.com',
  'api.github.com',
  'github.com',
  'raw.githubusercontent.com',
  'slack.com',
  'hooks.slack.com',
  'api.telegram.org',
  'api.notion.com',
  'graph.microsoft.com',
  'api.airtable.com',
  'api.openweathermap.org',
  'api.stripe.com',
  'api.sendgrid.com',
  'api.mistral.ai',
  'api.groq.com',
  'openrouter.ai',
  'discord.com',
  'jsonplaceholder.typicode.com',
  'httpbin.org',
  'n8n.io',
  'docs.n8n.io',
  'api.n8n.io',
]);
const PRIVATE_SUFFIXES = [
  '.localhost',
  '.local',
  '.internal',
  '.lan',
  '.localdomain',
  '.fritz.box',
  '.home.arpa',
];
/** Tunnel- und Dynamic-DNS-Dienste: führen fast immer zu Marcs Heimzugang (N-E3). */
const TUNNEL_SUFFIXES = [
  '.myfritz.net',
  '.ts.net',
  '.duckdns.org',
  '.dynv6.net',
  '.ddns.net',
  '.no-ip.org',
  '.trycloudflare.com',
  '.loca.lt',
  '.localtunnel.me',
  '.serveo.net',
  '.n8n.cloud',
];

function shannonEntropy(value: string): number {
  const counts = new Map<string, number>();
  for (const char of value) {
    counts.set(char, (counts.get(char) ?? 0) + 1);
  }
  let entropy = 0;
  for (const count of counts.values()) {
    const share = count / value.length;
    entropy -= share * Math.log2(share);
  }
  return entropy;
}

function isHighEntropy(token: string): boolean {
  if (UUID_ONLY.test(token) || CAMEL_IDENTIFIER.test(token)) {
    return false;
  }
  const entropy = shannonEntropy(token);
  return HEX.test(token) ? entropy >= HEX_ENTROPY_LIMIT : entropy >= ENTROPY_LIMIT;
}

function scanSecretPatterns(text: string, hits: Hit[]): void {
  for (const pattern of SECRET_PATTERNS) {
    for (const match of text.matchAll(pattern)) {
      hits.push({ kind: 'secret-pattern', value: match[0] });
    }
  }
  for (const match of text.matchAll(BEARER)) {
    if (!(match[1] ?? '').startsWith('YOUR_')) {
      hits.push({ kind: 'secret-pattern', value: match[0] });
    }
  }
  for (const match of text.matchAll(BASIC)) {
    const data = match[1] ?? '';
    if (!data.startsWith('YOUR_') && BASE64_SHAPE.test(data)) {
      hits.push({ kind: 'secret-pattern', value: match[0] });
    }
  }
  for (const match of text.matchAll(PLACEHOLDER_REMAINDER)) {
    hits.push({ kind: 'secret-pattern', value: match[0] });
  }
}

/**
 * Meldet jedes `scheme://…:…@`-Muster (Passwort in der URL), auch bei ungültigen URLs mit `@`,
 * `/`, Leerzeichen oder `"` im Passwort (#49). Bewusst grob: im Zweifel Abbruch.
 */
function scanUrlCredentials(text: string, hits: Hit[]): void {
  for (const start of text.matchAll(SCHEME_START)) {
    const from = start.index + start[0].length;
    const line = text.slice(from, from + USERINFO_WINDOW).split(/[\r\n]/, 1)[0] ?? '';
    const separator = line.search(/[/?#]/);
    const colon = line.indexOf(':');
    const colonInAuthority = colon >= 0 && (separator < 0 || colon < separator);
    if (colonInAuthority && line.indexOf('@', colon) >= 0) {
      hits.push({ kind: 'secret-pattern', value: start[0] + line });
    }
  }
}

function scanEntropy(text: string, hits: Hit[]): void {
  for (const match of text.matchAll(ENTROPY_TOKEN)) {
    if (isHighEntropy(match[0])) {
      hits.push({ kind: 'high-entropy', value: match[0] });
    }
  }
}

function scanEmails(text: string, hits: Hit[]): void {
  for (const match of text.matchAll(EMAIL)) {
    const domain = (match[1] ?? '').toLowerCase();
    const extension = domain.slice(domain.lastIndexOf('.') + 1);
    if (!EXAMPLE_DOMAINS.has(domain) && !ASSET_EXTENSIONS.has(extension)) {
      hits.push({ kind: 'email', value: match[0] });
    }
  }
}

function ipv4Octets(host: string): number[] | undefined {
  if (!/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) {
    return undefined;
  }
  const octets = host.split('.').map(Number);
  return octets.every((octet) => octet <= 255) ? octets : undefined;
}

function isPrivateIpv4([a = 0, b = 0]: number[]): boolean {
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127)
  );
}

function isPrivateHost(host: string): boolean {
  const octets = ipv4Octets(host);
  if (octets !== undefined) {
    return isPrivateIpv4(octets);
  }
  if (host.includes(':')) {
    return host === '::1' || host === '::' || /^(?:f[cd]|fe80)/.test(host);
  }
  return (
    host === 'localhost' ||
    host.includes('ngrok') ||
    [...PRIVATE_SUFFIXES, ...TUNNEL_SUFFIXES].some(
      (suffix) => host.endsWith(suffix) || host === suffix.slice(1),
    )
  );
}

function isKnownHost(host: string): boolean {
  const base = host.split('.').slice(-2).join('.');
  return KNOWN_HOSTS.has(host) || EXAMPLE_DOMAINS.has(base);
}

/** Pro `://` wird nur für den Host-Treffer dieses Fenster betrachtet, sonst wird `a://a://…` quadratisch. */
const URL_WINDOW = 2048;

/** Pfad dieser URL bis zur nächsten eingebetteten (die separat geprüft wird); hält die Summe linear. */
function ownPath(token: string, hostEnd: number): string {
  const nested = token.indexOf('://', hostEnd);
  return token.slice(hostEnd, nested < 0 ? undefined : nested);
}

/** `offset` zeigt auf den Schemastart in `whole`; der Pfad wird ohne Fenster bis zur nächsten `://` geprüft. */
function classifyUrl(whole: string, offset: number): FindingKind | undefined {
  const parsed = URL_HOST.exec(whole.slice(offset, offset + URL_WINDOW));
  const host = (parsed?.[1] ?? '').toLowerCase().replace(/^\[|\]$/g, '');
  if (host.includes('{') || host.includes('$')) {
    return undefined; // Platzhalter oder Ausdruck, kein fester Host.
  }
  if (host === '') {
    return 'unknown-host'; // Kein Host erkennbar (z. B. `a://`): im Zweifel melden.
  }
  const hostEnd = parsed?.[0].length ?? 0;
  if (isPrivateHost(host) || UUID.test(ownPath(whole, offset + hostEnd))) {
    return 'private-url';
  }
  const isIpLiteral = ipv4Octets(host) !== undefined || host.includes(':');
  return isIpLiteral || isKnownHost(host) ? undefined : 'unknown-host';
}

function scanUrls(text: string, hits: Hit[]): void {
  for (const match of text.matchAll(URL_TOKEN)) {
    // Jedes `://` einzeln prüfen, damit eine verschachtelte URL nicht hinter dem äußeren Host verschwindet.
    for (const start of match[0].matchAll(SCHEME_START)) {
      const kind = classifyUrl(match[0], start.index);
      if (kind !== undefined) {
        hits.push({ kind, value: match[0].slice(start.index, start.index + URL_WINDOW) });
      }
    }
  }
  for (const match of text.matchAll(LOCALHOST_WORD)) {
    hits.push({ kind: 'private-url', value: match[0] });
  }
}

/** `/workflow/<id>` und `/api/v1/(workflows|credentials|executions)/<id>` mit n8n-artiger ID (U3). */
const WORKFLOW_REFERENCE =
  /\/(?:workflow|api\/v1\/(?:workflows|credentials|executions))\/([A-Za-z0-9]{8,})(?![A-Za-z0-9])/g;

/** Nur Kennungen mit Ziffer oder Großbuchstaben: `/workflow/templates` ist ein Doku-Pfad. */
function scanWorkflowReferences(text: string, hits: Hit[]): void {
  for (const match of text.matchAll(WORKFLOW_REFERENCE)) {
    if (/[0-9A-Z]/.test(match[1] ?? '')) {
      hits.push({ kind: 'workflow-reference', value: match[0] });
    }
  }
}

function scanPattern(text: string, pattern: RegExp, kind: FindingKind, hits: Hit[]): void {
  for (const match of text.matchAll(pattern)) {
    hits.push({ kind, value: match[0] });
  }
}

/**
 * Untersucht einen Text auf alles, was nicht veröffentlicht werden darf (ADR 0004, Abschnitt 5).
 * Reine Funktion, linear in der Textlänge. Gibt Treffer mit Originalwert zurück; Aufrufer
 * müssen vor jeder Ausgabe maskieren.
 */
export function scanText(raw: string): Hit[] {
  const visible = raw.replace(INVISIBLE, '');
  const hits: Hit[] = [];
  scanSecretPatterns(visible, hits);
  const text = visible.replaceAll(URL_PLACEHOLDER_USERINFO, '');
  scanUrlCredentials(text, hits);
  scanEntropy(text, hits);
  scanEmails(text, hits);
  scanUrls(text, hits);
  scanWorkflowReferences(text, hits);
  scanPattern(text, LOCAL_PATH, 'local-path', hits);
  scanPattern(text, IPV4, 'ip-address', hits);
  scanPattern(text, IPV6, 'ip-address', hits);
  scanPattern(text, UNC_PATH, 'local-path', hits);
  return hits;
}
