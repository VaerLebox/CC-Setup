import { lstatSync, realpathSync } from 'node:fs';

// Regeln für den PreToolUse-Hook. Reine Funktionen, damit sie getestet werden können.
// Ergebnis: null (erlaubt) oder { decision: 'deny' | 'ask', reason: string }.

/** Dateien, die die Regeln des Systems festlegen. Änderungen nur mit Marcs Zustimmung. */
const PROTECTED_PATHS = [
  /(^|\/)\.claude\//,
  /(^|\/)\.github\//,
  /(^|\/)CLAUDE\.md$/,
  /(^|\/)SECURITY\.md$/,
  /(^|\/)LICENSE$/,
];

// Alles mit ".env" im Dateinamen (.env, .env.local, x.env, .env.example.bak) ist gesperrt.
// Einzige Ausnahme: exakt ".env.example" (Vorlage ohne echte Werte).
const SECRET_FILES = [/(^|\/)[^/]*\.env(\.[^/]*)?$/, /\.(pem|key|p12|pfx)$/];
const ENV_EXAMPLE = /(^|\/)\.env\.example$/;

const isSecretFile = (rel) => !ENV_EXAMPLE.test(rel) && SECRET_FILES.some((re) => re.test(rel));

const EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);

const MODERATOR_FORBIDDEN_GIT = /\bgit\s+(add|commit|push|rebase|reset|merge|cherry-pick|am)\b/;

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

export function checkEdit({ toolName, filePath, agentType, projectDir, realPath }) {
  if (!EDIT_TOOLS.has(toolName)) return null;
  if (agentType === 'moderator') {
    return deny(
      'Der Moderator schreibt keinen Code und keine Dateien. Delegiere die Änderung an den passenden Spezialisten-Agenten.',
    );
  }
  const rel = normalizePath(filePath, projectDir);
  // realPath: aufgelöster Pfad (Symlinks), damit ein Link namens .env.example nicht auf .env zeigt.
  if (isSecretFile(rel) || (realPath !== undefined && isSecretFile(normalizePath(realPath, '')))) {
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

/** Teilt eine Befehlszeile grob in Einzelbefehle (&&, ||, ;, |, Zeilenumbruch). */
function splitCommands(command) {
  return String(command)
    .split(/&&|\|\||;|\n|\|/)
    .map((c) => c.trim())
    .filter(Boolean);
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

  if (/\b(curl|wget)\b[^|]*\|\s*(sudo\s+)?(ba|z)?sh\b/.test(full)) {
    return deny('Skripte aus dem Internet direkt auszuführen ist verboten.');
  }

  let inSecretDir = false;
  for (const cmd of splitCommands(full)) {
    if (agentType === 'moderator' && MODERATOR_FORBIDDEN_GIT.test(cmd)) {
      return deny(
        'Der Moderator committet und pusht nicht selbst. Delegiere die Umsetzung an einen Spezialisten-Agenten.',
      );
    }

    if (/\bgit\b.*\s--no-verify\b/.test(cmd) || /\bgit\s+commit\b.*\s-n\b/.test(cmd)) {
      return deny('Prüfungen dürfen nicht mit --no-verify übersprungen werden.');
    }

    if (/\bgit\b.*\bpush\b/.test(cmd)) {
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

    if (/\bgit\s+commit\b/.test(cmd) && onMain) {
      return deny('Commits direkt auf main sind verboten. Lege zuerst einen Feature-Branch an.');
    }

    if (/\bgit\s+config\b.*--(global|system)\b/.test(cmd)) {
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

    if (/\bgh\s+pr\s+review\b.*\s(--approve|-a)\b/.test(cmd)) {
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

/** Löst Symlinks auf. null = Datei existiert nicht; '' = Symlink, der nicht aufgelöst werden kann. */
function resolveRealPath(filePath) {
  let isLink;
  try {
    isLink = lstatSync(filePath).isSymbolicLink();
  } catch {
    return null;
  }
  try {
    return realpathSync(filePath);
  } catch {
    return isLink ? '.env' : null;
  }
}

export function evaluate(input, { currentBranch } = {}) {
  const toolName = input?.tool_name;
  const toolInput = input?.tool_input ?? {};
  const agentType = input?.agent_type ?? '';
  const projectDir = process.env.CLAUDE_PROJECT_DIR ?? input?.cwd ?? '';

  if (toolName === 'Bash') {
    return checkBash({ command: toolInput.command, agentType, currentBranch });
  }
  const filePath = toolInput.file_path ?? toolInput.notebook_path;
  const realPath = filePath ? (resolveRealPath(filePath) ?? undefined) : undefined;
  return checkEdit({ toolName, filePath, agentType, projectDir, realPath });
}
