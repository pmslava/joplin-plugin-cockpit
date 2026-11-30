import { chromium, Browser, Page } from 'playwright';
import { spawn, ChildProcess } from 'child_process';
import * as path from 'path';
import * as fs from 'fs';
import * as http from 'http';
import * as net from 'net';
import { registerInstance } from './guard';

/**
 * Helpers for launching a real Joplin desktop (Electron) instance with this plugin loaded as a
 * development plugin, against a throwaway profile.
 *
 * Why CDP instead of Playwright's `_electron.launch`:
 *   Joplin parses ALL process flags with a strict allow-list and throws "Unknown flag" on anything
 *   it doesn't recognise. Playwright's `_electron.launch` injects `--inspect=0`, which Joplin rejects,
 *   aborting startup. So instead we spawn Joplin ourselves passing only flags Chromium consumes
 *   (`--no-sandbox`, `--disable-gpu`) plus `--remote-debugging-port`, then attach Playwright via
 *   `chromium.connectOverCDP`. This drives Joplin's own bundled Electron — no browser download.
 *
 * The Joplin AppImage is downloaded + extracted by `scripts/setup-e2e.sh` into
 * `.e2e-cache/squashfs-root/`.
 */

const REPO_ROOT = path.resolve(__dirname, '..');
const CACHE_DIR = path.join(REPO_ROOT, '.e2e-cache');
// COCKPIT_E2E_JOPLIN_DIR runs the suite against another extracted Joplin (a directory holding its `joplin` binary, as `--appimage-extract`
// leaves it), e.g. the owner's 3.7 beta for e2e/inline-tags-editor.spec.ts; unset, the cached AppImage of scripts/setup-e2e.sh as always.
const EXTRACT_DIR = process.env.COCKPIT_E2E_JOPLIN_DIR || path.join(CACHE_DIR, 'squashfs-root');
const JOPLIN_BINARY = path.join(EXTRACT_DIR, 'joplin');
const PLUGIN_DIST = path.join(REPO_ROOT, 'dist');

/**
 * The Jot plugin's released .jpl, which `scripts/setup-e2e.sh` downloads beside the AppImage. Cockpit 2.8 calls Jot's
 * `jot.open` from the panel, so the spec that drives those calls needs the real plugin installed next to this one -
 * as a user has it, from a .jpl, not as a second development plugin. Pass it in `launchJoplin({ extraPlugins })`.
 */
// The version is part of the file name (scripts/setup-e2e.sh writes the same name), so a bumped JOT_E2E_VERSION runs its own
// archive rather than whichever one the cache already held.
export const JOT_E2E_VERSION = process.env.JOT_E2E_VERSION ?? '0.6.0';
export const JOT_JPL = path.join(CACHE_DIR, `io.github.pmslava.jot-${JOT_E2E_VERSION}.jpl`);

// The plugin id this fork ships under (see src/manifest.json). Joplin embeds it in the panel/
// background webview URLs (?pluginId=...) and in the panel iframe's element id, so the harness must
// use the current id rather than the upstream Agenda one it was forked from.
export const PLUGIN_ID = 'io.github.pmslava.cockpit';

export interface JoplinInstance {
  browser: Browser;
  child: ChildProcess;
  /** The main Joplin window (renderer page). */
  win: Page;
  profileDir: string;
  port: number;
}

/** Throws a helpful error if the harness prerequisites are missing. */
export function assertE2EReady(extraPlugins: string[] = []): void {
  for (const jpl of extraPlugins) {
    if (!fs.existsSync(jpl)) {
      throw new Error(`Plugin archive not found at ${jpl}.\nRun "npm run setup:e2e" first to download it.`);
    }
  }
  if (!fs.existsSync(JOPLIN_BINARY)) {
    throw new Error(
      `Joplin binary not found at ${JOPLIN_BINARY}.\n` +
        `Run "npm run setup:e2e" first to download and extract the Joplin AppImage.`
    );
  }
  if (!fs.existsSync(path.join(PLUGIN_DIST, 'manifest.json'))) {
    throw new Error(`Built plugin not found at ${PLUGIN_DIST}.\nRun "npm run dist" first.`);
  }
}

/**
 * Create a fresh, isolated Joplin profile. Loads this plugin from ./dist unless loadPlugin=false.
 *
 * `extraSettings` are merged into the profile's settings.json, so a spec can preset any File-storage
 * setting Joplin reads at startup - e.g. the data-API server (`clipperServer.autoStart` + `api.token`),
 * which is how a spec makes a change through JOPLIN's own API rather than through the plugin.
 *
 * `extraPlugins` are absolute paths of released .jpl archives, copied into the profile's `plugins` folder. That is
 * where a user's installed plugins live: Joplin loads every .jpl it finds there at startup and extracts it to the
 * profile's `cache` folder, so another plugin this one talks to (Jot) runs exactly as it would for a user.
 */
