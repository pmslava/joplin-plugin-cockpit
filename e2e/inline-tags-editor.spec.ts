import { test, expect, Page, Frame } from '@playwright/test';
import * as http from 'http';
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
      const tile = content && content.cmView;
      const view = tile && tile.rootView ? tile.rootView.view : null;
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
      content.cmView.rootView.view.focus();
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
