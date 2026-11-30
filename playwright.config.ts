import { defineConfig } from '@playwright/test';
import { LOCK_WAIT_MS } from './e2e/guard';

/**
 * Playwright config for the real-app Joplin end-to-end tests.
 *
 * These tests launch the actual Joplin desktop (Electron) build with this plugin loaded as a
 * development plugin, and drive the genuine GUI. They are intentionally serial (a single Joplin
 * instance, one profile at a time) and have generous timeouts because launching Joplin and waiting
 * for the plugin/runtime to initialise is slow.
 *
 * Run with:  npm run test:e2e   (which wraps `playwright test` in xvfb-run for a virtual display)
 */
export default defineConfig({
  testDir: './e2e',
  // Resource-safety guard (see e2e/guard.ts): a machine-wide lock so only one Joplin E2E run exists
  // at a time across all sibling repos — queueing behind a run that is already going — a pre-run
  // sweep that reaps orphans a previous crashed run left behind, and a soft RAM gate.
  // globalTeardown releases the lock.
  globalSetup: './e2e/global-setup.ts',
  globalTeardown: './e2e/global-teardown.ts',
  // Launching Joplin + waiting for the plugin to register can take a while on a cold profile, and
  // some tests wait out more than one of the panel's fallback refresh intervals.
  timeout: 240_000,
  // A stuck suite must stop itself before the CI job's timeout-minutes hard-cancels it: a global
  // timeout ends the run gracefully and still writes the HTML report and traces (a hard cancel does
  // not), so failures stay diagnosable. Kept comfortably under the workflow's 50-minute job cap.
  //
  // globalTimeout covers globalSetup too, so time spent queueing for the machine-wide lock would
  // otherwise come out of the suite's budget. Locally the lock-wait budget is therefore ADDED on top
  // (the suite still gets its full 30 minutes once its turn comes); on CI each repo has its own VM,
  // the lock is never contended, and the cap stays exactly where the job's own limit needs it.
  //
  // Raised 34 -> 44 for 2.12.0's three inline-tag files (the list, the search terms, the editor and viewer; 44 cases, the
  // editor file launching Joplin twice). On CI the e2e job went from 25.8 minutes at 2.11.1 to 29.7 and 31.9 on the two
  // green runs of the release day, and the third, on a slower runner with one test failing through its retry, reached
  // the 34-minute cap with nine tests not run. The workflow's job cap moves 40 -> 50 with it, keeping the order: the
  // suite's own cap ends a stuck run first.
  //
  // Left at 34 for 2.8's twenty-third file (Jot called from the panel): one more Joplin launch, with a second plugin
  // installed beside Cockpit, one visit to the Options screen and four short cases.
  //
  // Left at 34 for 2.7.1's twenty-second file (the saved note store), though it launches Joplin THREE times on one small
  // profile - the relaunches are the case. Each relaunch of a kept profile currently costs a launcher retry of about 95 s
  // (seen in profiles, store-persist and the perf spec's cold launches alike, so the launcher, not the restore), which
  // makes this file worth several ordinary ones. The full-suite gate will show whether the 34 minutes still leave margin.
  //
  // Left at 34 for 2.7's twenty-first file (the note store's freshness): one more Joplin launch, one visit to
  // the Options screen and four short cases, each measured in seconds once the store is ready.
  //
  // Left at 34 for the twentieth file (the notebook picker dialog): one more Joplin launch and three short
  // cases against a cap a healthy run does not come near - the same call the eighteenth file got.
  //
  // Raised 30 -> 34 for 2.5.0's nineteenth file (the note title bar). That file is the only one in the suite that
  // launches Joplin TWICE - both its settings take effect only after a restart, so the restart is the case - which
  // makes it worth roughly two ordinary files rather than one. Still comfortably under the workflow's 40-minute cap.
  //
  // Left at 30 for 2.4.0's eighteenth file (the Whereabouts commands): one more Joplin launch and three short
  // cases, a couple of minutes against a cap a healthy run does not come near.
  //
  // Raised 18 → 25 when the mobile touch-drag spec became the seventeenth file, and 25 → 30 for 2.3.0, where
  // that spec grew to twenty cases whose beforeAll seeds ~100 to-dos through the data API: main alone ran 82
  // tests in ~12 minutes, and each file launches its own Joplin while the gesture cases each wait out a settle
  // and a panel refresh. A healthy full run is still well under the cap; what the cap is for is a stuck one
  // ending itself gracefully, with its report and traces written.
  globalTimeout: 44 * 60_000 + (process.env.CI ? 0 : LOCK_WAIT_MS),
  expect: { timeout: 20_000 },
  // A single Joplin instance at a time.
  fullyParallel: false,
  workers: 1,
  // How quickly a change reaches the panel depends on when Joplin next brings its search index up
  // to date, which it does on a timer of its own and which slows down when the machine is busy. The
  // specs pass consistently on their own, but back to back a run occasionally overshoots even a
  // generous timeout, so a failed test gets one retry rather than failing the whole run.
  retries: 1,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
});