export function createProfile(
  loadPlugin = true,
  extraSettings: Record<string, unknown> = {},
  extraPlugins: string[] = []
): string {
  const profilesRoot = path.join(REPO_ROOT, 'e2e', '.profiles');
  fs.mkdirSync(profilesRoot, { recursive: true });
  const profileDir = fs.mkdtempSync(path.join(profilesRoot, 'profile-'));

  // File-storage settings live in <profile>/settings.json. `plugins.devPluginPaths` is a
  // File-storage setting, so presetting it makes Joplin load our built plugin (./dist) on startup.
  const settings: Record<string, unknown> = {
    'welcome.enabled': false,
    'autoUpdateEnabled': false,
    'locale': 'en_GB',
    'sync.target': 0,
  };
  if (loadPlugin) settings['plugins.devPluginPaths'] = PLUGIN_DIST;
  Object.assign(settings, extraSettings);
  fs.writeFileSync(
    path.join(profileDir, 'settings.json'),
    JSON.stringify(settings, null, 2),
    'utf8'
  );
  if (extraPlugins.length) {
    const pluginsDir = path.join(profileDir, 'plugins');
    fs.mkdirSync(pluginsDir, { recursive: true });
    for (const jpl of extraPlugins) fs.copyFileSync(jpl, path.join(pluginsDir, path.basename(jpl)));
  }
  return profileDir;
}

function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      srv.close(() => resolve(port));
    });
    srv.on('error', reject);
  });
}

function waitForCDP(port: number, timeoutMs: number): Promise<void> {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const tick = () => {
      http
        .get(`http://127.0.0.1:${port}/json/version`, (res) => {
          res.resume();
          resolve();
        })
        .on('error', () => {
          if (Date.now() - start > timeoutMs) reject(new Error('Joplin CDP endpoint never came up'));
          else setTimeout(tick, 500);
        });
    };
    tick();
  });
}

/** Wait for a killed Joplin process to actually exit, so its profile lock is released. */
function waitForExit(child: ChildProcess, timeoutMs: number): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(done, timeoutMs);
    child.once('exit', done);
  });
}

/**
 * Launch Joplin and return the app + main window once the UI is ready.
 *
 * Pass an existing `profileDir` to restart Joplin against a profile a previous run left behind,
 * which is how the "settings survive a restart" test works.
 *
 * Starting is retried: when Joplin is relaunched against a profile it has only just released, it
 * sometimes starts, answers the debugging endpoint and then quits again over the profile lock.
 */
export async function launchJoplin(
  opts: {
    loadPlugin?: boolean;
    profileDir?: string;
    settings?: Record<string, unknown>;
    /**
     * Start Joplin with `--env dev`, which is the only way to reach the app's own CommandService from a
     * spec: Joplin's renderer publishes `window.joplin = { commandService, pluginService, ... }` in its
     * "add debug variables" startup step, and that step is gated on `Setting.value('env') === 'dev'`.
     * Without it the renderer is a webpack bundle with no handle on its own services - `window.require`
     * resolves real node modules (electron, @electron/remote) but would hand back a SECOND, unconnected
     * copy of any @joplin module, whose singletons know nothing of the running app.
     *
     * Only the spec that has to execute a plugin command WITH ARGUMENTS needs this (the command palette
     * can trigger a command, but never pass it anything). `--env dev` is a flag Joplin's own parser
     * accepts, and the profile is still the throwaway one this harness creates.
     */
    envDev?: boolean;
    /**
     * Released .jpl archives to install beside this plugin (see createProfile), e.g. [JOT_JPL]. Only a profile this
     * call creates gets them; a profile passed as `profileDir` keeps whatever its first launch installed, as a
     * user's would across a restart.
     */
    extraPlugins?: string[];
  } = {}
): Promise<JoplinInstance> {
  const { loadPlugin = true, extraPlugins = [] } = opts;
  assertE2EReady(extraPlugins);
  const profileDir = opts.profileDir ?? createProfile(loadPlugin, opts.settings, extraPlugins);

  let lastError: unknown;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      return await startInstance(profileDir, !!opts.envDev);
    } catch (error) {
      lastError = error;
      // eslint-disable-next-line no-console
      console.warn(`Joplin failed to start (attempt ${attempt}/3):`, (error as Error).message);
      await new Promise((r) => setTimeout(r, 5000));
    }
  }
  throw lastError;
}

