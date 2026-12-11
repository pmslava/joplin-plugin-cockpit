import { test, expect, Frame, Page } from '@playwright/test';
import * as http from 'http';
import { launchJoplin, closeJoplin, JoplinInstance } from './launch';
import { agendaPanel, createNotebook, setCockpitCheckboxes, PANEL_REFRESH_TIMEOUT } from './helpers';

/**
 * Real-app cover for the inline-tag terms of the search field (2.12, docs/BRIEF-2.12-inline-tags.md section 6): `@name`, `+name`, `#name`,
 * `from:` / `to:` for the //dates and `box:0` / `box:1`, which Cockpit answers from its own index of the tagged lines instead of sending them to
 * Joplin, and the dropdown that offers them as tag: is offered. The owner's words: "I have my ordinar todos list, when I type "@Sloan", for example
 * in search - and all lines with "@Sloan" should be shown under notes/todos". Two to-dos and two notes are seeded through Joplin's own data API
 * (the clipper server is preset on the throwaway profile, as quick-filters.spec.ts does), because only the data API writes a body in one step.
 *
 * The cases in order: with the switch off, `@Ann` is plain text for Joplin and no list opens; the switch is turned on in Cockpit's settings;
 * box: and from: offer their fixed values (no index needed); then the cases that need the index FILLED - the @ list, Ctrl+click two and apply,
 * from:/to:, box:0, clearing the field. Cockpit fills the index with the driver of the 2.12 Index round (src/core/inlineTagIndex.ts); a branch
 * that has only the skeleton index (the Search round's own worktree) runs this spec with INLINE_SEARCH_NO_DRIVER=1, which skips those cases.
 *
 * The harness suite (npm test) pins the routing (no search for inline terms alone, exactly the rest for Joplin otherwise), the narrowing and the
 * dropdown's text rules; this proves the same in genuine Joplin against bodies Joplin itself stored.
 */
