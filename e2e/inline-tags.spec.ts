import { test, expect, Page } from '@playwright/test';
import * as fs from 'fs';
import * as http from 'http';
import * as path from 'path';
import { launchJoplin, closeJoplin, createProfile as createJoplinProfile, JoplinInstance } from './launch';
import {
  activateJoplinMenuItem,
  agendaPanel,
  createNotebook,
  dockCockpitPanelLeft,
  createProfile,
  inlineLinesButtonState,
  inlineLinesByGroup,
  profileNames,
  saveViewIntoCurrentProfile,
  selectedProfileName,
  selectProfile,
  setCockpitCheckboxes,
  setCockpitSetting,
  toggleInlineLinesButton,
  PANEL_IFRAME,
  PANEL_REFRESH_TIMEOUT,
  setJoplinWindowSize,
} from './helpers';

/**
 * The inline-tag lines in Cockpit's list and the header button (2.12, docs/BRIEF-2.12-inline-tags.md sections 7, 8 and 9), in the real app. The
 * owner: "One more button in the buttons row to show or not show inline tags", "if //duedate - show the name of note/todo in this day and this
 * line under it ... Especially I want to see overdue inline tags with their notes/todos in the OVERDUE part of the list", "when I type "@Slava"
 * ... all lines with "@Slava" should be shown under notes/todos", "Clicking on inline tag line in the list should lead to the note and exact
 * string in this note with this line", "It should be possible to set and unset checkbox on inline tag in the list and it should be
 * checked/unchecked in the todo/note as well."
 *
 * A to-do and two notes are seeded through Joplin's own data API (this throwaway profile's clipper server, on a port no other spec uses) with
 * dated, undated, ticked and box-less lines, one of them overdue; two more to-dos serve the drag. The Inline tags setting is turned on in the
 * Options screen and Joplin relaunched on the same profile, because the click's jump to the line is the editor script's, registered at startup.
 * The cases run in order on one Joplin: the harness suite (npm test) pins the placement rules, the markup and the profile chain, and this proves
 * them against bodies Joplin itself stored, in Joplin's own webview.
 */
