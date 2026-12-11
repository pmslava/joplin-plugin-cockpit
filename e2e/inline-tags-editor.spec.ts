import { test, expect, Page, Frame } from '@playwright/test';
import * as http from 'http';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { launchJoplin, closeJoplin, createProfile as createJoplinProfile, JoplinInstance } from './launch';
import { callPluginCommand, createNotebook, setCockpitCheckboxes, setCockpitTextSetting } from './helpers';

/**
 * Inline tags in notes (2.12, brief sections 9 and 10), driven in the real app, because both content scripts run inside Joplin's renderer where
 * the Node harness cannot reach: the chips in the Markdown editor and in the viewer, none inside code, `#123` left plain, a colour change reaching
 * the open editor without a restart, the Rich Text round trip that must leave no trace of the chips in the note, and the host half of the panel's
 * two line actions - opening a note at a line (also after the line moved) and setting a line's box, in the open editor (where Ctrl+Z undoes it) and
 * through the data API for a closed note.
 *
 * The setting is Cockpit's own and lives in Joplin's database, so it is turned on through the Options screen and Joplin is RELAUNCHED on the same
 * profile, as the setting's description says (a content script is registered only at startup) - the restart is the feature. The line actions are
 * reached without the panel through the two commands Cockpit registers only when Joplin runs with `--env dev`, which is also what publishes the
 * command service this spec calls them through. The data API is this throwaway profile's clipper server, on a port no other spec uses.
 *
 * On another Joplin version: COCKPIT_E2E_JOPLIN_DIR=<a directory holding an extracted Joplin, as `Joplin.AppImage --appimage-extract` leaves it
 * in squashfs-root> runs this spec against it instead of the cached 3.6.14 (e2e/launch.ts). The owner runs 3.7.21; extract a COPY of his
 * AppImage into a scratch directory, never run his own install or touch his profile.
 */
