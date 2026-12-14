// Regeln für den PreToolUse-Hook. Reine Funktionen, damit sie getestet werden können.
// Ergebnis: null (erlaubt) oder { decision: 'deny' | 'ask', reason: string }.
import fs from 'node:fs';

/** Dateien, die die Regeln des Systems festlegen. Änderungen nur mit Marcs Zustimmung. */
const PROTECTED_PATHS = [
  /(^|\/)\.claude\//,
  /(^|\/)\.github\//,
  /(^|\/)CLAUDE\.md$/,
  /(^|\/)SECURITY\.md$/,
  /(^|\/)LICENSE$/,
];

const SECRET_FILES = [/(^|\/)\.env(\.(?!example$)[^/]*)?$/, /\.(pem|key|p12|pfx)$/];

const EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);

const MODERATOR_FORBIDDEN_GIT = new Set([
  'add',
  'commit',
  'push',
  'rebase',
  'reset',
  'merge',
  'cherry-pick',
  'am',
]);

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

export function checkEdit({ toolName, filePath, agentType, projectDir }) {
  if (!EDIT_TOOLS.has(toolName)) return null;
  if (agentType === 'moderator') {
    return deny(
      'Der Moderator schreibt keinen Code und keine Dateien. Delegiere die Änderung an den passenden Spezialisten-Agenten.',
    );
  }
  const rel = normalizePath(filePath, projectDir);
  if (SECRET_FILES.some((re) => re.test(rel))) {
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

/** Teilt eine Befehlszeile grob in Einzelbefehle (&&, ||, ;, |, Zeilenumbruch). */
function splitCommands(command) {
  return String(command)
    .split(/&&|\|\||;|\n|\|/)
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

const GIT_CONFIG_ENV = /\bGIT_CONFIG_(COUNT|KEY_\d+|VALUE_\d+|PARAMETERS)\b/;
const HOOKS_PATH = /core\.hookspath/i;

/**
 * Findet `git`-Aufrufe in einem Einzelbefehl, ohne Regex mit offenen Quantoren (lineare Laufzeit).
 * Liefert je Aufruf die globalen Optionen, das Unterkommando und die restlichen Wörter.
 */
function gitInvocations(cmd) {
  const tokens = cmd.replace(/["'`]/g, '').split(/\s+/).filter(Boolean);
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

export function checkBash({ command, agentType, currentBranch }) {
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

  const commands = splitCommands(full).map((cmd) => ({ cmd, gits: gitInvocations(cmd) }));

  // Umgebungsvariablen können in einem früheren Teilbefehl gesetzt sein (`export …; git commit`).
  if (
    GIT_CONFIG_ENV.test(full) &&
    commands.some(({ gits }) => gits.some((g) => g.sub === 'commit' || g.sub === 'push'))
  ) {
    return deny('Git-Einstellungen per GIT_CONFIG_*-Variablen sind bei commit/push verboten.');
  }

  for (const { cmd, gits } of commands) {
    if (agentType === 'moderator' && gits.some((g) => MODERATOR_FORBIDDEN_GIT.has(g.sub))) {
      return deny(
        'Der Moderator committet und pusht nicht selbst. Delegiere die Umsetzung an einen Spezialisten-Agenten.',
      );
    }

    if (gits.some((g) => g.globals.some((o) => HOOKS_PATH.test(o)))) {
      return deny(
        'core.hooksPath darf nicht per Befehlszeile gesetzt werden (Hooks bleiben aktiv).',
      );
    }

    if (
      gits.some(
        (g) =>
          g.sub === 'config' &&
          g.args.some((a) => HOOKS_PATH.test(a)) &&
          !g.args.some((a) => /^(--get\S*|--list|-l|--unset\S*)$/.test(a)),
      )
    ) {
      return deny('core.hooksPath darf nicht per git config gesetzt werden (Hooks bleiben aktiv).');
    }

    if (
      gits.some(
        (g) =>
          g.args.includes('--no-verify') ||
          (g.sub === 'commit' && g.args.includes('-n')) ||
          ((g.sub === 'commit' || g.sub === 'push') && g.args.some((a) => a.startsWith('--no-v'))),
      )
    ) {
      return deny('Prüfungen dürfen nicht mit --no-verify übersprungen werden.');
    }

    if (gits.some((g) => g.sub === 'push')) {
      if (
        /\s(-f|--force|--force-with-lease|--force-if-includes)(\s|=|$)/.test(cmd) ||
        /\s\+\S+/.test(cmd)
      ) {
        return deny('Force-Push ist verboten. Neue Commits pushen statt Historie umzuschreiben.');
      }
      if (/(\s|:)(main|master)(\s|$)/.test(cmd)) {
        return deny(
          'Direkte Pushes auf main sind verboten. Arbeite auf einem Feature-Branch und öffne einen PR.',
        );
      }
      if (/\s--(delete|mirror|all)\b/.test(cmd) || /\s:\S+/.test(cmd)) {
        return deny('Branches löschen oder alles spiegeln per Push ist verboten.');
      }
      if (onMain && pushTargetsCurrentBranch(cmd)) {
        return deny('Du bist auf main. Lege zuerst einen Feature-Branch an.');
      }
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

    if (
      /\b(cat|less|more|head|tail|type|bat|source|grep|strings|cp|mv)\b/.test(cmd) &&
      cmd.split(/\s+/).some((word) => /(^|\/)\.env(?!\.example)(\.[\w-]+)?$/.test(word))
    ) {
      return deny('Agenten lesen keine .env-Dateien mit Geheimnissen.');
    }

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
    return checkBash({ command: toolInput.command, agentType, currentBranch });
  }
  return checkEdit({
    toolName,
    filePath: toolInput.file_path ?? toolInput.notebook_path,
    agentType,
    projectDir,
  });
}
