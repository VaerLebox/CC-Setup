import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const appDir = path.resolve(import.meta.dirname, '..');
const tauriDir = path.join(appDir, 'src-tauri');
const read = (...parts: string[]) =>
  readFileSync(path.join(...parts), 'utf8').replace(/\r\n/g, '\n');
const readJson = (...parts: string[]) => JSON.parse(read(...parts)) as Record<string, unknown>;
const rustFiles = () =>
  readdirSync(path.join(tauriDir, 'src')).map((f) => ({ name: f, text: read(tauriDir, 'src', f) }));

interface TauriConfig {
  build: { frontendDist: string };
  app: {
    withGlobalTauri: boolean;
    windows: Record<string, unknown>[];
    security: { csp: string; capabilities: string[] };
  };
}
const config = readJson(tauriDir, 'tauri.conf.json') as unknown as TauriConfig;

const CSP =
  "default-src 'self'; connect-src ipc: http://ipc.localhost; script-src 'self'; " +
  "style-src 'self'; img-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'";

describe('tauri.conf.json (ADR 0007, E-1, E-2)', () => {
  it('describes exactly one frameless, always-on-top main window', () => {
    expect(config.app.windows).toHaveLength(1);
    expect(config.app.windows[0]).toEqual({
      label: 'main',
      title: 'Agenten-Lobby',
      width: 480,
      height: 360,
      decorations: false,
      alwaysOnTop: true,
      skipTaskbar: false,
      resizable: true,
      minWidth: 320,
      minHeight: 240,
    });
  });

  it('uses the CSP of ADR 0007 plus the IPC sources (R9)', () => {
    expect(config.app.security.csp).toBe(CSP);
  });

  it('keeps the global Tauri object off and lists the capability explicitly', () => {
    expect(config.app.withGlobalTauri).toBe(false);
    expect(config.app.security.capabilities).toEqual(['main-window']);
  });

  it('uses a relative frontendDist and no CSP/origin overrides', () => {
    expect(config.build.frontendDist).toMatch(/^\.\.?\//);
    expect(config.build.frontendDist).not.toMatch(/^[a-z][a-z0-9+.-]*:/i);
    const text = read(tauriDir, 'tauri.conf.json');
    for (const forbidden of [
      'dangerousDisableAssetCspModification',
      'useHttpsScheme',
      'devUrl',
      'remote',
      'freezePrototype',
    ]) {
      expect(text).not.toContain(forbidden);
    }
  });
});

describe('capabilities (E-1)', () => {
  it('has exactly one capability file', () => {
    expect(readdirSync(path.join(tauriDir, 'capabilities'))).toEqual(['main-window.json']);
  });

  it('allows only dragging, minimizing, closing and the two own commands for window main', () => {
    const capability = readJson(tauriDir, 'capabilities', 'main-window.json');
    expect(capability['identifier']).toBe('main-window');
    expect(capability['windows']).toEqual(['main']);
    expect(capability['permissions']).toEqual([
      'core:window:allow-start-dragging',
      'core:window:allow-minimize',
      'core:window:allow-close',
      'allow-play-alert',
      'allow-fetch-lobby',
    ]);
    expect(capability).not.toHaveProperty('remote');
  });
});

describe('Rust crate (E-1, E-2, E-3)', () => {
  const cargo = read(tauriDir, 'Cargo.toml');

  it('has no tauri-plugin crates and no devtools feature', () => {
    expect(cargo).not.toMatch(/tauri-plugin-/);
    expect(cargo).not.toMatch(/devtools/);
  });

  it('depends only on tauri, serde and windows-sys', () => {
    const section = /\[dependencies\]\n([\s\S]*?)(?:\n\[|$)/.exec(cargo)?.[1] ?? '';
    const names = [...section.matchAll(/^([a-z0-9_-]+)\s*=/gm)].map((m) => m[1]);
    expect(names).toEqual(['tauri', 'serde']);
    expect(cargo).toMatch(/\[target\.'cfg\(windows\)'\.dependencies\]\nwindows-sys\s*=/);
  });

  it('registers exactly play_alert and fetch_lobby in the invoke handler', () => {
    // rustfmt wraps the macro call over several lines, so compare without whitespace.
    const main = read(tauriDir, 'src', 'main.rs').replace(/\s+/g, '').replace(',]', ']');
    expect(main).toContain('tauri::generate_handler![alert::play_alert,lobby_client::fetch_lobby]');
    expect(main.match(/generate_handler!/g)).toHaveLength(1);
  });

  it('defines the app permissions for exactly these commands in build.rs', () => {
    const build = read(tauriDir, 'build.rs');
    expect(build).toContain('.commands(&["play_alert", "fetch_lobby"])');
  });

  it('plays an embedded WAV asynchronously without parameters and throttled', () => {
    const alert = read(tauriDir, 'src', 'alert.rs');
    expect(alert).toMatch(/pub fn play_alert\(\)/);
    expect(alert).toContain('include_bytes!("../assets/alert.wav")');
    expect(alert).toContain('PlaySoundW');
    expect(alert).toMatch(/SND_MEMORY \| SND_ASYNC \| SND_NODEFAULT/);
    expect(alert).toContain('AtomicU64');
    expect(alert).toContain('MIN_GAP_MS: u64 = 5_000');
  });

  it('queries only the fixed URL http://127.0.0.1:4317/api/lobby', () => {
    const client = read(tauriDir, 'src', 'lobby_client.rs');
    expect(client).toContain('pub const LOBBY_ADDR: &str = "127.0.0.1:4317";');
    expect(client).toContain('GET /api/lobby HTTP/1.0');
    expect(client).toMatch(/pub async fn fetch_lobby\(etag: Option<String>\)/);
  });

  it('contains no unwrap()', () => {
    for (const file of rustFiles()) expect(file.text, file.name).not.toContain('.unwrap()');
  });
});

describe('package.json (E-1)', () => {
  it('has no Tauri plugin packages and uses @tauri-apps/api', () => {
    const pkg = readJson(appDir, 'package.json') as Record<string, Record<string, string>>;
    const names = Object.keys({ ...pkg['dependencies'], ...pkg['devDependencies'] });
    expect(names.filter((n) => n.startsWith('@tauri-apps/plugin-'))).toEqual([]);
    expect(names).toContain('@tauri-apps/api');
  });

  it('builds only the UI (no Rust needed for pnpm verify)', () => {
    const pkg = readJson(appDir, 'package.json') as Record<string, Record<string, string>>;
    expect(pkg['scripts']?.['build']).toBe('vite build');
  });
});
