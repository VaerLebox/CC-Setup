// Regeln für den PreToolUse-Hook. Reine Funktionen, damit sie getestet werden können.
// Ergebnis: null (erlaubt) oder { decision: 'deny' | 'ask', reason: string }.
import fs from 'node:fs';
import path from 'node:path';

/** Dateien, die die Regeln des Systems festlegen. Änderungen nur mit Marcs Zustimmung. */
const PROTECTED_PATHS = [
  /(^|\/)\.claude\//,
  /(^|\/)\.github\//,
  /(^|\/)CLAUDE\.md$/,
  /(^|\/)SECURITY\.md$/,
  /(^|\/)LICENSE$/,
  /(^|\/)\.git\/(config|hooks\/)/,
];

// Alles mit ".env" im Dateinamen (.env, .env.local, x.env, .env.example.bak) ist gesperrt.
// Einzige Ausnahme: exakt ".env.example" (Vorlage ohne echte Werte).
const SECRET_FILES = [/(^|\/)[^/]*\.env(\.[^/]*)?$/, /\.(pem|key|p12|pfx)$/];
const ENV_EXAMPLE = /(^|\/)\.env\.example$/;

const isSecretFile = (rel) => !ENV_EXAMPLE.test(rel) && SECRET_FILES.some((re) => re.test(rel));

const EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);

const deny = (reason) => ({ decision: 'deny', reason });
const ask = (reason) => ({ decision: 'ask', reason });

