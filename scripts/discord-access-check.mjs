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
const MAX_FILE_BYTES = 64 * 1024;
const TEMPLATE_ID = /^0+$/;

const isPlainObject = (value) =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Wert von KEY=<Ziffern> (auch in Anführungszeichen) aus getrimmten Zeilen.
 * undefined = Schlüssel fehlt, null = kaputte oder doppelte Zeile, sonst die Ziffern.
 */
function findValue(text, key) {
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

function validId(value) {
  return typeof value === 'string' && SNOWFLAKE.test(value) && !TEMPLATE_ID.test(value)
    ? value
    : null;
}

/** Marcs Snowflake aus dem Inhalt von discord.env oder null (fehlt, falsch, Vorlagenwert). */
export function parseUserId(text) {
  return validId(findValue(text, 'DISCORD_USER_ID'));
}

/** Optionale DM-Kanal-ID: undefined = nicht gesetzt, null = ungültig, sonst die ID. */
export function parseDmChannelId(text) {
  const value = findValue(text, 'DISCORD_DM_CHANNEL_ID');
  return value === undefined ? undefined : validId(value);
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

/** Ordner 0700, .env 0600, keine Symlinks, Besitzer = aktueller Nutzer. Nur unter Linux/WSL. */
export function checkPermissions(dir, platform = process.platform) {
  if (platform === 'win32') {
    return ['Windows is not supported: run this inside WSL (pnpm discord runs in WSL)'];
  }
  const errors = [];
  const targets = [
    [dir, 0o700, 'folder', fs.constants.O_DIRECTORY],
    [path.join(dir, '.env'), 0o600, '.env', 0],
  ];
  for (const [target, expected, label, kindFlag] of targets) {
    let fd;
    try {
      fd = openNoFollow(target, kindFlag);
    } catch (error) {
      errors.push(
        error.code === 'ELOOP' || error.code === 'ENOTDIR'
          ? `${label} must be a regular ${kindFlag === 0 ? 'file' : 'folder'}, not a link`
          : `${label} is missing or not readable`,
      );
      continue;
    }
    try {
      const info = fs.fstatSync(fd);
      if (kindFlag === 0 && !info.isFile()) {
        errors.push(`${label} must be a regular file, not a link`);
        continue;
      }
      if (info.uid !== process.getuid())
        errors.push(`${label} is not owned by the current user (owner)`);
      const mode = info.mode & 0o777;
      if (mode !== expected) {
        errors.push(`${label} has mode ${mode.toString(8)}, expected ${expected.toString(8)}`);
      }
    } finally {
      fs.closeSync(fd);
    }
  }
  return errors;
}

/**
 * Öffnet den Pfad ohne Symlinks zu folgen. Alle weiteren Prüfungen laufen auf dem Deskriptor
 * (fstat), damit zwischen Prüfen und Lesen keine Race Condition möglich ist.
 */
function openNoFollow(target, extraFlags = 0) {
  const { O_RDONLY, O_NOFOLLOW, O_NONBLOCK } = fs.constants;
  if (O_NOFOLLOW === undefined)
    throw new Error('this platform cannot open files without following links');
  return fs.openSync(target, O_RDONLY | O_NOFOLLOW | O_NONBLOCK | extraFlags);
}

/** Text einer regulären Datei bis 64 KiB; null wenn sie fehlt; sonst Fehler. */
function readText(file) {
  const name = path.basename(file);
  let fd;
  try {
    fd = openNoFollow(file);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    if (error.code === 'ELOOP') throw new Error(`${name} must be a regular file, not a link`);
    throw error;
  }
  try {
    const info = fs.fstatSync(fd);
    if (!info.isFile()) throw new Error(`${name} must be a regular file, not a link`);
    if (info.size > MAX_FILE_BYTES) throw new Error(`${name} is larger than 64 KiB`);
    return fs.readFileSync(fd, 'utf8');
  } finally {
    fs.closeSync(fd);
  }
}

/** Gesamtprüfung für das Home-Verzeichnis; liefert die Liste der Fehler. */
export function checkDiscordSetup(home = os.homedir()) {
  try {
    return checkSetupFiles(home);
  } catch (error) {
    return [error.message];
  }
}

function checkSetupFiles(home) {
  const envFile = '~/.config/cc-setup/discord.env';
  const envText = readText(path.join(home, '.config', 'cc-setup', 'discord.env'));
  if (envText !== null && /^DISCORD_USER_ID=["']?0+["']?\s*$/m.test(envText)) {
    return [`${envFile} still has the template value 0000...: enter your real user ID`];
  }
  const userId = envText === null ? null : parseUserId(envText);
  if (userId === null) return [`${envFile} needs DISCORD_USER_ID=<snowflake>`];
  if (parseDmChannelId(envText) === null) {
    return [`${envFile}: DISCORD_DM_CHANNEL_ID must be 17 to 20 digits (or removed)`];
  }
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