test.describe('Inline tag lines in the list (desktop)', () => {
  let joplin: JoplinInstance;
  let profileDir = '';
  const stamp = Date.now();
  const book = `Cockpit ILines ${stamp}`;
  // Off Joplin's 41184 default and off every other spec's port (41197-41199, 41207, 41213-41218, 41221, 41231, 41232, 41243, 41247).
  const API_TOKEN = `cockpit-e2e-ilines-${stamp}`;
  const API_PORT = 41251;
  const ids: Record<string, string> = {};
  // INLINE_SHOTS=<dir>: Joplin in its dark theme, and a last case that docks the panel and captures it for the owner (skipped without it).
  const SHOTS_DIR = process.env.INLINE_SHOTS || '';

  const isoDay = (offset: number) => {
    const date = new Date(Date.now() + offset * 86400000);
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  };
  const Y = isoDay(-1);
  const T = isoDay(0);
  const TM = isoDay(1);
  const at = (hours: number, dayOffset = 0) => {
    const date = new Date();
    date.setDate(date.getDate() + dayOffset);
    date.setHours(hours, 0, 0, 0);
    return date.getTime();
  };
  const REPORT_BODY = [
    `- [ ] //${Y} @Slava overdue task`,
    `- [ ] //${T} @Slava today task`,
    `- [x] //${T} done today`,
    `//${Y} past plain line`,
    '@Slava undated line',
  ].join('\n');
  const MEETING_BODY = [`- [ ] //${TM} @Bob prepare`, `- [ ] //${T} @Slava alpha call`].join('\n');
  const FIXTURES: Record<string, Record<string, unknown>> = {
    report: { title: `il-report-${stamp}`, is_todo: 1, todo_due: at(12), body: REPORT_BODY },
    meeting: { title: `il-meeting-${stamp}`, is_todo: 0, body: MEETING_BODY },
    plain: { title: `il-plain-${stamp}`, is_todo: 0, body: 'Nothing tagged here.' },
    late: { title: `il-late-${stamp}`, is_todo: 1, todo_due: at(20), body: 'The evening one.' },
    mover: { title: `il-mover-${stamp}`, is_todo: 1, todo_due: at(9, 1), body: 'Dragged across the lines.' },
  };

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

  /** The main window's CodeMirror 6 editor: its text and the line its cursor is on. */
  async function editorLine(win: Page): Promise<{ text: string; lineText: string } | null> {
    return win.evaluate(() => {
      const content = document.querySelector('.cm-editor .cm-content') as any;
      const tile = content && content.cmView;
      const view = tile && tile.rootView ? tile.rootView.view : null;
      if (!view) return null;
      const line = view.state.doc.lineAt(view.state.selection.main.head);
      return { text: view.state.doc.toString() as string, lineText: line.text as string };
    });
  }

  /** The text of a line as the panel draws it: its date tag left out, so a check reads the same whatever day the suite runs on. */
  const plainLines = (lines: string[]) => lines.map((line) => line.replace(/^\/\/\d{4}-\d{2}-\d{2} /, ''));

  /** The groups with the rows of the seeded items only, each row as [kind, key, lines]. */
  async function seededGroups(win: Page): Promise<Record<string, [string, string, string[]][]>> {
    const keyOf = Object.fromEntries(Object.entries(ids).map(([key, id]) => [id, key]));
    const out: Record<string, [string, string, string[]][]> = {};
    for (const [heading, rows] of Object.entries(await inlineLinesByGroup(win))) {
      const seeded = rows.filter((row) => keyOf[row.id]).map((row) => [row.kind, keyOf[row.id], plainLines(row.lines)] as [string, string, string[]]);
      if (seeded.length) out[heading] = seeded;
    }
    return out;
  }

  test.beforeAll(async () => {
    test.setTimeout(480_000);
    profileDir = createJoplinProfile(true, {
      'clipperServer.autoStart': true,
      'api.token': API_TOKEN,
      'api.port': API_PORT,
      'editor.codeView': true,
      noteVisiblePanes: ['editor', 'viewer'],
      richTextBannerDismissed: true,
      ...(SHOTS_DIR ? { theme: 2, themeAutoDetect: false, 'editor.migration': 1 } : {}),
    });
    joplin = await launchJoplin({ profileDir });
    await createNotebook(joplin.win, book);
    await setCockpitCheckboxes(joplin.win, { 'Inline tags': true });
    // The jump to the line is the editor script's, which Joplin takes only at startup: the setting's description says so.
    await closeJoplin(joplin, { keepProfile: true });
    joplin = await launchJoplin({ profileDir });
    await apiReady(joplin.win);
    const folders = await apiJson('GET', '/folders?limit=100');
    const folder = (folders.items || []).find((each: any) => each.title === book);
    if (!folder) throw new Error(`no notebook titled ${book}`);
    for (const [key, fixture] of Object.entries(FIXTURES)) {
      ids[key] = (await apiJson('POST', '/notes', { ...fixture, parent_id: folder.id })).id;
    }
    // The fresh profile shows to-dos and notes; wait until every seeded item is drawn and the index has read the bodies (the @ list names them).
    await expect
      .poll(async () => Object.values(await seededGroups(joplin.win)).flat().length, { timeout: PANEL_REFRESH_TIMEOUT, intervals: [1000, 2000, 4000] })
      .toBeGreaterThanOrEqual(Object.keys(FIXTURES).length);
  });

  test.afterAll(async () => {
    if (joplin) await closeJoplin(joplin);
  });

  test('the button is there and released, and the list is the ordinary one', async () => {
    const { win } = joplin;
    expect(await inlineLinesButtonState(win)).toBe('false');
    const panel = await agendaPanel(win);
    expect(await panel.locator('.inline-lines').count()).toBe(0);
    expect(await panel.locator('.todo.-carrier').count()).toBe(0);
  });

  test('pressed: the overdue line under Overdue under its to-do\'s name, today\'s under Today, the same note on two days; a past line without a box is not drawn; a ticked line follows the completed switch', async () => {
    const { win } = joplin;
    await toggleInlineLinesButton(win);
    await expect
      .poll(async () => (await seededGroups(win))['Overdue'], { timeout: PANEL_REFRESH_TIMEOUT, intervals: [1000, 2000, 4000] })
      .toEqual([['carrier', 'report', ['@Slava overdue task']]]);
    const groups = await seededGroups(win);
    const today = groups['Today'];
    expect(today.find((row) => row[1] === 'report')).toEqual(['todo', 'report', expect.arrayContaining(['@Slava today task', 'done today'])]);
    expect(today.find((row) => row[1] === 'meeting')).toEqual(['carrier', 'meeting', ['@Slava alpha call']]);
    expect(groups['Tomorrow'].find((row) => row[1] === 'meeting')).toEqual(['carrier', 'meeting', ['@Bob prepare']]);
    const allLines = Object.values(groups).flat().flatMap((row) => row[2]);
    expect(allLines).not.toContain('past plain line');
    expect(allLines).not.toContain('@Slava undated line');
    // The box is a small square in the theme's blue, not a circle.
    const panel = await agendaPanel(win);
    const box = await panel.locator(`.inline-lines[data-line-note="${ids.report}"] .inline-line-box`).first().evaluate((el) => {
      const style = getComputedStyle(el);
      return { radius: parseFloat(style.borderTopLeftRadius), width: el.getBoundingClientRect().width, height: el.getBoundingClientRect().height, border: style.borderTopColor };
    });
    expect(box.radius).toBeLessThan(box.width / 2);
    expect(Math.abs(box.width - box.height)).toBeLessThan(1);
    const [red, green, blue] = (box.border.match(/\d+(\.\d+)?/g) || []).map(Number);
    expect(blue).toBeGreaterThan(Math.max(red, green));
    // The completed to-dos hidden: the ticked line goes with them; shown again, it is back.
    await panel.locator('#quickFilters .quick-filter[data-filter="completedTodos"]').click();
    await expect.poll(async () => (await seededGroups(win))['Today'].find((row) => row[1] === 'report')?.[2], { timeout: 30_000 }).toEqual(['@Slava today task']);
    await panel.locator('#quickFilters .quick-filter[data-filter="completedTodos"]').click();
    await expect.poll(async () => ((await seededGroups(win))['Today'].find((row) => row[1] === 'report')?.[2] || []).length, { timeout: 30_000 }).toBe(2);
  });

  test('released again, the lines and the carriers are gone', async () => {
    const { win } = joplin;
    await toggleInlineLinesButton(win);
    const panel = await agendaPanel(win);
    await expect.poll(async () => panel.locator('.inline-lines').count(), { timeout: 30_000 }).toBe(0);
    expect(await panel.locator('.todo.-carrier').count()).toBe(0);
  });

  test('typing @Slava draws the matching lines under their rows and nothing else, with the button released', async () => {
    const { win } = joplin;
    const panel = await agendaPanel(win);
    const search = panel.locator('#searchFilter');
    await search.click();
    await search.fill('@Slava');
    await panel.waitForTimeout(400);
    await search.press('Escape');
    await search.press('Enter');
    await expect
      .poll(async () => {
        const groups = await seededGroups(win);
        return Object.values(groups).flat().map((row) => `${row[1]}:${row[2].join('|')}`).sort();
      }, { timeout: PANEL_REFRESH_TIMEOUT, intervals: [1000, 2000, 4000] })
      .toEqual([
        'meeting:@Slava alpha call',
        'report:@Slava overdue task',
        // Sorted as the received list is; the order of the two lines under the to-do is the panel's alphabetical one, whatever the locale says.
        expect.stringMatching(/^report:(@Slava today task\|@Slava undated line|@Slava undated line\|@Slava today task)$/),
      ]);
    expect(await inlineLinesButtonState(win)).toBe('false');
    await search.click();
    await search.press('Control+a');
    await search.press('Delete');
    await expect.poll(async () => panel.locator('.inline-lines').count(), { timeout: 30_000 }).toBe(0);
  });

  test('ticking a box in the list ticks it in the note, and the box stays ticked after the repaint', async () => {
    const { win } = joplin;
    await toggleInlineLinesButton(win);
    const panel = await agendaPanel(win);
    const box = panel.locator(`.inline-lines[data-line-note="${ids.meeting}"] .inline-line[data-line="1"] .inline-line-box`).first();
    await expect(box).toBeVisible({ timeout: 30_000 });
    await box.click();
    await expect
      .poll(async () => (await apiJson('GET', `/notes/${ids.meeting}?fields=body`)).body, { timeout: 30_000 })
      .toBe(MEETING_BODY.replace(`- [ ] //${T} @Slava alpha`, `- [x] //${T} @Slava alpha`));
    await panel.waitForTimeout(3000);
    const line = panel.locator(`.inline-lines[data-line-note="${ids.meeting}"] .inline-line[data-line="1"]`).first();
    await expect(line).toHaveClass(/-done/);
    expect(await line.locator('.inline-line-box').isChecked()).toBe(true);
    // And back: unticking writes the open box.
    await line.locator('.inline-line-box').click();
    await expect.poll(async () => (await apiJson('GET', `/notes/${ids.meeting}?fields=body`)).body, { timeout: 30_000 }).toBe(MEETING_BODY);
  });

  test('clicking a line opens the note with the editor\'s cursor on that line', async () => {
    const { win } = joplin;
    const panel = await agendaPanel(win);
    await panel.locator(`.inline-lines[data-line-note="${ids.report}"] .inline-line[data-line="1"] .inline-line-text`).first().click();
    await expect.poll(async () => (await editorLine(win))?.lineText, { timeout: 30_000 }).toBe(`- [ ] //${T} @Slava today task`);
    expect((await editorLine(win))?.text).toBe(REPORT_BODY);
  });

  test('a profile with notes hidden still shows a note\'s line, with the note', async () => {
    const { win } = joplin;
    await createProfile(win, { name: `IL hidden ${stamp}`, showNotes: false });
    // The new profile is seeded from the view: the button pressed.
    expect(await inlineLinesButtonState(win)).toBe('true');
    await expect
      .poll(async () => (await seededGroups(win))['Today']?.find((row) => row[1] === 'meeting'), { timeout: 30_000 })
      .toEqual(['carrier', 'meeting', ['@Slava alpha call']]);
    expect((await seededGroups(win))['Notes']).toBeUndefined();
  });

  test('"Save view into" keeps the button\'s state across a profile switch', async () => {
    const { win } = joplin;
    const name = `IL hidden ${stamp}`;
    expect(await selectedProfileName(win)).toBe(name);
    await toggleInlineLinesButton(win);
    expect(await selectedProfileName(win)).toBe(`${name}*`);
    await saveViewIntoCurrentProfile(win);
    expect(await selectedProfileName(win)).toBe(name);
    const other = (await profileNames(win)).find((each) => each !== name)!;
    await selectProfile(win, other);
    await expect.poll(() => selectedProfileName(win), { timeout: 30_000 }).toBe(other);
    await selectProfile(win, name);
    await expect.poll(() => selectedProfileName(win), { timeout: 30_000 }).toBe(name);
    expect(await inlineLinesButtonState(win)).toBe('false');
    await toggleInlineLinesButton(win);
    await saveViewIntoCurrentProfile(win);
    await selectProfile(win, other);
    await selectProfile(win, name);
    await expect.poll(() => inlineLinesButtonState(win), { timeout: 30_000 }).toBe('true');
    expect(await selectedProfileName(win)).toBe(name);
  });

  /** Presses the button when it is released: the last two cases need the lines drawn, and a retry starts them on a fresh Joplin. */
  async function ensurePressed(win: Page): Promise<void> {
    await expect.poll(() => inlineLinesButtonState(win), { timeout: 30_000 }).not.toBeNull();
    if ((await inlineLinesButtonState(win)) === 'false') await toggleInlineLinesButton(win);
  }

  test('a to-do dragged onto a lines block lands after the row above it', async () => {
    const { win } = joplin;
    await ensurePressed(win);
    await expect
      .poll(async () => (await seededGroups(win))['Today']?.find((row) => row[1] === 'report')?.[2].length || 0, { timeout: 30_000 })
      .toBe(2);
    const panel = await agendaPanel(win);
    const dropped = await panel.evaluate((args) => {
      const mover = document.querySelector(`.todo[data-todo-id="${args.mover}"]`) as HTMLElement;
      const block = document.querySelector(`.todo[data-todo-id="${args.report}"] + .inline-lines`) as HTMLElement;
      if (!mover || !block) return `mover ${!!mover}, block ${!!block}`;
      const line = block.querySelector('.inline-line') as HTMLElement;
      mover.dispatchEvent(new MouseEvent('mousedown', { button: 0, bubbles: true }));
      const transfer = new DataTransfer();
      mover.dispatchEvent(new DragEvent('dragstart', { dataTransfer: transfer, bubbles: true }));
      const rect = line.getBoundingClientRect();
      const options = { dataTransfer: transfer, bubbles: true, cancelable: true, clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2 };
      line.dispatchEvent(new DragEvent('dragover', options));
      const marked = (document.querySelector(`.todo[data-todo-id="${args.report}"]`) as HTMLElement).classList.contains('-drop-after');
      line.dispatchEvent(new DragEvent('drop', options));
      mover.dispatchEvent(new DragEvent('dragend', { dataTransfer: transfer, bubbles: true }));
      return marked ? 'ok' : 'the row above was not marked';
    }, { mover: ids.mover, report: ids.report });
    expect(dropped).toBe('ok');
    // Due tomorrow at 09:00 before the drop; after it, inside today's gap between the row above (12:00) and the next to-do (20:00).
    await expect
      .poll(async () => {
        const due = (await apiJson('GET', `/notes/${ids.mover}?fields=todo_due`)).todo_due;
        return due > at(12) && due < at(20) ? 'inside' : new Date(due).toString();
      }, { timeout: 30_000 })
      .toBe('inside');
  });

  /** Whether Cockpit's alarm dialog is on screen: a plugin webview iframe carrying the picker's own form (as title-bar.spec.ts asks). */
  async function alarmDialogOpen(win: Page): Promise<boolean> {
    for (const frame of win.frames()) {
      if (await frame.locator('#alarmForm').count().catch(() => 0)) return true;
    }
    return false;
  }

  // The owner, on a to-do's carrier row: "It is impossible now to press left or right in the todo circle." A to-do's carrier carries the
  // to-do's own tick circle: the pointer, the three-line tooltip, a click that ticks, a right click that opens the due-date picker.
  test('a to-do\'s carrier row has the to-do\'s circle: a click ticks and unticks it, a right click opens the due-date picker', async () => {
    const { win } = joplin;
    await ensurePressed(win);
    const folders = await apiJson('GET', '/folders?limit=100');
    const folder = (folders.items || []).find((each: any) => each.title === book);
    const id = (await apiJson('POST', '/notes', { title: `il-circle-${stamp}`, is_todo: 1, todo_due: 0, body: `- [ ] //${TM} +ZZ circle check`, parent_id: folder.id })).id;
    ids.circle = id;
    const panel = await agendaPanel(win);
    const carrierCircle = panel.locator(`.todo.-carrier[data-note-id="${id}"] .todo-checkbox`).first();
    const ownCircle = panel.locator(`.todo[data-todo-id="${id}"] .todo-checkbox`).first();
    await expect(carrierCircle).toBeVisible({ timeout: PANEL_REFRESH_TIMEOUT });
    expect((await seededGroups(win))['Tomorrow'].some((row) => row[1] === 'circle' && row[0] === 'carrier')).toBe(true);
    const look = await carrierCircle.evaluate((el) => ({ cursor: getComputedStyle(el).cursor, title: el.getAttribute('title') || '' }));
    expect(look.cursor).toBe('pointer');
    // The to-do's own three-line tooltip: its checkboxes (its one line has a box), then the two clicks - the very title its own row's circle has.
    expect(look.title.split('\n')).toEqual(['0/1 checkboxes done', 'Left click to tick/untick', 'Right click to change due']);
    expect(look.title).toBe(await ownCircle.getAttribute('title'));
    await carrierCircle.click();
    await expect.poll(async () => (await apiJson('GET', `/notes/${id}?fields=todo_completed`)).todo_completed, { timeout: 30_000 }).toBeGreaterThan(0);
    await expect.poll(async () => ownCircle.isChecked(), { timeout: 30_000 }).toBe(true);
    await expect.poll(async () => carrierCircle.isChecked(), { timeout: 30_000 }).toBe(true);
    await carrierCircle.click();
    await expect.poll(async () => (await apiJson('GET', `/notes/${id}?fields=todo_completed`)).todo_completed, { timeout: 30_000 }).toBe(0);
    await expect.poll(async () => ownCircle.isChecked(), { timeout: 30_000 }).toBe(false);
    // A right click opens what a right click on the to-do's own circle opens: Cockpit's due-date picker.
    for (const circle of [ownCircle, carrierCircle]) {
      await circle.click({ button: 'right' });
      await expect.poll(() => alarmDialogOpen(win), { timeout: 30_000 }).toBe(true);
      await win.locator('.user-webview-dialog button:has-text("Cancel")').last().click();
      await expect.poll(() => alarmDialogOpen(win), { timeout: 30_000 }).toBe(false);
    }
  });

  test('in the Light, Dark and Match Joplin themes the box is a blue square and the button reads pressed and released', async ({}, testInfo) => {
    test.setTimeout(240_000);
    const { win } = joplin;
    await ensurePressed(win);
    for (const theme of ['light', 'dark', 'matchJoplin']) {
      await setCockpitSetting(win, 'Cockpit panel theme', theme);
      const panel = await agendaPanel(win);
      await expect.poll(async () => panel.locator('.inline-line-box').count(), { timeout: 30_000 }).toBeGreaterThan(0);
      const look = async () =>
        panel.evaluate(() => {
          // Released, nothing is drawn by the button, so there may be no box to read.
          const box = document.querySelector('.inline-line-box') as HTMLElement | null;
          const button = document.querySelector('#quickFilters .quick-filter[data-filter="inlineLines"]') as HTMLElement;
          return {
            border: box ? getComputedStyle(box).borderTopColor : '',
            radius: box ? parseFloat(getComputedStyle(box).borderTopLeftRadius) : 0,
            width: box ? box.getBoundingClientRect().width : 0,
            pressed: button.getAttribute('aria-pressed'),
            shadow: getComputedStyle(button).boxShadow,
            glyph: getComputedStyle(button.querySelector('.icon') as Element).opacity,
          };
        });
      const pressed = await look();
      const [red, green, blue] = (pressed.border.match(/\d+(\.\d+)?/g) || []).map(Number);
      expect(blue, `${theme}: a blue box (${pressed.border})`).toBeGreaterThan(Math.max(red, green));
      expect(pressed.radius, `${theme}: a square, not a circle`).toBeLessThan(pressed.width / 2);
      expect(pressed.pressed).toBe('true');
      await (await agendaPanel(win)).locator('#quickFilters').screenshot({ path: testInfo.outputPath(`button-pressed-${theme}.png`) });
      await (await agendaPanel(win)).locator('.inline-lines').first().screenshot({ path: testInfo.outputPath(`lines-${theme}.png`) });
      await toggleInlineLinesButton(win);
      // The click leaves the pointer on the button, and hover lifts the glyph to full strength: move it off first.
      await win.mouse.move(2, 2);
      await win.waitForTimeout(300);
      const released = await look();
      expect(released.shadow, `${theme}: released reads otherwise than pressed`).not.toBe(pressed.shadow);
      expect(Number(released.glyph)).toBeLessThan(1);
      await (await agendaPanel(win)).locator('#quickFilters').screenshot({ path: testInfo.outputPath(`button-released-${theme}.png`) });
      await toggleInlineLinesButton(win);
    }
  });

  // Opt-in (INLINE_SHOTS=<dir>): the panel docked left in Joplin's dark theme, wide enough to read, captured twice for the owner - the button
  // pressed with the dated lines under Overdue and Today, and `@Slava` typed with the button released. Lines like the owner's own are seeded
  // here (not in beforeAll, so the cases above keep their exact lists), so all four chip colours and an open and a ticked box are on screen. Not an
  // assertion of the look; the cases above prove the behaviour.
  test('captures the panel for the owner: the button pressed, and @Slava typed', async () => {
    test.skip(!SHOTS_DIR, 'screenshots only with INLINE_SHOTS=<dir>');
    test.setTimeout(240_000);
    const { win } = joplin;
    fs.mkdirSync(SHOTS_DIR, { recursive: true });
    const folders = await apiJson('GET', '/folders?limit=100');
    const folder = (folders.items || []).find((each: any) => each.title === book);
    const owners: Record<string, Record<string, unknown>> = {
      supplier: {
        title: 'Supplier contract', is_todo: 1, todo_due: at(10),
        body: [`- [ ] +AB //${T} @Slava #Project Call the supplier`, `- [x] +AB //${T} @Slava #Project Send the signed copy`, `- [ ] //${Y} @Slava #Legal Check the penalty clause`].join('\n'),
      },
      weekly: {
        title: 'Weekly meeting', is_todo: 0,
        body: [`- [ ] //${T} @Anna #Project Agenda for Monday`, `- [ ] +CD //${TM} @Slava Book the room`, `- [x] //${Y} @Slava #Project Minutes sent`].join('\n'),
      },
      // Four lines WITHOUT a box under one note, each long enough to wrap to three rows at his panel's width, a tag in the middle - the owner's
      // "All 4 different inline tag lines as one text, without separation": each must read as its own item.
      research: {
        title: 'Research notes', is_todo: 0,
        body: [
          `//${T} Compared the three offers line by line and the second one is still the cheapest once delivery is counted @Slava wants the numbers before Friday so the board can decide in one meeting`,
          `//${T} The warehouse can take the first pallets on Tuesday morning if the truck arrives before nine #Logistics needs the plate number a day ahead and someone has to sign the paper`,
          `//${T} Ask the bank whether the guarantee can be split into two parts +AB said it was possible last year but the rules may have changed since the merger of the two branches`,
          `//${T} Draft the reply to the customer about the late batch and keep it short @Anna will read it first and add the dates for the replacement shipment and the credit note`,
        ].join('\n'),
      },
    };
    for (const [key, fixture] of Object.entries(owners)) ids[`shot-${key}`] = (await apiJson('POST', '/notes', { ...fixture, parent_id: folder.id })).id;
    await setJoplinWindowSize(win, 1600, 1000);
    await activateJoplinMenuItem(win, /^Toggle sidebar$/);
    await win.waitForTimeout(1200);
    await activateJoplinMenuItem(win, /^Toggle note list$/);
    await win.waitForTimeout(1500);
    expect(await dockCockpitPanelLeft(win, PANEL_IFRAME)).toBe(true);
    await expect.poll(() => inlineLinesButtonState(win), { timeout: 30_000 }).not.toBeNull();
    if ((await inlineLinesButtonState(win)) === 'false') await toggleInlineLinesButton(win);
    await expect
      .poll(async () => (await seededGroups(win))['Today']?.some((row) => row[1] === 'shot-supplier' && row[2].length === 2), { timeout: PANEL_REFRESH_TIMEOUT })
      .toBe(true);
    // Each view twice: at this docked width, and at about 430 px - the owner's own panel - so the five buttons are seen at his size.
    const capture = async (name: string) => {
      await win.mouse.move(1500, 900);
      await win.waitForTimeout(1500);
      await win.locator(PANEL_IFRAME).screenshot({ path: path.join(SHOTS_DIR, `${name}.png`) });
      await win.locator(PANEL_IFRAME).evaluate((frame: HTMLElement) => { frame.dataset.cockpitShotWidth = frame.style.width; frame.style.width = '430px'; });
      await win.waitForTimeout(1500);
      await win.locator(PANEL_IFRAME).screenshot({ path: path.join(SHOTS_DIR, `${name}-430.png`) });
      await win.locator(PANEL_IFRAME).evaluate((frame: HTMLElement) => { frame.style.width = frame.dataset.cockpitShotWidth || ''; });
      await win.waitForTimeout(800);
    };
    await expect.poll(async () => (await seededGroups(win))['Today']?.some((row) => row[1] === 'shot-research' && row[2].length === 4), { timeout: PANEL_REFRESH_TIMEOUT }).toBe(true);
    await capture('inline-tags-button-pressed');

    await toggleInlineLinesButton(win);
    const panel = await agendaPanel(win);
    const search = panel.locator('#searchFilter');
    await search.click();
    await search.fill('@Slava');
    await panel.waitForTimeout(400);
    await search.press('Escape');
    await search.press('Enter');
    await expect.poll(async () => (await seededGroups(win))['Today']?.some((row) => row[1] === 'shot-supplier'), { timeout: 30_000 }).toBe(true);
    await capture('inline-tags-at-slava');
    await search.click();
    await search.press('Control+a');
    await search.press('Delete');
  });
});