function normalizePath(filePath, projectDir) {
  let p = String(filePath ?? '').replace(/\\/g, '/');
  const root = String(projectDir ?? '').replace(/\\/g, '/');
  if (root && p.startsWith(root + '/')) p = p.slice(root.length + 1);
  // Worktrees liegen unter .claude/worktrees/<name>/ – relativer Pfad innerhalb des Worktrees zählt.
  p = p
    .replace(/^.*\/\.claude\/worktrees\/[^/]+\//, '')
    .replace(/^\.claude\/worktrees\/[^/]+\//, '');
  return p;
}

const DISCORD_PREFIX = 'mcp__plugin_discord_discord__';
const DISCORD_ACTIONS = new Set([
  'reply',
  'edit_message',
  'react',
  'list_emojis',
  'fetch_messages',
]);
const DISCORD_MAX_TEXT = 1500;

/** Geheimnisse und Einstellungen des Discord-Kanals: Befehle, die sie nennen, sind tabu. */
const DISCORD_SECRETS =
  /\.claude\/channels|channels\/discord|cc-setup\/discord\.env|DISCORD_(ACCESS_MODE|STATE_DIR|BOT_TOKEN)|\b(printenv|env)\b[^;&\n]{0,300}DISCORD_/;

/** Längere Befehle werden abgelehnt: Schutz vor Regex-Laufzeit über dem Hook-Timeout (fail-open). */
const MAX_COMMAND_LENGTH = 64 * 1024;

const SNOWFLAKE = /^\d{17,20}$/;
const TEMPLATE_ID = /^0+$/;

/**
 * Wert von KEY=<Ziffern> (auch in Anführungszeichen) aus getrimmten Zeilen.
 * undefined = Schlüssel fehlt, null = kaputte oder doppelte Zeile, sonst die Ziffern.
 * Liegt hier (und nicht in scripts/), weil der Guard keine ungeschützten Dateien importieren darf.
 */
export function findValue(text, key) {
  const startsKey = new RegExp(`^${key}\\s*=`);
  const valid = new RegExp(`^${key}=(?:"(\\d+)"|'(\\d+)'|(\\d+))$`);
  const lines = text
    .split(/\r?\n/)
    .map((raw) => raw.trim())
    .filter((line) => startsKey.test(line));
  if (lines.length === 0) return undefined;
  if (lines.length > 1) return null;
  const match = valid.exec(lines[0]);
  return match ? (match[1] ?? match[2] ?? match[3]) : null;
}

/** Gültige Snowflake-ID (17 bis 20 Ziffern, nicht nur Nullen) oder null. */
export function validId(value) {
  return typeof value === 'string' && SNOWFLAKE.test(value) && !TEMPLATE_ID.test(value)
    ? value
    : null;
}

/** Strenge DM-Kanal-ID: undefined = nicht gesetzt, null = ungültig, sonst die ID. */
export function parseDmChannelIdStrict(text) {
  const value = findValue(text, 'DISCORD_DM_CHANNEL_ID');
  return value === undefined ? undefined : validId(value);
}

/** DM-Kanal-ID aus dem Inhalt von discord.env; leer, wenn fehlend, ungültig oder doppelt. */
export function parseDmChannelId(text) {
  if (typeof text !== 'string') return '';
  const id = parseDmChannelIdStrict(text);
  return typeof id === 'string' ? id : '';
}

/** Liest die DM-Kanal-ID aus der Datei; bei jedem Lesefehler leer (dann verweigert der Guard). */
export function readDmChannelId(file) {
  try {
    return parseDmChannelId(fs.readFileSync(file, 'utf8'));
  } catch {
    // Datei fehlt oder ist nicht lesbar: ohne ID bleibt Discord gesperrt.
    return '';
  }
}

/** Regeln für die Discord-Werkzeuge: nur der Moderator, nur Marcs DM, nur Text. */
export function checkDiscord({ toolName, toolInput, agentType, dmChannelId }) {
  if (!String(toolName ?? '').startsWith(DISCORD_PREFIX)) return null;
  const action = toolName.slice(DISCORD_PREFIX.length);
  if (!DISCORD_ACTIONS.has(action)) {
    return deny(`Das Discord-Werkzeug ${action} ist nicht erlaubt.`);
  }
  if (agentType !== 'moderator') {
    return deny('Nur der Moderator darf Discord nutzen.');
  }
  if (!dmChannelId) {
    return deny('Keine gültige DISCORD_DM_CHANNEL_ID in ~/.config/cc-setup/discord.env.');
  }
  const input = toolInput ?? {};
  const target = action === 'fetch_messages' ? input.channel : input.chat_id;
  if (target !== dmChannelId) {
    return deny('Discord-Nachrichten gehen nur an Marcs Direktnachrichten-Kanal mit dem Bot.');
  }
  if (input.files !== undefined && !(Array.isArray(input.files) && input.files.length === 0)) {
    return deny('Über Discord werden keine Dateien gesendet.');
  }
  if (action === 'reply' || action === 'edit_message') {
    const text = input.text;
    if (typeof text !== 'string' || text.length > DISCORD_MAX_TEXT) {
      return deny(`Discord-Text muss ein Text mit höchstens ${DISCORD_MAX_TEXT} Zeichen sein.`);
    }
  }
  return null;
}

/**
 * Gesperrte Stellen im Obsidian-Vault (Ordner `Brain`, Kurzlink `brain`), egal ob Linux- oder Windows-Pfad:
 * `Agenten/` (nur über brain.mjs), `.git/`, `.githooks/` und `.gitattributes` (Hooks und Filter des Vaults).
 * Das Lookahead verhindert Treffer wie `Agenten-alt` oder `.gitattributes-notes.md`.
 */
const VAULT_AGENTEN = /(^|\/)brain\/Agenten(?![\w.-])/i;
const VAULT_GIT_INTERNALS = /(^|\/)brain\/(\.git|\.githooks|\.gitattributes)(?![\w.-])/i;

/** Löst den echten Pfad des vorhandenen Elternordners auf (Symlinks), der Rest bleibt wie angegeben. */
function resolveExistingParent(filePath, projectDir) {
  const raw = String(filePath ?? '');
  // Laufwerkspfade (C:\...) sind auf Linux nicht aufloesbar; auf Windows selbst schon (sonst entgehen Symlinks/Junctions).
  const foreignDrivePath = process.platform !== 'win32' && /^[a-z]:[\\/]/i.test(raw);
  if (raw === '' || foreignDrivePath || raw.startsWith('~')) return raw;
  let current = path.resolve(String(projectDir ?? '') || '.', raw);
  const rest = [];
  while (!fs.existsSync(current)) {
    const parent = path.dirname(current);
    if (parent === current) return raw;
    rest.unshift(path.basename(current));
    current = parent;
  }
  try {
    return path.join(fs.realpathSync(current), ...rest);
  } catch {
    return raw;
  }
}

/** Wie resolveExistingParent, aber ein Symlink ohne Ziel gilt als Verweis auf eine .env-Datei. */
function resolveFinalPath(filePath, projectDir) {
  const raw = String(filePath ?? '');
  if (raw !== '' && !raw.startsWith('~')) {
    const abs = path.resolve(String(projectDir ?? '') || '.', raw);
    try {
      if (fs.lstatSync(abs).isSymbolicLink() && !fs.existsSync(abs)) return '.env';
    } catch {
      // Datei existiert nicht: normal weiterprüfen.
    }
  }
  return resolveExistingParent(filePath, projectDir);
}

function vaultEditDenial(filePath) {
  const slashed = path.posix.normalize(String(filePath ?? '').replace(/\\/g, '/'));
  if (VAULT_AGENTEN.test(slashed)) {
    return deny(
      'Der Ordner Agenten/ im Vault ist gesperrt. Schreibe dort nur über `node scripts/brain.mjs`.',
    );
  }
  if (VAULT_GIT_INTERNALS.test(slashed)) {
    return deny('.git/, .githooks/ und .gitattributes im Vault sind gesperrt (Hooks und Filter).');
  }
  return null;
}

export function checkEdit({ toolName, filePath, agentType, projectDir }) {
  if (!EDIT_TOOLS.has(toolName)) return null;
  const vaultDenial =
    vaultEditDenial(filePath) ?? vaultEditDenial(resolveExistingParent(filePath, projectDir));
  if (vaultDenial) return vaultDenial;
  if (agentType === 'moderator') {
    return deny(
      'Der Moderator schreibt keinen Code und keine Dateien. Delegiere die Änderung an den passenden Spezialisten-Agenten.',
    );
  }
  const rel = normalizePath(filePath, projectDir);
  // Auch der aufgelöste Pfad zählt: ein Link namens .env.example darf nicht auf .env zeigen.
  if (
    isSecretFile(rel) ||
    isSecretFile(normalizePath(resolveFinalPath(filePath, projectDir), ''))
  ) {
    return deny(
      'Dateien mit Geheimnissen (.env, Schlüssel) dürfen Agenten nicht anlegen oder ändern.',
    );
  }
  if (PROTECTED_PATHS.some((re) => re.test(rel))) {
    return ask(
      `${rel} gehört zu den Regeln des Systems (.claude/, .github/, CLAUDE.md). Änderungen daran brauchen Marcs Zustimmung.`,
    );
  }
  return null;
}

// --- Geheimnis-Schutz in Shell-Befehlen (fail-closed: im Zweifel blockieren) ---

/** Programme, die Dateiinhalte lesen, kopieren oder ausgeben. */
const READ_HELPERS = new Set(
  `cat less more head tail type bat source . grep egrep fgrep rg strings cp mv wc sort uniq cut tr
   jq diff cmp od xxd hexdump base64 awk sed tac nl paste column fold comm join rev get-content gc
   findstr echo printf xargs find`.split(/\s+/),
);

/** Ordner mit Geheimnissen außerhalb des Repos (Pfad in Kleinschreibung, mit "/"). */
const SECRET_DIRS = [
  /\.config\/cc-setup(\/|$)/,
  /\.local\/share\/cc-setup(\/|$)/,
  /xdg_(config|data)_home\}?\/cc-setup(\/|$)/,
  /(^|\/)n8n-raw(\/|$)/,
];

const cleanToken = (t) =>
  t
    .replace(/^[<>&]+/, '')
    .replace(/['"`]/g, '')
    .replace(/\\/g, '/')
    .toLowerCase();

const isSecretPath = (t) => {
  const c = cleanToken(t);
  return c !== '' && (isSecretFile(c) || SECRET_DIRS.some((re) => re.test(c)));
};

const isProtectedPath = (t) => {
  const c = normalizePath(cleanToken(t), '');
  return c !== '' && PROTECTED_PATHS.some((re) => new RegExp(re.source, 'i').test(c));
};

/** Wörter eines Befehls, auch innerhalb von $( ), Backticks und hinter "--opt=". */
const words = (cmd) =>
  cmd
    .split(/[\s()`]+/)
    .flatMap((w) => (w.includes('=') ? [w, w.slice(w.indexOf('=') + 1)] : [w]))
    .filter(Boolean);

const firstWord = (cmd) => cleanToken(cmd.replace(/^(\w+=\S*\s+)*/, '').split(/\s+/)[0] ?? '');

/** Ziele von > und >> sowie Argumente von tee. */
function outputTargets(cmd) {
  const targets = [...cmd.matchAll(/(?:^|[^<>\d&])\d*>>?\|?\s*([^\s&<>|;]+)/g)].map((m) => m[1]);
  const tee = cmd.match(/\btee\b(.*)$/);
  if (tee) targets.push(...tee[1].split(/\s+/).filter((w) => w && !w.startsWith('-')));
  return targets;
}

/** Ziele von < (Eingabeumleitung), ohne Here-Documents (<<) und <( ). */
const inputTargets = (cmd) =>
  [...cmd.matchAll(/(?<!<)<(?![<(])\s*([^\s&<>|;]+)/g)].map((m) => m[1]);

function touchesSecrets(cmd, inSecretDir) {
  const targets = outputTargets(cmd);
  const inputs = inputTargets(cmd);
  if ([...targets, ...inputs].some(isSecretPath)) return true;
  // Auch Lese-Befehle in $( ) oder Backticks erkennen, ohne die Befehlsliste zu verlassen.
  const reads =
    words(cmd).some((w) => READ_HELPERS.has(cleanToken(w))) || READ_HELPERS.has(firstWord(cmd));
  if (reads && words(cmd).some(isSecretPath)) return true;
  // Nach `cd <Geheimnis-Ordner>` sind relative Namen nicht prüfbar: alles Lesende/Schreibende blockieren.
  return inSecretDir && (reads || inputs.length > 0 || targets.length > 0);
}

const isSecretDirCd = (cmd) =>
  /^(cd|pushd|set-location|sl)\b/i.test(cmd) && words(cmd).slice(1).some(isSecretPath);

/** Teilt eine Befehlszeile grob in Einzelbefehle (&&, ||, ;, |, einzelnes &, Zeilenumbruch). */
function splitCommands(command) {
  return String(command)
    .split(/&&|\|\||;|\n|\||(?<![<>&])&(?!>)/)
    .map((c) => c.trim())
    .filter(Boolean);
}

/** Globale Git-Optionen, die einen eigenen Wert als nächstes Wort nehmen. */
const GIT_OPTIONS_WITH_VALUE = new Set([
  '-C',
  '-c',
  '--git-dir',
  '--work-tree',
  '--namespace',
  '--config-env',
  '--super-prefix',
  '--attr-source',
]);

/** Umgebungsvariablen, die Git-Konfiguration oder Hook-Ort verbiegen (auch aus früheren Teilbefehlen). */
const GIT_ENV_OVERRIDE = /(?:^|[^A-Za-z0-9_])(?:GIT_\w*|HOME|XDG_CONFIG_HOME)=/;
const HOOKS_PATH = /core\.hookspath/i;
const ALIAS = /alias\./i;
const INCLUDE = /include(if)?\./i;
/** Schreibzugriff auf .git/config oder .git/hooks/ per Shell. */
const GIT_INTERNALS = /\.git\/(config\b|hooks\/)/;
const WRITES_FILES = /(>|\btee\b|\b(cp|mv|ln|install)\b|\bsed\b[^\n]*\s(-[a-zA-Z]*i|--in-place))/;

/** Nur lesende Git-Unterbefehle darf der Moderator ausführen (alles andere ist verboten). */
const MODERATOR_READ_GIT = new Set([
  'status',
  'log',
  'diff',
  'show',
  'fetch',
  'rev-parse',
  'ls-files',
  'blame',
]);
const BRANCH_LIST_FLAGS = /^--?(a|r|v|vv|l|list|show-current|all|remotes|verbose)$/;
const BRANCH_FILTER_FLAGS = /^--(merged|no-merged|contains|no-contains)$/;
const RUNS_PROGRAMS = /^--(upload-pack|receive-pack|exec|output)\b/;

function moderatorBranchAllowed(args) {
  const filtering = args.some((a) => BRANCH_FILTER_FLAGS.test(a) || a === '--list' || a === '-l');
  return args.every(
    (a) =>
      BRANCH_LIST_FLAGS.test(a) || BRANCH_FILTER_FLAGS.test(a) || (filtering && !a.startsWith('-')),
  );
}

/** true, wenn der Moderator diesen Git-Aufruf ausführen darf. */
function moderatorGitAllowed({ globals, sub, args }) {
  if (sub === '') return globals.length > 0 && globals.every((o) => /^--(version|help)$/.test(o));
  if (globals.some((o) => /^-c/.test(o) || o.startsWith('--config-env'))) return false;
  if (args.some((a) => RUNS_PROGRAMS.test(a))) return false;
  if (MODERATOR_READ_GIT.has(sub)) return true;
  switch (sub) {
    case 'branch':
      return moderatorBranchAllowed(args);
    case 'worktree':
      return (
        ['list', 'prune', 'remove'].includes(args[0]) &&
        !args.some((a) => /^(-f+|--force)$/.test(a))
      );
    case 'remote':
      return args.every((a) => a === '-v' || a === '--verbose');
    case 'config':
      return args.some((a) => /^(--get\S*|--list|-l)$/.test(a)) && !args.some((a) => ALIAS.test(a));
    case 'pull':
      return args.includes('--ff-only') && !args.some((a) => /^(-r|--rebase(=.*)?)$/.test(a));
    default:
      return false;
  }
}

/** Entfernt Anführungszeichen und ersetzt Shell-Sonderzeichen, damit `(git`, `$(git`, `\git` erkannt werden. */
function cleanCommand(cmd) {
  return cmd
    .replace(/["']/g, '')
    .replace(/[()$`{}<>]/g, ' ')
    .replace(/\\(.)/g, '$1'); // wie bash: `\x` wird zu `x` (`g\it` ist `git`)
}

/** Bei `gh`-Aufrufen sind Anführungszeichen-Texte (--body "…") Daten, keine Befehle. */
const GH_SEGMENT = /^\s*(?:\w+=\S*\s+)*gh(?:\s|$)/;
const SAFE_QUOTED = /'[^']*'|"[^"$`]*"/g;
// Fail closed: mit `\`, `&`, `$` oder Backtick im Segment (maskierte Anführungszeichen, Substitution) wird
// nichts entfernt, der Rohtext wird geprüft.
const UNSAFE_CHARS = /[\\&$\x60]/;
function stripGhText(cmd) {
  return GH_SEGMENT.test(cmd) && !UNSAFE_CHARS.test(cmd) ? cmd.replace(SAFE_QUOTED, ' ') : cmd;
}

/** Ein Aufruf, der pusht, auch wenn `push` nicht direkt hinter `git` steht (`git $(echo push)`). */
function isPushLike(g) {
  return (
    g.sub === 'push' ||
    g.sub === 'send-pack' ||
    (g.sub !== 'commit' && (g.args.includes('push') || g.args.includes('send-pack')))
  );
}

/**
 * Findet `git`-Aufrufe in einem Einzelbefehl, ohne Regex mit offenen Quantoren (lineare Laufzeit).
 * Liefert je Aufruf die globalen Optionen, das Unterkommando und die restlichen Wörter.
 */
function gitInvocations(cmd) {
  const tokens = cleanCommand(stripGhText(cmd)).split(/\s+/).filter(Boolean);
  const starts = [];
  tokens.forEach((token, index) => {
    if (/(^|\/)git(\.exe)?$/i.test(token)) starts.push(index);
  });
  // Jeder Aufruf reicht nur bis zum nächsten `git`-Wort: so bleibt die Gesamtarbeit linear.
  return starts.map((start, n) => {
    const end = starts[n + 1] ?? tokens.length;
    const globals = [];
    let i = start + 1;
    while (i < end && tokens[i].startsWith('-')) {
      globals.push(tokens[i]);
      if (GIT_OPTIONS_WITH_VALUE.has(tokens[i])) {
        i += 1;
        globals.push(tokens[i] ?? '');
      }
      i += 1;
    }
    return { globals, sub: i < end ? tokens[i] : '', args: tokens.slice(i + 1, end) };
  });
}

/** true, wenn ein `git push` ohne explizites Ziel den aktuellen Branch pusht. */
function pushTargetsCurrentBranch(cmd) {
  const args = cmd
    .replace(/^.*?\bpush\b/, '')
    .trim()
    .split(/\s+/)
    .filter((a) => a && !a.startsWith('-'));
  const refspecs = args.slice(1);
  return refspecs.length === 0 || refspecs.some((r) => r === 'HEAD' || r === '@');
}

/** true, wenn das Wort auf den Vault zeigt (`brain`, `~/brain`, `/…/Brain`, `--git-dir=…/brain/.git`). */
function isVaultPath(word) {
  return (
    isVaultPathSlashed(word.replace(/\\/g, '/')) || isVaultPathSlashed(word.replace(/\\/g, ''))
  );
}

function isVaultPathSlashed(word) {
  const w = word
    .replace(/^\$\{HOME\}/, 'HOME')
    .replace(/^\$/, '')
    .replace(/^--[\w-]+=/, '')
    .replace(/^[A-Za-z_]\w*=/, '')
    .replace(/\/(\.git)?\/?$/, '');
  return /^(?:(?:~|HOME|\.{1,2}|[a-z]:)?\/(?:.*\/)?)?brain(?:\/.*)?$/i.test(w);
}

/** true, wenn das Arbeitsverzeichnis der Vault oder ein Unterordner davon ist. */
function isVaultCwd(cwd) {
  return /(^|\/)brain(\/|$)/i.test(cwd.replace(/\\/g, '/'));
}

/** `gh repo create … --push` pusht ebenfalls (aus dem Arbeitsverzeichnis oder `--source`). */
function isGhRepoCreatePush(cmd) {
  const t = cleanCommand(cmd).split(/\s+/);
  return (
    /(^|\/)gh(\.exe)?$/i.test(t[0] ?? '') &&
    t[1] === 'repo' &&
    t[2] === 'create' &&
    t.includes('--push')
  );
}

const GIT_WORD = /(^|\/)git(\.exe)?$/i;
const DIR_OPTION_VALUE = /^(?:-C|--git-dir|--work-tree)$/;
const DIR_OPTION_INLINE = /^(?:--git-dir=|--work-tree=|-C(?=.))(.*)$/;
const ASSIGNMENT = /^[A-Za-z_]\w*=(.*)$/;
/** Pfade, die erst die Shell auflöst (Variable, Platzhalter, Substitution, `~user`); nur `$HOME` ist eindeutig. */
const DYNAMIC_PATH = /[$`*?[{]|^~[^/]/;
const HOME_PATH = /^\$\{?HOME\}?(\/[^$`*?[{]*)?$/;

/** Rohe Wörter eines Einzelbefehls ohne Anführungszeichen. */
function rawWords(cmd) {
  return cmd.replace(/["']/g, '').split(/\s+/).filter(Boolean);
}

/** `$(git rev-parse --show-toplevel)` ist das eigene Repo und kein dynamischer Pfad. */
const OWN_TOPLEVEL = /\$\(\s*git\s+rev-parse\s+--show-toplevel\s*\)/g;

/** Zuweisungen `NAME=wert` eines Einzelbefehls (nur ein Vault-Pfad als Wert zählt). */
function assignmentValues(cmd) {
  return rawWords(cmd)
    .map((w) => ASSIGNMENT.exec(w)?.[1])
    .filter((v) => v !== undefined);
}

/** Ziel von cd/pushd (auch mit `builtin`, `command`, `eval`, `exec` davor). */
function cdTarget(cmd) {
  const words = rawWords(cmd.replace(OWN_TOPLEVEL, '/repo'));
  while (/^(builtin|command|eval|exec)$/.test(words[0]?.replace(/^[({]+/, '') ?? '')) words.shift();
  const first = words[0]?.replace(/^[({]+/, '');
  if (first !== 'cd' && first !== 'pushd') return undefined;
  return words.slice(1).find((w) => !/^-(P|L|e|@)?-?$/.test(w));
}

/** Verzeichnis-Angaben eines Einzelbefehls: Ziel von cd/pushd, Werte von -C/--git-dir/--work-tree. */
function directoryTargets(cmd) {
  const words = rawWords(cmd.replace(OWN_TOPLEVEL, '/repo'));
  const targets = [];
  const cd = cdTarget(cmd);
  if (cd !== undefined) targets.push(cd);
  if (words.some((w) => GIT_WORD.test(w))) {
    words.forEach((w, i) => {
      if (DIR_OPTION_VALUE.test(w) && words[i + 1] !== undefined) targets.push(words[i + 1]);
      const inline = DIR_OPTION_INLINE.exec(w);
      if (inline) targets.push(inline[1]);
    });
  }
  return targets;
}

/** Wert von `--source` bei `gh repo create`. */
function ghSourceTargets(cmd) {
  const words = rawWords(cmd);
  return words
    .map((w, i) => (w === '--source' ? words[i + 1] : /^--source=(.*)$/.exec(w)?.[1]))
    .filter((v) => v !== undefined);
}

/** true, wenn ein Push (oder `gh repo create --push`) den Vault als Quelle haben könnte. */
function pushesVault(commands, cwd) {
  if (isVaultCwd(String(cwd ?? ''))) return true;
  return commands.some(({ cmd, gits }) => {
    const sources = [
      ...directoryTargets(cmd),
      ...gits.filter((g) => g.sub === 'send-pack').flatMap((g) => g.args),
      ...(isGhRepoCreatePush(cmd) ? ghSourceTargets(cmd) : []),
    ];
    return (
      sources.some((t) => isVaultPath(t) || (DYNAMIC_PATH.test(t) && !HOME_PATH.test(t))) ||
      assignmentValues(cmd).some(isVaultPath) ||
      copiesVault(cmd, gits)
    );
  });
}

const COPY_PROGRAMS = /^(?:\S*\/)?(?:ln|cp|rsync|mv|install)$/;

/** Kopie oder Link des Vaults (`ln -s`, `cp -r`, `rsync`, `git clone`) als Umweg für einen Push der Kopie. */
function copiesVault(cmd, gits) {
  const words = rawWords(cmd);
  return (
    (COPY_PROGRAMS.test(words[0] ?? '') && words.slice(1).some(isVaultPath)) ||
    gits.some((g) => g.sub === 'clone' && g.args.some(isVaultPath))
  );
}

/** Argument von `sh|bash|zsh -c "…"` als eigene Teilbefehle (rekursiv, begrenzte Tiefe). */
const SHELL_C = /\b(?:ba|z|da)?sh\s+(?:-\w+\s+)*-\w*c\s+(["'])((?:(?!\1)[\s\S])*)\1/g;
function expandShellC(text, depth = 0) {
  const inner = depth < 3 ? [...text.matchAll(SHELL_C)].map((m) => m[2]) : [];
  return [...splitCommands(text), ...inner.flatMap((t) => expandShellC(t, depth + 1))];
}

/** Schreibzugriffe per Shell auf gesperrte Vault-Stellen (Agenten/, .git/, .githooks/, .gitattributes). */
const VAULT_GUARDED = /(^|\/)brain\/(Agenten|\.git|\.githooks|\.gitattributes)(?![\w.-])/i;
const VAULT_REDIRECT = />>?(?!\s*&)(?!\s*\/dev\/null)/;
const VAULT_WRITERS =
  /\b(tee|cp|mv|ln|install|touch|rm|truncate|dd)\b|\bsed\b[^\n]*\s(-[a-zA-Z]*i|--in-place)/;

/** Relativer Pfad auf gesperrte Vault-Stellen (nach `cd ~/brain`). */
const VAULT_GUARDED_RELATIVE =
  /(^|[\s"'>=(])(\.\/)?(Agenten|\.git|\.githooks|\.gitattributes)(?![\w.-])/i;

function writesGuardedVault(commands, cwd) {
  const inVault =
    isVaultCwd(String(cwd ?? '')) ||
    commands.some(({ cmd }) => {
      const t = cdTarget(cmd);
      return t !== undefined && isVaultPath(t);
    });
  const slashed = commands.map(({ cmd }) => cmd.replace(/\\/g, '/'));
  const guardedCd = slashed.some(
    (cmd) => /^[({\s]*(cd|pushd)\s/.test(cmd) && VAULT_GUARDED.test(cmd.replace(/["']/g, '')),
  );
  return slashed.some(
    (cmd) =>
      (VAULT_REDIRECT.test(cmd) || VAULT_WRITERS.test(cmd)) &&
      (guardedCd ||
        VAULT_GUARDED.test(cmd.replace(/["']/g, '')) ||
        (inVault && VAULT_GUARDED_RELATIVE.test(cmd))),
  );
}

export function checkBash({ command, agentType, currentBranch, cwd }) {
  const full = String(command ?? '');
  const onMain = currentBranch === 'main' || currentBranch === 'master';

  if (full.length > MAX_COMMAND_LENGTH) {
    return deny('Der Befehl ist zu lang (über 64 KB). Teile ihn in kleinere Schritte auf.');
  }

  // Pipe-Stücke einzeln prüfen (statt `curl[^|]*\|…`): lineare Laufzeit.
  const pipeParts = full.replace(/\|\|/g, ';').split('|');
  if (
    pipeParts.some(
      (part, i) =>
        i > 0 && /^\s*(sudo\s+)?(ba|z)?sh\b/.test(part) && /\b(curl|wget)\b/.test(pipeParts[i - 1]),
    )
  ) {
    return deny('Skripte aus dem Internet direkt auszuführen ist verboten.');
  }

  if (DISCORD_SECRETS.test(full)) {
    return deny('Der Discord-Kanal-Ordner und seine Einstellungen sind für Agenten tabu.');
  }

  const commands = expandShellC(full).map((cmd) => ({
    cmd,
    gits: gitInvocations(cmd),
  }));

  // Umgebungsvariablen können in einem früheren Teilbefehl gesetzt sein (`export …; git commit`).
  if (
    GIT_ENV_OVERRIDE.test(full) &&
    commands.some(({ gits }) =>
      gits.some((g) => g.sub === 'commit' || g.sub === 'merge' || isPushLike(g)),
    )
  ) {
    return deny(
      'Git-Einstellungen per GIT_*-Variablen, HOME oder XDG_CONFIG_HOME sind bei commit/push/merge verboten.',
    );
  }

  // Der Vault bleibt lokal: kein Push dorthin, auch nicht mit globalen Optionen vor `push`.
  // Geprüft werden nur Verzeichnis-Angaben (-C, --git-dir, --work-tree, cd/pushd, --source) und das
  // Arbeitsverzeichnis, nicht jedes Wort `brain` (Commit-Text, Branch-Name).
  if (
    commands.some(({ cmd, gits }) => gits.some(isPushLike) || isGhRepoCreatePush(cmd)) &&
    pushesVault(commands, cwd)
  ) {
    return deny(
      'Der Vault wird von Agenten nie gepusht. Das entscheidet nur Marc. Verzeichnisse bei Push-Befehlen als feste Pfade angeben (keine Variablen, Platzhalter oder Substitution außer $HOME).',
    );
  }

  if (writesGuardedVault(commands, cwd)) {
    return deny(
      'Im Vault sind Agenten/, .git/, .githooks/ und .gitattributes für Schreibzugriffe per Befehl gesperrt (Agenten/ nur über `node scripts/brain.mjs`).',
    );
  }

  let inSecretDir = false;
  for (const { cmd, gits } of commands) {
    const clean = cleanCommand(cmd);

    if (
      agentType === 'moderator' &&
      gits.length > 0 &&
      (/\bxargs\b/.test(cmd) || !gits.every(moderatorGitAllowed))
    ) {
      return deny(
        'Der Moderator darf Git nur lesend nutzen (status, log, diff, show, fetch, worktree, pull --ff-only). Delegiere die Umsetzung an einen Spezialisten-Agenten.',
      );
    }

    if (agentType === 'moderator' && /\bgh\s+(alias|extension)\b/.test(clean)) {
      return deny('Der Moderator darf keine gh-Aliase oder -Erweiterungen verwenden.');
    }

    if (
      gits.some(
        (g) =>
          (g.sub === 'commit' || g.sub === 'merge' || isPushLike(g)) &&
          g.globals.some((o) => /^--(git-dir|work-tree)(=|$)/.test(o)),
      )
    ) {
      return deny('--git-dir und --work-tree sind bei commit/push/merge verboten.');
    }

    if (
      gits.some(
        (g) =>
          g.globals.some((o) => ALIAS.test(o)) ||
          (g.sub === 'config' && g.args.some((a) => ALIAS.test(a))),
      )
    ) {
      return deny('Git-Aliase dürfen nicht per Befehlszeile gesetzt werden.');
    }

    if (
      gits.some(
        (g) =>
          g.globals.some((o) => INCLUDE.test(o)) ||
          (g.sub === 'config' && g.args.some((a) => INCLUDE.test(a))),
      )
    ) {
      return deny('include.path und includeIf dürfen nicht per Befehlszeile gesetzt werden.');
    }

    const readsConfig = gits.some(
      (g) => g.sub === 'config' && g.args.some((a) => /^(--get\S*|--list|-l|--unset\S*)$/.test(a)),
    );
    if (gits.length > 0 && HOOKS_PATH.test(clean) && !readsConfig) {
      return deny('core.hooksPath darf nicht gesetzt werden (Hooks bleiben aktiv).');
    }

    if (
      gits.some(
        (g) =>
          g.args.some((a) => a === '--no-verify' || a.startsWith('--no-v')) ||
          (g.sub === 'commit' && g.args.some((a) => /^-[a-zA-Z]*n/.test(a))),
      )
    ) {
      return deny('Prüfungen dürfen nicht mit --no-verify übersprungen werden.');
    }

    if (gits.some(isPushLike)) {
      if (
        /\s(-f|--force|--force-with-lease|--force-if-includes)(\s|=|$)/.test(clean) ||
        /\s\+\S+/.test(clean)
      ) {
        return deny('Force-Push ist verboten. Neue Commits pushen statt Historie umzuschreiben.');
      }
      if (/(\s|:)(main|master)(\s|$)/.test(clean + ' ')) {
        return deny(
          'Direkte Pushes auf main sind verboten. Arbeite auf einem Feature-Branch und öffne einen PR.',
        );
      }
      if (/\s--(delete|mirror|all)\b/.test(clean) || /\s:\S+/.test(clean)) {
        return deny('Branches löschen oder alles spiegeln per Push ist verboten.');
      }
      if (onMain && pushTargetsCurrentBranch(clean)) {
        return deny('Du bist auf main. Lege zuerst einen Feature-Branch an.');
      }
    }

    if ((GIT_INTERNALS.test(cmd) || GIT_INTERNALS.test(clean)) && WRITES_FILES.test(cmd)) {
      return deny('.git/config und .git/hooks/ dürfen nicht per Befehl geändert werden.');
    }

    if (onMain && gits.some((g) => g.sub === 'commit')) {
      return deny('Commits direkt auf main sind verboten. Lege zuerst einen Feature-Branch an.');
    }

    if (gits.some((g) => g.sub === 'config' && g.args.some((a) => /^--(global|system)$/.test(a)))) {
      return deny('Globale Git-Einstellungen dürfen Agenten nicht ändern.');
    }

    if (/\bgh\s+pr\s+merge\b/.test(cmd)) {
      if (/\s--admin\b/.test(cmd))
        return deny('Merges an den Regeln vorbei (--admin) sind verboten.');
      if (!/\s--auto\b/.test(cmd)) {
        return deny(
          'Agenten mergen nicht direkt. Nutze `gh pr merge --auto --squash`: GitHub merged erst, wenn alle Prüfungen grün sind.',
        );
      }
    }

    if (/\bgh\s+pr\s+review\b/.test(cmd) && /\s(--approve|-a)\b/.test(cmd)) {
      return deny('Agenten geben PRs nicht frei. Die Freigabe kommt aus den Prüfungen in GitHub.');
    }

    if (/\bgh\s+(secret|ruleset|auth|repo\s+(delete|edit|rename|archive))\b/.test(cmd)) {
      return deny(
        'Repo-Einstellungen, Secrets und Anmeldung ändern ist den Agenten nicht erlaubt.',
      );
    }

    if (/\bgh\s+workflow\s+(disable|enable)\b/.test(cmd)) {
      return deny('Workflows an- oder abschalten ist den Agenten nicht erlaubt.');
    }

    if (/\bgh\s+api\b/.test(cmd)) {
      const writes =
        /(\s-X\s*|\s--method[\s=])(PUT|PATCH|DELETE|POST)\b/i.test(cmd) ||
        /\s(-f|-F|--field|--raw-field|--input)\s/.test(cmd);
      const sensitive =
        /(rulesets|\/protection|collaborators|\/hooks|\/keys|actions\/(secrets|permissions|variables)|environments|\/pages|invitations|\/merge\b|vulnerability-alerts|automated-security-fixes|code-scanning\/alerts|secret-scanning|dependabot\/alerts)/.test(
          cmd,
        );
      if (/(\s-X\s*|\s--method[\s=])DELETE\b/i.test(cmd)) {
        return deny('Löschende API-Aufrufe sind den Agenten nicht erlaubt.');
      }
      if (writes && sensitive) {
        return deny(
          'Änderungen an Repo-Schutz, Sicherheits-Einstellungen oder Merges über die API sind verboten.',
        );
      }
      if (/^gh\s+api\s+(?!repos\/)/.test(cmd) && writes) {
        return deny('Schreibende API-Aufrufe sind nur auf repos/… erlaubt.');
      }
    }

    if (
      /\brm\s+-[a-zA-Z]*([rR][a-zA-Z]*f|f[a-zA-Z]*[rR])\b/.test(cmd) &&
      /\s(\/|~|\$HOME|\.\.|\*|\.)(\/?\s|\/?$)/.test(cmd + ' ')
    ) {
      return deny('Rekursives Löschen von Wurzel-, Home- oder Elternverzeichnissen ist verboten.');
    }

    if (touchesSecrets(cmd, inSecretDir)) {
      return deny(
        'Agenten lesen oder schreiben keine Geheimnis-Dateien (.env, Schlüssel, n8n.env, ~/.config/cc-setup).',
      );
    }
    if (outputTargets(cmd).some(isProtectedPath)) {
      return deny(
        'Umleitungen und tee auf geschützte Dateien (.claude/, .github/, CLAUDE.md, SECURITY.md, LICENSE) sind verboten.',
      );
    }
    if (isSecretDirCd(cmd)) inSecretDir = true;

    if (/\bsudo\b/.test(cmd)) {
      return deny('sudo ist verboten.');
    }
  }
  return null;
}

export function evaluate(input, { currentBranch, dmChannelId } = {}) {
  const toolName = input?.tool_name;
  const toolInput = input?.tool_input ?? {};
  const agentType = input?.agent_type ?? '';
  const projectDir = process.env.CLAUDE_PROJECT_DIR ?? input?.cwd ?? '';

  if (String(toolName ?? '').startsWith(DISCORD_PREFIX)) {
    return checkDiscord({ toolName, toolInput, agentType, dmChannelId });
  }

  if (toolName === 'Bash') {
    return checkBash({ command: toolInput.command, agentType, currentBranch, cwd: input?.cwd });
  }
  return checkEdit({
    toolName,
    filePath: toolInput.file_path ?? toolInput.notebook_path,
    agentType,
    projectDir,
  });
}
