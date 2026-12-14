#!/usr/bin/env node
// Prüft die Zugangsdaten des Discord-Kanals (Issue #253, Bedrohungsmodell discord-channel.md AK-1, AK-9).
//   node scripts/discord-access-check.mjs
// Erfolg nur, wenn access.json genau Marcs Konto erlaubt (allowlist, keine Gruppen, nichts wartend,
// keine mentionPatterns), Marcs ID aus ~/.config/cc-setup/discord.env stammt und Ordner/Token-Datei
// nur für den Besitzer lesbar sind. Ausgabe nie mit Token-Inhalt.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SNOWFLAKE = /^\d{17,20}$/;
const USER_ID_LINE = /^DISCORD_USER_ID=(?:"(\d+)"|'(\d+)'|(\d+))$/;

const isPlainObject = (value) =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Marcs Snowflake aus dem Inhalt von discord.env oder null. */
export function parseUserId(text) {
  for (const line of text.split(/\r?\n/)) {
    const match = USER_ID_LINE.exec(line.trim());
    const id = match?.[1] ?? match?.[2] ?? match?.[3];
    if (id !== undefined) return SNOWFLAKE.test(id) ? id : null;
  }
  return null;
}

/** Liste von Fehlern (leer = in Ordnung) für den Inhalt von access.json. */
export function checkAccess(access, expectedId) {
  if (!isPlainObject(access)) return ['access.json is not an object'];
  const errors = [];
  if (access.dmPolicy !== 'allowlist') errors.push('dmPolicy must be "allowlist"');
  const from = access.allowFrom;
  if (!Array.isArray(from) || from.length !== 1 || from[0] !== expectedId) {
    errors.push('allowFrom must contain exactly the ID from discord.env');
  }
  if (!isPlainObject(access.groups) || Object.keys(access.groups).length > 0) {
    errors.push('groups must be an empty object');
  }
  if (!isPlainObject(access.pending) || Object.keys(access.pending).length > 0) {
    errors.push('pending must be an empty object');
  }
  if ('mentionPatterns' in access) errors.push('mentionPatterns must not exist');
  return errors;
}

/** Ordner 0700 und .env 0600 (unter Windows gibt es keine POSIX-Rechte: übersprungen). */
export function checkPermissions(dir) {
  const errors = [];
  if (process.platform === 'win32') return errors;
  const targets = [
    [dir, 0o700, 'folder'],
    [path.join(dir, '.env'), 0o600, '.env'],
  ];
  for (const [target, expected, label] of targets) {
    try {
      const mode = fs.statSync(target).mode & 0o777;
      if (mode !== expected) {
        errors.push(`${label} has mode ${mode.toString(8)}, expected ${expected.toString(8)}`);
      }
    } catch {
      errors.push(`${label} is missing or not readable`);
    }
  }
  return errors;
}

function readText(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
}

/** Gesamtprüfung für das Home-Verzeichnis; liefert die Liste der Fehler. */
export function checkDiscordSetup(home = os.homedir()) {
  const envText = readText(path.join(home, '.config', 'cc-setup', 'discord.env'));
  const userId = envText === null ? null : parseUserId(envText);
  if (userId === null) return ['~/.config/cc-setup/discord.env needs DISCORD_USER_ID=<snowflake>'];
  const dir = path.join(home, '.claude', 'channels', 'discord');
  const errors = checkPermissions(dir);
  const accessText = readText(path.join(dir, 'access.json'));
  if (accessText === null) return [...errors, 'access.json is missing'];
  try {
    return [...errors, ...checkAccess(JSON.parse(accessText), userId)];
  } catch {
    return [...errors, 'access.json is not valid JSON'];
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const errors = checkDiscordSetup();
  if (errors.length > 0) {
    process.stderr.write(`Discord access check FAILED:\n- ${errors.join('\n- ')}\n`);
    process.exit(1);
  }
  process.stdout.write('Discord access check OK\n');
}