test.describe('Inline tags in notes (highlighting, open at the line, tick in the note)', () => {
  let joplin: JoplinInstance;
  let profileDir = '';
  const stamp = Date.now();
  const book = `Inline E2E ${stamp}`;
  // Off Joplin's 41184 default and off every other spec's port (41197-41199, 41207, 41213-41218, 41221, 41231, 41232).
  const API_TOKEN = `cockpit-e2e-itags-${stamp}`;
  const API_PORT = 41243;
  const ids: Record<string, string> = {};

  const HIGHLIGHT_BODY = [
    '- [ ] +AB //2026-11-30 @Atendee #Project Task description',
    '',
    'Plain #123 and `#incode` and @after',
    '',
    '```',
    '#infence @infence',
    '```',
  ].join('\n');
  const FILLER = (from: number, count: number) => Array.from({ length: count }, (_, i) => `Filler line ${from + i}`);
  const TARGET = 'Target line @Opener';
  const JUMP_BODY = [...FILLER(0, 60), TARGET, ...FILLER(60, 30)].join('\n');
  const OPEN_TASK = 'Open task @Ticker';
  const TICK_OPEN_BODY = [`- [ ] ${OPEN_TASK}`, 'Some text below'].join('\n');
  const CLOSED_TASK = 'Closed task @Ticker';
  const TICK_CLOSED_BODY = ['First line', `- [ ] ${CLOSED_TASK}`, 'Last line'].join('\n');
  const RICH_BODY = ['Rich #Round trip @Check', '', 'Second paragraph +Plus'].join('\n');
  // The review's probe: the real task deleted, its copy left inside a fence. A tick must never land in the snippet.
  const FENCED_BODY = ['# Note', '```', '- [ ] @a call', '```', 'x', 'y'].join('\n');
  const QUICK_BODY = ['- [ ] one @Quick', 'between', '- [ ] two @Quick'].join('\n');
  // The second review's case: the list drew "call Bob" at line 0; a line was typed above it before the tick, so 0 is now "new thing".
  const BOB_BODY = ['- [ ] @a call Bob', 'end'].join('\n');
  const BOB_MOVED = ['- [ ] @a new thing', BOB_BODY].join('\n');

  /** One request to Joplin's data API, with this profile's token; answers the parsed JSON, and throws on a refusal. */
  function apiJson(method: string, urlPath: string, body?: unknown): Promise<any> {
    return new Promise((resolve, reject) => {
      const payload = body === undefined ? undefined : JSON.stringify(body);
      const request = http.request(
        {
          host: '127.0.0.1',
          port: API_PORT,
          method,
          path: urlPath + (urlPath.includes('?') ? '&' : '?') + `token=${API_TOKEN}`,
          headers: payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {},
        },
        (response) => {
          let text = '';
          response.on('data', (chunk) => (text += chunk));
          response.on('end', () => {
            const status = response.statusCode || 0;
            if (status < 200 || status > 299) reject(new Error(`${method} ${urlPath} refused: ${status} ${text.slice(0, 300)}`));
            else if (!text) resolve(null);
            else {
              // /ping answers plain text ("JoplinClipperServer"); every other route answers JSON.
              try {
                resolve(JSON.parse(text));
              } catch {
                resolve(text);
              }
            }
          });
        }
      );
      request.on('error', reject);
      if (payload) request.write(payload);
      request.end();
    });
  }

  async function apiReady(win: Page): Promise<void> {
    for (let attempt = 0; attempt < 60; attempt++) {
      try {
        await apiJson('GET', '/ping');
        return;
      } catch {
        await win.waitForTimeout(1000);
      }
    }
    throw new Error(`Joplin's data API never answered on 127.0.0.1:${API_PORT}`);
  }

  const noteBody = async (id: string): Promise<string> => (await apiJson('GET', `/notes/${id}?fields=body`)).body;

  /** The main window's CodeMirror 6 editor as Joplin holds it: its text and where its cursor is. Read through the view CodeMirror hangs on its DOM. */
  async function editorState(win: Page) {
    return win.evaluate(() => {
      const content = document.querySelector('.cm-editor .cm-content') as any;
      // CodeMirror's view as it hangs on its content element: cmView with rootView up to Joplin 3.6, cmTile with root from 3.7.
      const tile = content && (content.cmView || content.cmTile);
      const view = tile ? (tile.rootView ? tile.rootView.view : tile.root ? tile.root.view : null) : null;
      if (!view) return null;
      const selection = view.state.selection.main;
      const line = view.state.doc.lineAt(selection.head);
      const scroller = view.scrollDOM.getBoundingClientRect();
      const coords = view.coordsAtPos(selection.head);
      return {
        text: view.state.doc.toString() as string,
        lineNumber: line.number as number,
        lineText: line.text as string,
        collapsed: selection.anchor === selection.head,
        cursorVisible: !!coords && coords.top >= scroller.top && coords.bottom <= scroller.bottom,
      };
    });
  }

  /** Puts the keyboard focus into the main window's Markdown editor, without clicking (a click could land on a checkbox widget). */
  async function focusEditor(win: Page): Promise<void> {
    await win.evaluate(() => {
      const content = document.querySelector('.cm-editor .cm-content') as any;
      const tile = content.cmView || content.cmTile;
      (tile.rootView ? tile.rootView.view : tile.root.view).focus();
    });
  }

  /** Opens a note the way the panel does (Joplin's openNote) and waits until the Markdown editor holds its text. */
  async function openNote(win: Page, id: string, body: string): Promise<void> {
    await callPluginCommand(win, 'openNote', id);
    await expect.poll(async () => (await editorState(win))?.text, { timeout: 30_000 }).toBe(body);
  }

  /** [class, text] of every chip in a document: the main window's editor, or the viewer frame. */
  async function chips(scope: Page | Frame, selector: string): Promise<string[][]> {
    return scope.$$eval(selector, (elements) => elements.map((element) => [element.className, element.textContent || '']));
  }

  function viewerFrame(win: Page): Frame | null {
    return win.frames().find((frame) => frame.url().includes('note-viewer/index.html')) || null;
  }

  test.beforeAll(async () => {
    test.setTimeout(480_000);
    profileDir = createJoplinProfile(true, {
      'clipperServer.autoStart': true,
      'api.token': API_TOKEN,
      'api.port': API_PORT,
      // The Markdown editor beside the viewer (both are Joplin's defaults, set here so the spec does not depend on them), and no first-use banner.
      'editor.codeView': true,
      noteVisiblePanes: ['editor', 'viewer'],
      richTextBannerDismissed: true,
    });
    joplin = await launchJoplin({ profileDir, envDev: true });
    await createNotebook(joplin.win, book);
    await setCockpitCheckboxes(joplin.win, { 'Inline tags': true });
    // A content script is taken only at startup: the setting's own description says so, and this restart is what it means.
    await closeJoplin(joplin, { keepProfile: true });
    joplin = await launchJoplin({ profileDir, envDev: true });
    await apiReady(joplin.win);
    // The plugin registers its commands while it starts, which can be after the window and the data API are up.
    await expect
      .poll(
        async () =>
          joplin.win.evaluate(() => {
            const service = (window as any).joplin && (window as any).joplin.commandService;
            return !!(service && service.commandByName('cockpit.debugSetInlineLineChecked', { mustExist: false }));
          }),
        { timeout: 120_000 }
      )
      .toBe(true);
    const folders = await apiJson('GET', '/folders?limit=100');
    const folder = (folders.items || []).find((each: any) => each.title === book);
    if (!folder) throw new Error(`no notebook titled ${book}`);
    for (const [key, body] of Object.entries({
      highlight: HIGHLIGHT_BODY,
      jump: JUMP_BODY,
      tickOpen: TICK_OPEN_BODY,
      tickClosed: TICK_CLOSED_BODY,
      rich: RICH_BODY,
      fenced: FENCED_BODY,
      quick: QUICK_BODY,
      bobClosed: BOB_BODY,
      bobOpen: BOB_BODY,
    })) {
      const made = await apiJson('POST', '/notes', { title: `Inline ${key} ${stamp}`, body, parent_id: folder.id });
      ids[key] = made.id;
    }
  });

  test.afterAll(async () => {
    if (joplin) await closeJoplin(joplin);
  });

  test('chips in the editor and in the viewer, by the shared rules: none in a fence or inline code, #123 plain', async () => {
    const { win } = joplin;
    await openNote(win, ids.highlight, HIGHLIGHT_BODY);
    const expected = [
      ['cockpit-itag cockpit-itag--plus', '+AB'],
      ['cockpit-itag cockpit-itag--slash', '//2026-11-30'],
      ['cockpit-itag cockpit-itag--at', '@Atendee'],
      ['cockpit-itag cockpit-itag--hash', '#Project'],
      ['cockpit-itag cockpit-itag--at', '@after'],
    ];
    await expect.poll(async () => chips(win, '.cm-editor .cockpit-itag'), { timeout: 30_000 }).toEqual(expected);
    // The colours are the owner's defaults, from the one stylesheet the script wrote into the editor's document.
    expect(await win.$eval('.cm-editor .cockpit-itag--at', (element) => getComputedStyle(element).backgroundColor)).toBe('rgb(43, 36, 84)');
    expect(await win.locator('style#cockpit-inline-tags').count()).toBe(1);

    await expect.poll(async () => {
      const frame = viewerFrame(win);
      return frame ? chips(frame, '.cockpit-itag') : [];
    }, { timeout: 30_000 }).toEqual(expected);
    const frame = viewerFrame(win) as Frame;
    // The task line is still Joplin's checkbox, its label holding the line with its chips (so a click on the text still ticks it).
    expect(await frame.locator('.checkbox-wrapper input[type="checkbox"]').count()).toBe(1);
    expect(await frame.locator('.checkbox-wrapper label .cockpit-itag--plus').count()).toBe(1);
    expect(await frame.$eval('.cockpit-itag--hash', (element) => getComputedStyle(element).backgroundColor)).toBe('rgb(63, 85, 102)');
  });

  test('a colour change reaches the open editor without a restart', async () => {
    const { win } = joplin;
    await setCockpitTextSetting(win, 'Inline tags: @ colours', '#aa0000 #ffffff');
    await openNote(win, ids.highlight, HIGHLIGHT_BODY);
    await expect
      .poll(async () => win.$eval('.cm-editor .cockpit-itag--at', (element) => getComputedStyle(element).backgroundColor).catch(() => ''), { timeout: 30_000 })
      .toBe('rgb(170, 0, 0)');
    expect(await win.$eval('.cm-editor .cockpit-itag--at', (element) => getComputedStyle(element).color)).toBe('rgb(255, 255, 255)');
  });

  test('openInlineLine puts the editor\'s cursor on the line, also after the line moved down by two lines', async () => {
    const { win } = joplin;
    // Start from another note, as a click in the panel does.
    await openNote(win, ids.highlight, HIGHLIGHT_BODY);
    const first = await callPluginCommand(win, 'cockpit.debugOpenInlineLine', ids.jump, 60, TARGET);
    expect(first).toEqual({ ok: true, via: 'editor' });
    let state = await editorState(win);
    expect(state?.lineText).toBe(TARGET);
    expect(state?.lineNumber).toBe(61);
    expect(state?.collapsed).toBe(true);
    await expect.poll(async () => (await editorState(win))?.cursorVisible, { timeout: 10_000 }).toBe(true);

    // Two lines written above it from elsewhere (the data API); the open editor reloads the note, and the stored line number is now two short.
    const moved = ['Inserted one', 'Inserted two', JUMP_BODY].join('\n');
    await apiJson('PUT', `/notes/${ids.jump}`, { body: moved });
    await expect.poll(async () => (await editorState(win))?.text, { timeout: 30_000 }).toBe(moved);
    await openNote(win, ids.highlight, HIGHLIGHT_BODY);
    const second = await callPluginCommand(win, 'cockpit.debugOpenInlineLine', ids.jump, 60, TARGET);
    expect(second).toEqual({ ok: true, via: 'editor' });
    state = await editorState(win);
    expect(state?.lineText).toBe(TARGET);
    expect(state?.lineNumber).toBe(63);
    await expect.poll(async () => (await editorState(win))?.cursorVisible, { timeout: 10_000 }).toBe(true);
  });

  test('setInlineLineChecked on the note open in the Markdown editor changes the editor text, and Ctrl+Z restores it', async () => {
    const { win } = joplin;
    await openNote(win, ids.tickOpen, TICK_OPEN_BODY);
    const result = await callPluginCommand(win, 'cockpit.debugSetInlineLineChecked', ids.tickOpen, 0, true, OPEN_TASK);
    expect(result).toEqual({ ok: true, via: 'editor' });
    const ticked = TICK_OPEN_BODY.replace('- [ ] ', '- [x] ');
    expect((await editorState(win))?.text).toBe(ticked);
    // Joplin saves the edit as any other.
    await expect.poll(async () => noteBody(ids.tickOpen), { timeout: 30_000 }).toBe(ticked);

    await focusEditor(win);
    await win.keyboard.press('Control+z');
    await expect.poll(async () => (await editorState(win))?.text, { timeout: 10_000 }).toBe(TICK_OPEN_BODY);
    await expect.poll(async () => noteBody(ids.tickOpen), { timeout: 30_000 }).toBe(TICK_OPEN_BODY);
  });

  test('setInlineLineChecked on a closed note changes the body through the data API, one character', async () => {
    const { win } = joplin;
    await openNote(win, ids.highlight, HIGHLIGHT_BODY);
    const result = (await callPluginCommand(win, 'cockpit.debugSetInlineLineChecked', ids.tickClosed, 1, true, CLOSED_TASK)) as any;
    expect(result.ok).toBe(true);
    expect(result.via).toBe('api');
    expect(result.written).toBe(true);
    expect(await noteBody(ids.tickClosed)).toBe(TICK_CLOSED_BODY.replace('- [ ] ', '- [x] '));
    // Set, never toggle: the same call again changes nothing.
    const again = (await callPluginCommand(win, 'cockpit.debugSetInlineLineChecked', ids.tickClosed, 1, true, CLOSED_TASK)) as any;
    expect(again).toEqual({ ok: true, via: 'api', written: false, storePath: false });
    // A line that is not in the note: nothing is written.
    const gone = await callPluginCommand(win, 'cockpit.debugSetInlineLineChecked', ids.tickClosed, 1, false, 'No such line @Ticker');
    expect(gone).toEqual({ ok: false, reason: 'line-changed' });
    expect(await noteBody(ids.tickClosed)).toBe(TICK_CLOSED_BODY.replace('- [ ] ', '- [x] '));
  });

  test('a tick never lands on a copy inside a code block: nothing is written and the answer is line-changed', async () => {
    const { win } = joplin;
    await openNote(win, ids.highlight, HIGHLIGHT_BODY);
    const result = await callPluginCommand(win, 'cockpit.debugSetInlineLineChecked', ids.fenced, 6, true, '@a call');
    expect(result).toEqual({ ok: false, reason: 'line-changed' });
    expect(await noteBody(ids.fenced)).toBe(FENCED_BODY);
  });

  test('two quick ticks on two lines of a closed note both land', async () => {
    const { win } = joplin;
    await openNote(win, ids.highlight, HIGHLIGHT_BODY);
    // Both fired before either answers, as two fast clicks in the panel would be.
    const results = (await win.evaluate(
      async (call) =>
        Promise.all([
          (window as any).joplin.commandService.execute('cockpit.debugSetInlineLineChecked', call.id, 0, true, 'one @Quick'),
          (window as any).joplin.commandService.execute('cockpit.debugSetInlineLineChecked', call.id, 2, true, 'two @Quick'),
        ]),
      { id: ids.quick }
    )) as any[];
    expect(results.map((result) => [result.ok, result.via, result.written])).toEqual([[true, 'api', true], [true, 'api', true]]);
    expect(await noteBody(ids.quick)).toBe(QUICK_BODY.replace(/- \[ \]/g, '- [x]'));
  });

  test('a tick with a stale line number ticks the line the list drew, on a closed note and in the open editor', async () => {
    const { win } = joplin;
    const ticked = BOB_MOVED.replace('- [ ] @a call Bob', '- [x] @a call Bob');
    // Closed note: the data route.
    await openNote(win, ids.highlight, HIGHLIGHT_BODY);
    await apiJson('PUT', `/notes/${ids.bobClosed}`, { body: BOB_MOVED });
    const closed = (await callPluginCommand(win, 'cockpit.debugSetInlineLineChecked', ids.bobClosed, 0, true, '@a call Bob', 0, 1)) as any;
    expect([closed.ok, closed.via, closed.written]).toEqual([true, 'api', true]);
    expect(await noteBody(ids.bobClosed)).toBe(ticked);
    // Open note: the line typed above reaches the editor, then the tick goes in through the editor.
    await openNote(win, ids.bobOpen, BOB_BODY);
    await apiJson('PUT', `/notes/${ids.bobOpen}`, { body: BOB_MOVED });
    await expect.poll(async () => (await editorState(win))?.text, { timeout: 30_000 }).toBe(BOB_MOVED);
    const open = await callPluginCommand(win, 'cockpit.debugSetInlineLineChecked', ids.bobOpen, 0, true, '@a call Bob', 0, 1);
    expect(open).toEqual({ ok: true, via: 'editor' });
    expect((await editorState(win))?.text).toBe(ticked);
    await expect.poll(async () => noteBody(ids.bobOpen), { timeout: 30_000 }).toBe(ticked);
  });

  test('the Rich Text round trip: a note changed and saved in the Rich Text editor holds no span and no style from Cockpit', async () => {
    const { win } = joplin;
    await openNote(win, ids.rich, RICH_BODY);
    await callPluginCommand(win, 'toggleEditors');
    let editorFrame: Frame | null = null;
    await expect.poll(async () => {
      for (const frame of win.frames()) {
        if (await frame.locator('body#tinymce').count().catch(() => 0)) {
          editorFrame = frame;
          return true;
        }
      }
      return false;
    }, { timeout: 60_000 }).toBe(true);
    const frame = editorFrame as unknown as Frame;
    await expect.poll(async () => (await frame.locator('body#tinymce').innerText()).includes('@Check'), { timeout: 30_000 }).toBe(true);
    // The Rich Text editor renders with bodyOnly, so the viewer script draws nothing there in the first place.
    expect(await frame.locator('.cockpit-itag').count()).toBe(0);
    expect(await frame.locator('style').evaluateAll((styles) => styles.filter((style) => (style.textContent || '').includes('cockpit-itag')).length)).toBe(0);

    await frame.locator('body#tinymce p').first().click();
    await win.keyboard.press('End');
    await win.keyboard.type(' Z');
    await expect.poll(async () => noteBody(ids.rich), { timeout: 30_000 }).toContain('Z');
    const saved = await noteBody(ids.rich);
    expect(saved).not.toContain('<span');
    expect(saved).not.toContain('<style');
    expect(saved).not.toContain('cockpit-itag');
    expect(saved).toContain('@Check');
    expect(saved).toContain('+Plus');
    await callPluginCommand(win, 'toggleEditors');
  });
});