test.describe('Inline tag search (desktop)', () => {
  let joplin: JoplinInstance;
  const stamp = Date.now();
  const book = `Cockpit ITSearch ${stamp}`;
  const NO_DRIVER = process.env.INLINE_SEARCH_NO_DRIVER === '1';

  // Joplin's own data API on this throwaway profile, off Joplin's 41184 default and off every other spec's port.
  const API_TOKEN = `cockpit-e2e-${stamp}`;
  const API_PORT = 41247;

  // a: both names on an open, dated line. b: @Ann on a ticked line of another day. c: @Bob on a dated line without a box. d: nothing tagged.
  const FIXTURES: Record<string, { title: string; body: string; is_todo: number }> = {
    a: { title: `its-a-${stamp}`, body: 'Plan\n\n- [ ] @Ann @Bob //2026-12-02 call both\n', is_todo: 1 },
    b: { title: `its-b-${stamp}`, body: '- [x] @Ann //2026-11-20 sent the notes\n', is_todo: 1 },
    c: { title: `its-c-${stamp}`, body: 'Agenda\n\n@Bob //2026-12-10 review\n', is_todo: 0 },
    d: { title: `its-d-${stamp}`, body: 'Nothing tagged in this one.\n', is_todo: 0 },
  };
  const ALL = Object.keys(FIXTURES).sort();
  const ids: Record<string, string> = {};
  const OFF_PLACEHOLDER = 'Search... tag: notebook: title: — any:1 = OR';
  const ON_PLACEHOLDER = 'Search... tag: notebook: title: @ + # from: to: box: — any:1 = OR';

  test.beforeAll(async () => {
    test.setTimeout(300_000);
    joplin = await launchJoplin({ settings: { 'clipperServer.autoStart': true, 'api.token': API_TOKEN, 'api.port': API_PORT } });
    const { win } = joplin;
    await createNotebook(win, book);
    await apiReady(win);
    const folderId = await folderIdByTitle(book);
    for (const [key, fixture] of Object.entries(FIXTURES)) {
      const made = await apiRequest('POST', `/notes?token=${API_TOKEN}`, { ...fixture, parent_id: folderId });
      if (made.status !== 200) throw new Error(`the data API refused ${key}: ${made.status} ${made.text}`);
      ids[key] = JSON.parse(made.text).id;
    }
    // The fresh profile shows everything, completed to-dos and notes included, so all four are drawn once Joplin has them.
    await expect.poll(() => drawnKeys(win), { timeout: PANEL_REFRESH_TIMEOUT }).toEqual(ALL);
  });

  test.afterAll(async () => {
    if (joplin) await closeJoplin(joplin);
  });

  /** One request to Joplin's data API. */
  function apiRequest(method: string, path: string, body?: unknown): Promise<{ status: number; text: string }> {
    return new Promise((resolve, reject) => {
      const payload = body === undefined ? undefined : JSON.stringify(body);
      const request = http.request(
        {
          host: '127.0.0.1',
          port: API_PORT,
          method,
          path,
          headers: payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {},
        },
        (response) => {
          let text = '';
          response.on('data', (chunk) => (text += chunk));
          response.on('end', () => resolve({ status: response.statusCode || 0, text }));
        }
      );
      request.on('error', reject);
      if (payload) request.write(payload);
      request.end();
    });
  }

  /** Wait for the clipper server to answer before anything is seeded through it. */
  async function apiReady(win: Page): Promise<void> {
    for (let attempt = 0; attempt < 30; attempt++) {
      try {
        if ((await apiRequest('GET', '/ping')).status === 200) return;
      } catch {
        /* not up yet */
      }
      await win.waitForTimeout(1000);
    }
    throw new Error('Joplin data API never answered on 127.0.0.1:' + API_PORT);
  }

  /** The id of the notebook the GUI just created. */
  async function folderIdByTitle(title: string): Promise<string> {
    const got = await apiRequest('GET', `/folders?token=${API_TOKEN}&limit=100`);
    if (got.status !== 200) throw new Error(`the data API refused the folder list: ${got.status} ${got.text}`);
    const found = (JSON.parse(got.text).items || []).find((folder: any) => folder.title === title);
    if (!found) throw new Error(`no notebook titled ${title} in the data API's folder list`);
    return found.id;
  }

  /** The keys of the seeded items Joplin's own search answers for a query (what the panel shows when the text is Joplin's), sorted. */
  async function joplinSearchKeys(query: string): Promise<string[]> {
    const got = await apiRequest('GET', `/search?token=${API_TOKEN}&limit=100&query=${encodeURIComponent(query)}`);
    if (got.status !== 200) throw new Error(`the data API refused the search: ${got.status} ${got.text}`);
    const found = new Set((JSON.parse(got.text).items || []).map((item: any) => item.id));
    return Object.keys(ids).filter((key) => found.has(ids[key])).sort();
  }

  /** The keys of the seeded items the panel draws right now, as a to-do row or a Notes row, sorted (the outside-filters peek left out). */
  async function drawnKeys(win: Page): Promise<string[]> {
    const panel = await agendaPanel(win);
    const drawn = await panel.evaluate(
      (pairs) =>
        pairs
          .filter(([, id]) => {
            const row = document.querySelector(`.todo[data-todo-id="${id}"], .todo[data-note-id="${id}"]`);
            return !!row && !row.closest('.outside-results');
          })
          .map(([key]) => key),
      Object.entries(ids)
    );
    return drawn.sort();
  }

  /** The search-data island the webview reads, parsed. */
  async function island(panel: Frame): Promise<Record<string, unknown>> {
    return panel.evaluate(() => JSON.parse(document.getElementById('cockpitSearchData')?.textContent || '{}'));
  }

  /**
   * Puts text into the field and commits it. fill() fires input (which may open a list for the word under the caret) and change; Enter then
   * either commits (no list) or picks the list's first row, which for every text here is the very term already typed - so either way the
   * committed text is the one given, followed by the space a pick adds.
   */
  async function commitSearch(panel: Frame, text: string): Promise<void> {
    const search = panel.locator('#searchFilter');
    await search.click();
    await search.fill(text);
    await panel.waitForTimeout(400);
    await search.press('Enter');
    await expect.poll(async () => (await search.inputValue()).trim(), { timeout: 20_000 }).toBe(text);
  }

  /** Empties the field the way a user does: select all, delete - the auto-reset commits the empty search. */
  async function clearSearch(panel: Frame): Promise<void> {
    const search = panel.locator('#searchFilter');
    await search.click();
    await search.press('Control+a');
    await search.press('Delete');
    await expect.poll(async () => search.inputValue(), { timeout: 20_000 }).toBe('');
  }

  /** Types into the empty field with the keyboard (never fill(), which commits through change) and waits for the list to settle. */
  async function typeIntoEmptyField(panel: Frame, text: string): Promise<void> {
    await clearSearch(panel);
    await panel.waitForTimeout(1500);
    await panel.locator('#searchFilter').pressSequentially(text, { delay: 30 });
    await panel.waitForTimeout(600);
  }

  /** The labels of the open suggestion list's rows, or null when no list is open. */
  async function suggestionLabels(panel: Frame): Promise<string[] | null> {
    const menu = panel.locator('#searchSuggestions');
    if (!(await menu.count())) return null;
    return menu.locator('.dropdown-item .dropdown-label').allTextContents();
  }

  test('switched off, @Ann is plain text for Joplin: no list opens, the island and the placeholder are as before', async () => {
    const { win } = joplin;
    const panel = await agendaPanel(win);
    expect(await island(panel)).not.toHaveProperty('inlineTags');
    expect(await panel.locator('#searchFilter').getAttribute('placeholder')).toBe(OFF_PLACEHOLDER);
    await typeIntoEmptyField(panel, '@');
    expect(await suggestionLabels(panel)).toBeNull();
    // What the panel draws is Joplin's own answer to the text. Its search index lags a fresh note by up to ~10 s, so the commit is repeated
    // until the two agree, each repeat a fresh search.
    await expect
      .poll(async () => {
        await commitSearch(panel, '@Ann');
        await panel.waitForTimeout(1500);
        const [drawn, joplinSays] = [await drawnKeys(win), await joplinSearchKeys('@Ann')];
        return JSON.stringify(drawn) === JSON.stringify(joplinSays) ? 'same' : `${drawn} vs ${joplinSays}`;
      }, { timeout: PANEL_REFRESH_TIMEOUT, intervals: [1000, 2000, 4000] })
      .toBe('same');
    expect(await panel.locator('#inlineTagScan').count()).toBe(0);
    await clearSearch(panel);
    await expect.poll(() => drawnKeys(win), { timeout: 30_000 }).toEqual(ALL);
  });

  test('the switch turned on: the island carries it and the placeholder names the terms', async () => {
    const { win } = joplin;
    await setCockpitCheckboxes(win, { 'Inline tags': true });
    await expect.poll(async () => (await island(await agendaPanel(win))).inlineTags, { timeout: 30_000 }).toBe(true);
    expect(await (await agendaPanel(win)).locator('#searchFilter').getAttribute('placeholder')).toBe(ON_PLACEHOLDER);
    await expect.poll(() => drawnKeys(win), { timeout: 30_000 }).toEqual(ALL);
  });

  test('box: offers its two states and from: its relative days, and a pick writes the term', async () => {
    const { win } = joplin;
    const panel = await agendaPanel(win);
    await expect
      .poll(async () => {
        await typeIntoEmptyField(panel, 'box:');
        return suggestionLabels(panel);
      }, { timeout: 60_000, intervals: [1000, 2000] })
      .toEqual(['0 - open box', '1 - ticked box']);
    await expect
      .poll(async () => {
        await typeIntoEmptyField(panel, 'from:');
        return suggestionLabels(panel);
      }, { timeout: 60_000, intervals: [1000, 2000] })
      .toEqual(['today', 'tomorrow', 'yesterday', 'day+7', 'day-7']);
    await typeIntoEmptyField(panel, 'box:');
    await panel.locator('#searchSuggestions .dropdown-item', { hasText: '0 - open box' }).click();
    await expect.poll(async () => (await panel.locator('#searchFilter').inputValue()).trim(), { timeout: 20_000 }).toBe('box:0');
    await clearSearch(panel);
    await expect.poll(() => drawnKeys(win), { timeout: 30_000 }).toEqual(ALL);
  });

  // ---- from here on the index must be filled: the Index round's driver (skipped with INLINE_SEARCH_NO_DRIVER=1) ----------------------------

  test('typing @ lists the names; Ctrl+click two and apply inserts both, and the list narrows to the note with a line carrying both', async () => {
    test.skip(NO_DRIVER, 'needs the inline-tag index filled by the Index round\'s driver');
    const { win } = joplin;
    const panel = await agendaPanel(win);
    const menu = panel.locator('#searchSuggestions');
    await expect
      .poll(async () => {
        if (!(await menu.count())) await typeIntoEmptyField(panel, '@');
        return suggestionLabels(panel);
      }, { timeout: PANEL_REFRESH_TIMEOUT, intervals: [1000, 2000, 4000] })
      .toEqual(['@Ann (2)', '@Bob (2)']);
    const ann = menu.locator('.dropdown-item', { hasText: '@Ann' });
    const bob = menu.locator('.dropdown-item', { hasText: '@Bob' });
    await ann.click({ modifiers: ['Control'] });
    await expect(ann).toHaveClass(/-marked/);
    await bob.click({ modifiers: ['Control'] });
    await expect(bob).toHaveClass(/-marked/);
    await expect(menu).toBeVisible();
    await panel.locator('#searchFilter').press('Enter');
    await expect(menu).toHaveCount(0);
    expect((await panel.locator('#searchFilter').inputValue()).trim()).toBe('@Ann @Bob');
    await expect.poll(() => drawnKeys(win), { timeout: 30_000 }).toEqual(['a']);
  });

  test('from: and to: narrow by the //dates', async () => {
    test.skip(NO_DRIVER, 'needs the inline-tag index filled by the Index round\'s driver');
    const { win } = joplin;
    const panel = await agendaPanel(win);
    await commitSearch(panel, 'from:2026-12-01');
    await expect.poll(() => drawnKeys(win), { timeout: 30_000 }).toEqual(['a', 'c']);
    await commitSearch(panel, 'to:2026-11-30');
    await expect.poll(() => drawnKeys(win), { timeout: 30_000 }).toEqual(['b']);
    await commitSearch(panel, 'from:2026-12-05 to:2026-12-31');
    await expect.poll(() => drawnKeys(win), { timeout: 30_000 }).toEqual(['c']);
  });

  test('box:0 narrows to the open boxes, and clearing the field brings the whole list back', async () => {
    test.skip(NO_DRIVER, 'needs the inline-tag index filled by the Index round\'s driver');
    const { win } = joplin;
    const panel = await agendaPanel(win);
    await commitSearch(panel, 'box:0');
    await expect.poll(() => drawnKeys(win), { timeout: 30_000 }).toEqual(['a']);
    await commitSearch(panel, 'box:1');
    await expect.poll(() => drawnKeys(win), { timeout: 30_000 }).toEqual(['b']);
    await clearSearch(panel);
    await expect.poll(() => drawnKeys(win), { timeout: 30_000 }).toEqual(ALL);
  });
});