/** Spawn Joplin once and attach to it, cleaning up the process if anything goes wrong. */
async function startInstance(profileDir: string, envDev = false): Promise<JoplinInstance> {
  const port = await getFreePort();

  const child = spawn(
    JOPLIN_BINARY,
    [
      '--profile',
      profileDir,
      // Only flags Chromium consumes (so they never reach Joplin's strict flag parser) + CDP port.
      '--no-sandbox',
      '--disable-gpu',
      `--remote-debugging-port=${port}`,
      // Joplin's own flag, and the one thing that makes its services reachable from a spec (see envDev).
      ...(envDev ? ['--env', 'dev'] : []),
    ],
    {
      env: {
        ...process.env,
        LD_LIBRARY_PATH: `${EXTRACT_DIR}:${path.join(EXTRACT_DIR, 'usr', 'lib')}:${
          process.env.LD_LIBRARY_PATH ?? ''
        }`,
        // Keep the throwaway Joplin out of the developer's OS keyring. On its first launch a fresh profile
        // probes the keychain by writing a test password through Electron's safeStorage, and Chromium routes
        // that to gnome-keyring (or kwallet) over the D-Bus session bus whenever the desktop-environment
        // variables name such a desktop. A locked keyring then raises a password prompt on the developer's
        // real screen, and every launch of the run hangs behind it (2026-09-30: seven specs, zero tests
        // run). Joplin's flag parser rejects `--password-store=basic`, so the isolation is environmental:
        // with no desktop named and no reachable session bus, Chromium falls back to its plain-text store,
        // which is all a throwaway profile deserves. Notifications and other session-bus features are lost
        // to that Joplin too; no spec relies on them.
        XDG_CURRENT_DESKTOP: '',
        DESKTOP_SESSION: '',
        GNOME_DESKTOP_SESSION_ID: '',
        KDE_FULL_SESSION: '',
        DBUS_SESSION_BUS_ADDRESS: 'unix:path=/nonexistent/e2e-has-no-session-bus',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
      // Own process group, so a crash/interrupt handler can SIGKILL the whole Electron tree with a
      // negative pid instead of leaking orphaned renderers. See e2e/guard.ts.
      detached: true,
    }
  );

  // Track it so the guard's signal/exit handlers can reap this instance if the run dies before the
  // per-spec afterAll -> closeJoplin() gets to run. closeJoplin() stays the happy-path authority.
  registerInstance(child, profileDir);

  try {
    await waitForCDP(port, 90_000);
    const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);

    const win = await findMainWindow(browser, 60_000);
    await waitForJoplinReady(win);

    return { browser, child, win, profileDir, port };
  } catch (error) {
    try {
      child.kill('SIGKILL');
    } catch {
      /* ignore */
    }
    await waitForExit(child, 10_000);
    throw error;
  }
}

/** Locate the main Joplin renderer page (index.html) across CDP contexts. */
async function findMainWindow(browser: Browser, timeoutMs: number): Promise<Page> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    for (const ctx of browser.contexts()) {
      for (const p of ctx.pages()) {
        if (p.url().includes('index.html')) return p;
      }
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error('Could not find the Joplin main window via CDP');
}

/** Wait until the Joplin main UI has rendered (React app mounted, not a blank window). */
export async function waitForJoplinReady(win: Page): Promise<void> {
  await win.waitForFunction(
    () => {
      const root = document.getElementById('react-root');
      return !!root && root.children.length > 0;
    },
    undefined,
    { timeout: 90_000 }
  );
  // Sidebar is a reliable "fully rendered" signal.
  await win.waitForSelector('text=NOTEBOOKS', { timeout: 30_000 });
}

/**
 * Close Joplin and remove its throwaway profile. Pass `keepProfile` when the profile is going to be
 * reused by a later `launchJoplin({ profileDir })` call.
 */
export async function closeJoplin(
  instance: JoplinInstance,
  opts: { keepProfile?: boolean } = {}
): Promise<void> {
  try {
    await instance.browser.close();
  } catch {
    /* ignore */
  }
  try {
    instance.child.kill('SIGKILL');
  } catch {
    /* ignore */
  }
  // Joplin only releases its profile lock once the process is really gone, so wait for it rather
  // than guessing at a delay: the profile may be about to be reused by another launch.
  await waitForExit(instance.child, 15_000);
  await new Promise((r) => setTimeout(r, 2000));
  if (opts.keepProfile) return;
  try {
    fs.rmSync(instance.profileDir, { recursive: true, force: true });
  } catch {
    /* ignore */
  }
}

export const E2E_PATHS = { REPO_ROOT, CACHE_DIR, EXTRACT_DIR, JOPLIN_BINARY, PLUGIN_DIST };