/**
 * The owner's report on the 2.12 build, as a permanent case: after a jump on a long note in the editor-only layout, with the markup rendered in
 * the editor, "all note jumps up and down very fast"; and his grammar checker Harper "destroys CSS of the inline tag" (+CE drawn as "+" and "CE",
 * two boxes). The note is generated in his note's shape (206,000 characters, 1,515 lines, long list items with a bold lead-in, tables, links,
 * Cyrillic and Latin) and the editor settings are his. The jump must settle: the scroller's scrollTop is sampled every 50 ms for six seconds after
 * the command answered and must not move after the first second. Harper is loaded from the owner's own plugins folder when it is there (this
 * machine); elsewhere that case is skipped, as the package is his and not in the repository.
 */
test.describe('Inline tags in notes: the jump settles on a long note, a chip stays whole under Harper', () => {
  let joplin: JoplinInstance;
  const stamp = Date.now();
  const book = `Inline long ${stamp}`;
  const API_TOKEN = `cockpit-e2e-itags-long-${stamp}`;
  // Off every other spec's port, and off this file's first block (41243).
  const API_PORT = 41245;
  const HARPER_JPL = path.join(os.homedir(), '.config', 'joplin-desktop', 'plugins', 'io.github.pmslava.harper.jpl');
  const harper = fs.existsSync(HARPER_JPL);
  const ids: Record<string, string> = {};
  const HARPER_BODY = ['Some text here.', '', '- [ ] +CE #Read @Sloan Pro Git', '', 'More text.'].join('\n');

  function longNote(): { body: string; target: number; text: string } {
    const words = ['налоги', 'Serbia', 'access', 'договор', 'report', 'Telegram', 'read-only', 'счёт', 'bank', 'notary', 'документы', 'review'];
    const sentence = (seed: number, len: number) => {
      let out = '';
      for (let i = seed; out.length < len; i += 3) out += words[i % words.length] + (i % 7 === 0 ? ', ' : ' ');
      return out.trim();
    };
    const lines: string[] = [];
    let target = -1;
    let text = '';
    for (let i = 0; lines.length < 1515; i++) {
      const kind = i % 10;
      if (kind === 0) lines.push(`## Section ${i} ${sentence(i, 30)}`);
      else if (kind === 4) lines.push('', '| Column A | Column B | Column C |', '|---|---|---|', `| ${sentence(i, 120)} | ${sentence(i + 1, 140)} | [link](https://example.com/${i}) |`, '');
      else if (kind === 7) lines.push(`Paragraph ${sentence(i, 180)} [a link](https://example.org/${i}) ${sentence(i + 9, 90)}`);
      else lines.push(`- **${sentence(i, 25)}.** ${sentence(i + 1, 80 + (i * 37) % 380)} [ref](https://example.net/${i})`);
      if (target < 0 && lines.length > 1300) {
        text = `**Telegram access was read-only.** @serbia_nalogi ${sentence(i, 300)}`;
        lines.push(`- ${text}`);
        target = lines.length - 1;
      }
    }
    let body = lines.join('\n');
    while (body.length < 206000) body += '\n' + `- **More.** ${sentence(body.length, 200)}`;
    return { body, target, text };
  }
  const note = longNote();

  function apiJson(method: string, urlPath: string, body?: unknown): Promise<any> {
    return new Promise((resolve, reject) => {
      const payload = body === undefined ? undefined : JSON.stringify(body);
      const request = http.request(
        {
          host: '127.0.0.1',
          port: API_PORT,
          method,
          path: urlPath + (urlPath.includes('?') ? '&' : '?') + `token=${API_TOKEN}`,
          headers: payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {},
        },
        (response) => {
          let text = '';
          response.on('data', (chunk) => (text += chunk));
          response.on('end', () => {
            if ((response.statusCode || 0) > 299) reject(new Error(`${method} ${urlPath} refused: ${response.statusCode} ${text.slice(0, 300)}`));
            else {
              try {
                resolve(JSON.parse(text));
              } catch {
                resolve(text);
              }
            }
          });
        }
      );
      request.on('error', reject);
      if (payload) request.write(payload);
      request.end();
    });
  }

  test.beforeAll(async () => {
    test.setTimeout(480_000);
    // His editor settings: the editor alone, the markup rendered in it, the active line highlighted, images rendered, spell check, 17 px.
    const profileDir = createJoplinProfile(true, {
      'clipperServer.autoStart': true,
      'api.token': API_TOKEN,
      'api.port': API_PORT,
      'editor.codeView': true,
      noteVisiblePanes: ['editor'],
      richTextBannerDismissed: true,
      'editor.inlineRendering': true,
      'editor.highlightActiveLine': true,
      'editor.imageRendering': true,
      'editor.spellcheckBeta': true,
      'style.editor.fontSize': 17,
    });
    joplin = await launchJoplin({ profileDir, envDev: true });
    await createNotebook(joplin.win, book);
    await setCockpitCheckboxes(joplin.win, { 'Inline tags': true });
    await closeJoplin(joplin, { keepProfile: true });
    // Harper from the second launch on, beside Cockpit as the owner runs it.
    if (harper) {
      fs.mkdirSync(path.join(profileDir, 'plugins'), { recursive: true });
      fs.copyFileSync(HARPER_JPL, path.join(profileDir, 'plugins', path.basename(HARPER_JPL)));
    }
    joplin = await launchJoplin({ profileDir, envDev: true });
    for (let attempt = 0; attempt < 60; attempt++) {
      try {
        await apiJson('GET', '/ping');
        break;
      } catch {
        await joplin.win.waitForTimeout(1000);
      }
    }
    await expect
      .poll(
        async () =>
          joplin.win.evaluate(() => !!(window as any).joplin?.commandService?.commandByName('cockpit.debugOpenInlineLine', { mustExist: false })),
        { timeout: 120_000 }
      )
      .toBe(true);
    const folders = await apiJson('GET', '/folders?limit=100');
    const folder = (folders.items || []).find((each: any) => each.title === book);
    ids.long = (await apiJson('POST', '/notes', { title: `Long ${stamp}`, body: note.body, parent_id: folder.id })).id;
    ids.short = (await apiJson('POST', '/notes', { title: `Short ${stamp}`, body: 'A short note.', parent_id: folder.id })).id;
    ids.harper = (await apiJson('POST', '/notes', { title: `Harper ${stamp}`, body: HARPER_BODY, parent_id: folder.id })).id;
  });

  test.afterAll(async () => {
    if (joplin) await closeJoplin(joplin);
  });

  test('a jump to a far line of a 206,000-character note settles: one scroll, nothing after the first second', async () => {
    const { win } = joplin;
    const lineText = require('../src/core/inlineTags').displayText('- ' + note.text);
    for (const [label, text] of [['by its text', lineText], ['by its number', undefined]] as const) {
      await callPluginCommand(win, 'openNote', ids.short);
      await expect
        .poll(async () => win.evaluate(() => ((c: any) => { const t = c && (c.cmView || c.cmTile); return t ? (t.rootView ? t.rootView.view : t.root ? t.root.view : null) : null; })(document.querySelector('.cm-editor .cm-content'))?.state.doc.toString()), {
          timeout: 30_000,
        })
        .toBe('A short note.');
      const result = await callPluginCommand(win, 'cockpit.debugOpenInlineLine', ids.long, note.target, text);
      expect(result, label).toEqual({ ok: true, via: 'editor' });
      const samples = (await win.evaluate(async () => {
        const out: number[][] = [];
        const started = performance.now();
        await new Promise<void>((resolve) => {
          const timer = setInterval(() => {
            const scroller = document.querySelector('.cm-editor .cm-scroller') as HTMLElement;
            const view = ((c: any) => { const t = c && (c.cmView || c.cmTile); return t ? (t.rootView ? t.rootView.view : t.root ? t.root.view : null) : null; })(document.querySelector('.cm-editor .cm-content')) as any;
            out.push([performance.now() - started, scroller.scrollTop, view.state.doc.lineAt(view.state.selection.main.head).number]);
            if (performance.now() - started > 6000) {
              clearInterval(timer);
              resolve();
            }
          }, 50);
        });
        return out;
      })) as number[][];
      const settled = samples.filter((sample) => sample[0] > 1000);
      const moves = settled.filter((sample, index) => index > 0 && sample[1] !== settled[index - 1][1]);
      expect(moves, `${label}: the scroller moved after the first second: ${JSON.stringify(moves.slice(0, 10))}`).toEqual([]);
      expect(samples[samples.length - 1][2], `${label}: the cursor is on the line`).toBe(note.target + 1);
      // Near the line: the cursor is inside the visible part of the scroller.
      const visible = await win.evaluate(() => {
        const view = ((c: any) => { const t = c && (c.cmView || c.cmTile); return t ? (t.rootView ? t.rootView.view : t.root ? t.root.view : null) : null; })(document.querySelector('.cm-editor .cm-content')) as any;
        const box = view.scrollDOM.getBoundingClientRect();
        const coords = view.coordsAtPos(view.state.selection.main.head);
        return !!coords && coords.top >= box.top && coords.bottom <= box.bottom;
      });
      expect(visible, `${label}: the line is on screen`).toBe(true);
    }
  });

  test('a chip stays one box when Harper marks a word inside it', async () => {
    test.skip(!harper, "Harper's package is the owner's; it is not on this machine");
    const { win } = joplin;
    await callPluginCommand(win, 'openNote', ids.harper);
    // Harper's underline lands inside a chip once it has checked the note.
    await expect
      .poll(async () => win.evaluate(() => document.querySelectorAll('.cm-editor .cockpit-itag .cm-lintRange').length), { timeout: 60_000 })
      .toBeGreaterThan(0);
    const chips = await win.evaluate(() =>
      Array.from(document.querySelectorAll('.cm-editor .cockpit-itag')).map((chip) => [
        chip.textContent,
        !!chip.querySelector('.cm-lintRange'),
        !!chip.closest('.cm-lintRange'),
      ])
    );
    // Each tag is exactly one chip element, and Harper's marks sit inside chips, never around a piece of one.
    expect(chips.map((chip) => chip[0])).toEqual(['+CE', '#Read', '@Sloan']);
    expect(chips.filter((chip) => chip[2])).toEqual([]);
    expect(chips.some((chip) => chip[1])).toBe(true);
  });
});
