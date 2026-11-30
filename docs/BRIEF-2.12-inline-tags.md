# Brief 2.12 — inline tags in Cockpit

Written 2026-11-30 from Slava's Joplin to-do "Tag Navigator in Cockpit" (id 513e6670e3ff4a3f84fef59a0e0c8b19). Cockpit 2.12.0. Section 1 is the owner's words, section 2 the decisions he did not spell out, the rest the design. The decisions are final for the implementers; a question an agent raises is answered by the manager from this file. Scouting reports with file:line maps of today's code are named in section 13.

## 0. Rules that apply everywhere

- Every `joplin.*` chain is ONE read-and-call expression (the harness audits the whole tree).
- A write Cockpit makes itself is bracketed (`startOwnWrite` / `afterOwnWrite` / `applyLocalWrite`), as `applyTodoChecked` does.
- Mobile rows never carry `draggable`; mobile has no multi-select; mobile asks with in-panel overlays and `panelToast`, never `showMessageBox`.
- Behaviour lives in pure UMD modules the harness `require()`s; a markup pin is not a substitute for a behavioural check.
- **Everything is off by default and costs nothing while off.** With the setting `inlineTags` off: no content script registered, no body read, no timer, no listener, and the panel markup, the search routing and every cache key are byte-identical to 2.11.1. Existing harness pins and e2e specs must pass untouched.
- No new npm dependency and no `npm install` / `npm ci` anywhere (MEGA syncs `~/Lab`). CodeMirror packages are reached with `require()` at runtime through webpack `externals`, typed with small local interfaces as `src/contentScripts/titleBar.ts` does.
- Code ported from Inline Tag Navigator (MIT, Copyright (c) 2024 Alon Diament; clone at the scratchpad path in section 13) carries that copyright line and "MIT License" in the banner of the function that holds it. Ideas need no notice.
- Style: 4-space indent (settings.ts is tab-indented, keep it); `var` in panelWebview.js and the UMD modules; double quotes in TS, single in webview JS; every function has the repo's banner comment saying WHY in prose; no file-wide reformatting, no renames, no `#word` in a commit subject.
- Worktree warm-up: `ln -s /home/mrsir/Lab/joplin-plugin-cockpit/node_modules node_modules` and the same for `.e2e-cache`; both show as untracked, never commit them.
- Harness: `npm run dist && node test/run.js` (817 checks at 2.11.1). New checks go into test/run.js as `await test('inline tags: …', …)` blocks. E2E: one spec per piece, run alone with `E2E_LOCK_WAIT_MS=1800000 xvfb-run -a --server-args="-screen 0 1920x1080x24" npx playwright test e2e/<spec>.spec.ts`, only when `free -g` shows at least 3 GB available and `pgrep -fa e2e-cache | grep -v pgrep` is empty; otherwise write the spec, do not run it, and say so in the report. Never the whole suite. There is no Firefox here: the suite drives Joplin's own Electron.
- Version fields stay at 2.11.1 until the release step.

## 1. The owner's words

"As I continue using inline tags, like this: `- [ ] +AB //2026-11-30 @Atendee #Project Task description` I force to switch between Cockpit and Inline Tag Navigator Search windows. It is not convenient. I want main Inline Tag Navigator functionality in Cockpit:

- Highlight syntax in the Cockpit settings and highlighted tags in notes and todos.
- "from:" and "to:" filters in Cockpit search for //dates.
- @, +, # filters in Cockpit search with window like for "tag:" - so I can use Ctrl to select several.
- Omit tags in codeblocks, copy snippets, etc. Do not put them in database and do not highlight them.
- For checkboxes should be "box:" filter with "box:0" and "box:1" states (have "x" or not).
- One more button in the buttons row to show or not show inline tags. This button should appear only if in Cockpit settings showing Inline tags are selected (off by default). State of this button should be part of profile settings.
- Inline tag lines should be shown only if filters for inline tags were typed in Cockpit search field. Or if //duedate - show the name of note/todo in this day and this line under it. So it might be the same note on several days if it has inline date tags for several days. Especially I want to see overdue inline tags with their notes/todos in the OVERDUE part of the list. Otherwise, do not show inline tags in the list, so not cluttering list. So it should work like this: I have my ordinar todos list, when I type "@Slava", for example in search - and all lines with "@Slava" should be shown under notes/todos.
- Clicking on inline tag line in the list should lead to the note and exact string in this note with this line.
- Lines in list should be shown with highlighted inline syntax as well. Lines with inline tags should have different indentation to not create cluttering: show them under note/todo name, do not show for them notebook name in their line, so they have more place for the text, show checkbox (if it presents in inline line) as small square (not circle like checkboxes for todos) with blue color.
- If several lines under one todo/note should be shown - sort them alphabetically.
- It should be possible to set and unset checkbox on inline tag in the list and it should be checked/unchecked in the todo/note as well.
- It should use the best programming findings from https://github.com/alondmnt/joplin-plugin-tag-navigator - so to not stress CPU or RAM."

His Tag Navigator settings: tag regex `(?<=^|\s)([#@+]|\/\/)([^\s#@'",.()\[\]:;\?\\]+)`, exclude regex `#(\d+|[0-9a-f]{6})$`, colours hash `#3f5566`/`#aebfcd`, plus `#003b00`/`#94b894`, at `#2b2454`/`#b1abda`, slash `#3f3f3f`/`#c2c2c2` (background/text), padding `0 2px`, radius 5px.

## 2. Decisions the owner did not spell out

1. **The button governs the unprompted lines.** Pressed: lines with a `//date` are drawn on their days without anything typed. Released: none. A typed inline filter always draws its matching lines, whatever the button says, because nobody types `@Slava` to not see the lines.
2. **A typed inline filter narrows the list** to the notes and to-dos that have a matching line, as `tag:` does, and every row drawn under a filter has its lines under it.
3. **Several terms mean the same line.** `@Slava +AB` is a line carrying both; with `any:1` a line carrying either. `-@Slava` excludes a line. `#Proj` also matches `#Proj/Sub`. Matching ignores case.
4. **Each line carries only its own tags.** Tag Navigator's inheritance (a tag passing to deeper-indented lines, heading tags, front-matter tags), tag values (`#k=v`), relative date tags (`#today+7`) and the extra task states (`[@] [?] [!] [~]`) are not built.
5. **A dated line without a checkbox is not a task.** Unprompted, it is drawn on its day only while that day is today or later; a past day keeps only lines with an open box, which is what "overdue" means. Under a typed filter every matching line is drawn.
6. **A ticked line follows the completed to-dos.** It is drawn when the view's completed switch for its bucket (past, today, future, no date) shows completed to-dos; a typed `box:` term decides alone.
7. **Inline lines bring their note along** whatever the profile's "Show regular notes" says, and beyond the newest-1,000 cut. The notebook filter, excluded notebooks, the rest of the typed search and the checkbox quick filters still hide a note with its lines. A to-do the view hides (a completed one, say) hides its lines.
8. **Inline terms are read from the typed search** (and so from a profile's saved view, `panelSearch`), not from a profile's "Search criteria", which stays pure Joplin syntax and feeds the overview note. The overview note never draws lines.
9. **Opening at the line and ticking through the editor are desktop and Markdown-editor features.** The Rich Text editor and mobile open the note without the jump; a tick there goes through the data API.
10. **The switch is per device; the regexes and colours travel in the settings note.**

## 3. The syntax and the pure module `src/core/inlineTags.js`

One UMD module holds every rule, so the index, the search, the list, the editor and the viewer cannot disagree. The host bundles it, both content scripts bundle it, the harness requires it. Its surface (names are the contract; signatures may gain optional parameters):

- `DEFAULT_TAG_REGEX`, `DEFAULT_EXCLUDE_REGEX`, `DEFAULT_COLOURS`: the owner's values above.
- `compile({ tagRegex, excludeRegex })` → `syntax`: `{ tag, exclude, key, problems }`. An empty, uncompilable or unsafe pattern (Tag Navigator's `isRegexSafe` heuristic, ported) falls back to the default tag regex, or to no exclusion; `problems` says which. `key` is a canonical string of the two effective sources; a changed key empties the index and refuses the saved file. A fresh RegExp or a `lastIndex` reset per use: a shared `g` regex carries state.
- `kindOf(tag)`: first character `#` hash, `@` at, `+` plus, `/` slash, else `other`.
- `parseBody(body, syntax)` → an array of `{ n, text, tags, dates, box }`, ONLY for lines with at least one kept tag. `n` is the 0-based index into `body.split('\n')`. `tags` are lowercased full matches with the prefix (`+ab`, `//2026-11-30`). `dates` are the `YYYY-MM-DD` values of slash tags that are valid calendar dates. `box` is 0 for `- [ ]`, 1 for `- [x]`/`[X]` (bullets `-`, `*`, `+`, `1.`, `1)`; any indent; a `>` quote prefix allowed), else -1. `text` is the line as written without its indent, list marker and box, trimmed, cut at 400 characters.
- What is skipped ("omit tags in codeblocks, copy snippets, etc."): fenced code (backtick AND tilde fences, the closing fence of the same character), indented code by Tag Navigator's rule (four columns after a blank line while no list is open; port `parseTagsLines`' list tracking, it has the tests), inline code spans of any backtick count (which covers Click-to-Copy's ``[[`value`]]``), a front-matter block at the top, HTML comments on one line or across lines. The tag regex runs on the line as written; the exclude regex on the lowercased tag, as Tag Navigator does, so `#C0FF1E` is excluded by the owner's rule.
- `segments(text, syntax)` → `[{ text, kind }]`, `kind` null for plain text, for drawing a line with highlighted tags by the same rules.
- `displayText(rawLine)`, `locate(lines, n, text)` (the index of the line whose `displayText` equals `text`: `n` itself, else the nearest one, else -1), `setBox(rawLine, checked)` (changes the one box character, null when the line has no box).
- `parseQuery(typed, syntax, enabled)` → `{ rest, filter }`. Not enabled, or no owned term: `rest` is `typed` byte for byte and `filter` is null. Owned terms, whitespace-delimited and quote-aware as `searchTokens.splitQueryPieces` splits: a piece that is wholly one tag by `syntax` (optionally led by `-`), `from:<date>`, `to:<date>`, `box:0`, `box:1`. Dates: `YYYY-MM-DD`, `YYYYMMDD`, `today`, `tomorrow`, `yesterday`, `day+N`, `day-N`; anything else is not owned and stays in `rest`. `any:1` sets `filter.any` and stays in `rest`, unless nothing else is left there, in which case `rest` is empty.
- `filterKey(filter)`, `matchLine(line, filter, todayISO)` (section 2.3; `from`/`to` are inclusive days against any of the line's dates; `box` equals).
- `cssFor(colours)` → the stylesheet text for `.cockpit-itag` and `.cockpit-itag--hash|at|plus|slash|other`, the one source for the panel, the editor and the viewer.
- `createIndex()` → `{ set(id, stamp, lines), drop(id), clear(), stampOf(id), linesOf(id), idsWithLines(), names(kind), patchBox(id, n, checked), generation, snapshot(), restore(snapshot) }`. `set` with an empty array records "read, nothing found". `names(kind)` is `[{ key, label, count }]`, the label in the casing first seen, nested parents included, cached per generation. `generation` rises only when lines actually change.

## 4. Settings and the profile field

Registered in settings.ts after the pin settings, all `public: true`, `section: 'section'`:

| key | type, default | notes |
|---|---|---|
| `inlineTags` | Bool, false | "Inline tags". Per device. The panel side reacts live (`onChange` → start or stop the index, `refreshInterfaces`); the description says the highlighting in notes takes effect after Joplin restarts. |
| `inlineTagRegex` | String, the default | Synced. Read through `compile`. |
| `inlineTagExcludeRegex` | String, the default | Synced. |
| `inlineTagColorHash`, `…At`, `…Plus`, `…Slash` | String, `"<background> <text>"` | Synced. Each value through `sanitizeColor`; a missing half takes the default. |

The six synced keys join `SYNCED_SETTING_KEYS` (settingsNote.js) and the settings-note description; the harness pins of that list are updated. Profile field `showInlineLines`, boolean, default false in `profileDefaults` (an absent field, and an older build that drops it, mean "as before"). Both profile editors carry it as a checkbox "Show dated inline tag lines on their days" in a fieldset "Inline tags" after "Checkboxes inside" (desktop `editorTemplate.ts` + `editorWebview.js`; mobile `EDITOR_FORM_HTML`, `EDITOR_CHECK_IDS`, populate and serialize), or every editor Save resets it.

## 5. The index driver `src/core/inlineTagIndex.ts`

What Tag Navigator does well is kept: a cheap pass decides what changed, bodies are read only for changed notes with bounded concurrency, one note is re-parsed after an edit. What it does badly is avoided: it re-reads every body not edited today on every pass, blocks startup, saves nothing, and re-fetches bodies on every search.

- Surface: `setupInlineTagIndex()`, `isInlineTagsEnabled()`, `inlineSyntax()`, `inlineIndex()`, `inlineIndexGeneration()`, `inlineIndexPending()` (candidates not read yet), `offerBody(id, stamp, body)`, `noteBodyWritten(id, body)`.
- Candidates are the note store's records (`id`, `user_updated_time`) outside excluded notebooks; a note needs reading when the index holds no stamp for it or another stamp. No listing walk of its own while the store serves; if the store is unavailable for the session, one walk with the store's own walker at start and after each completed sync.
- A pass starts 2 s after the store is ready (and after `built` / `rebuilt` bursts, a completed sync, an exclusion change, a syntax change), reads bodies 20 at a time (`bodyFetchChunk`, the measured value), yields to the event loop between chunks, never overlaps itself, and stops when the setting goes off or the syntax key changes. Bodies are parsed and dropped; only tagged lines are kept. A body whose note reports `encryption_applied` is not recorded, so the next pass tries again.
- The store's burst listener hands over `fetched` and `removed` ids: removed ids are dropped, fetched ids whose stamp moved are read (same chunking). An own body write calls `noteBodyWritten` so the list is right before the feed row arrives.
- One body, two readers: where the rings read a body (`attachCheckboxCounts`), the body is offered to the index, and a body the index reads also fills the `checkboxCounts` cache through one exported setter in joplin.ts, so neither side reads a note version twice.
- Desktop saves the index to `<dataDir>/inlineTags.v1.json` with noteStoreFile.ts's atomic write: `{ format: 1, pluginVersion, clientId, syntaxKey, notes: [[id, stamp, lines?], …] }`, debounced 5 s after changes and at the end of a pass. Restore needs the same format, plugin version, client id and syntax key; nothing else, because a restored entry is trusted only while its stamp equals the store's, and every other note is read. Mobile saves nothing and reads once per session.
- `inlineIndexGeneration()` joins `redrawStamp()` while the setting is on. A change that lands while the panel's view uses inline data (section 7) schedules a render through the existing store-render path; while a pass is running under such a view, at most one progress render per 2 s.
- Harness: cost pins in the style of 2.10 (off: zero `bodyFetch` beyond today's; on: every candidate body exactly once across the pass; a second pass reads nothing; a moved stamp re-reads one; a ring read feeds the index and the reverse; restore from a saved file reads only the changed notes; a syntax change reads all again), the encrypted-note retry, exclusion.

## 6. Search: owned terms, routing, narrowing, the dropdown

- On every commit panel.ts keeps the typed text as today (the field, `panelSearch`, the header baseline and the asterisk read it) and derives `parseQuery(typed, inlineSyntax(), isInlineTagsEnabled())`. **Everything that queries or routes reads `rest`**: `viewCriteria` in both fetches, `storeServedConsumers` (timer.ts), `isLocallyEvaluableView`, the outside-filters peek and the excluded-notebooks tier (no peek search when `rest` is empty), the title suggestions. A view whose typed text is only inline terms stays store-served. `filter` travels in `panelViewState` as `inlineFilter`.
- Narrowing happens in formats.ts after the fetch and the checkbox judgement and before any drawing cap, for to-dos and for notes: a row stays when the index holds a line of it that `matchLine` accepts (and decision 6). On the store path the note candidates are read by the id set of the index's matching notes, so a match outside the newest 1,000 is found; that read's cache key carries `filterKey` and the index generation. On the search path the fetched rows are narrowed. A local membership judgement (`noteMatchesView`) answers false for an id the index has not read.
- While `inlineIndexPending()` is above zero under a view that uses inline data, the list shows `<p class="notes-more-message" id="inlineTagScan">Reading inline tags in 1,234 notes…</p>`.
- The dropdown (panelWebview.js `tokenAtCaret`, `suggestionsFor`; searchTokens.js): new triggers only while the island says the feature is on (`cockpitSearchData.inlineTags = true`, absent otherwise). A word starting with `@`, `+` or `#` (optionally after `-`) opens the list of that kind's names, fetched with a two-way message `['inlineTagSuggestions', kind, partial]` as `title:` does (the host answers up to 200 `{ insert, label }` from `names(kind)`, label with its count). `box:` offers `0` (open) and `1` (done); `from:` and `to:` offer `today`, `tomorrow`, `yesterday`, `day+7`, `day-7`. Marks, the embedded filter, Ctrl+click, long press, Enter and Escape work as for `tag:`. `renderToken` writes a bare-prefix kind as prefix plus value, with no colon and no quotes; the duplicate skip recognises bare-prefix pieces; the insertion stays byte-pinned (only the fragment under the caret is replaced). The field's placeholder gains `@ + # from: to: box:` while the feature is on.
- Harness: `parseQuery` table tests; routing (a view with only inline terms reads no search and keeps the store path; `rest` reaches Joplin verbatim; off is byte-identical); narrowing on both paths; the dropdown pure rules in searchTokens. E2E `e2e/inline-tags-search.spec.ts`: typing `@` lists names, Ctrl+click two and apply, the list narrows; `from:`/`to:`; `box:0`.

## 7. Lines in the list

**Which lines are visible.** With an inline filter: the lines it matches (decision 6 applies unless `box:` is typed). Without one and with the button pressed: lines with a date, by decisions 5 and 6. Otherwise none. "The view uses inline data" means one of the first two holds.

**Where a line is drawn: always under a row of its note.**

- A line with a date belongs to that day's group (Interval: `horizonOf` of the day's last millisecond, so a past day is Overdue and today is Today; Date, Week, Month: that day). If the note already has a row in that group (a to-do due there, a note slotted there by 2.11), the line hangs under it. Otherwise a **carrier** row is added to the group: 2.11's slot machinery with the day's last millisecond as the pseudo-due (`noteSlots.js`, `withNoteGroups`, `placeNoteRows`, the Month `-note` dot, `renderWeekNoteCard`), drawn with the note-row markup plus the class `-carrier`, for notes and to-dos alike; a to-do carrier carries `data-is-todo="1"` so its context menu is the to-do's. A to-do carrier's circle is the to-do's own tick circle (`input.todo-checkbox`, as `renderTodoRowHtml` draws it): a left click ticks the to-do, a right click opens its due date, and a completed to-do's carrier is drawn completed - the owner, on the first build that gave it a note's dead ring: "It is impossible now to press left or right in the todo circle." A carrier is selectable like a note row and never draggable, so the twice-drawn rules of 2.11 cover it and no drag rule changes. One note with lines on three days is drawn on three days.
- A line without a date (possible only under a filter) hangs under the note's first ordinary row. A note with no ordinary row gets a carrier in the Notes section, which then exists even when the profile hides notes and lists only carriers.
- Under a filter an ordinary row that would host no line is not drawn; the note appears where its lines are. Basic format has no days: every line is treated as undated.
- Lines never hang under a Pinned copy, a peek row or the revealed pin.

**Markup** (the host draws it; no `data-todo-id` / `data-note-id` and no `.todo` class on any of it, so selection, drag, the long press, the touch index and `markPinnedRows` never see it):

```html
<div class="inline-lines" data-line-note="NOTEID">
    <div class="inline-line[ -done]" data-line="N" onclick="onInlineLineClicked(event, 'NOTEID', N)"[ title="full text"]>
        <input type="checkbox" class="inline-line-box"[ checked] onclick="event.stopPropagation()" onchange="onInlineLineChecked('NOTEID', N, this.checked)">
        <span class="inline-line-text">plain text <span class="cockpit-itag cockpit-itag--at">@Slava</span> …</span>
    </div>
</div>
```

The box is drawn only when the line has one. The container is a sibling right after its host row; `capFooterFollows` and the between-drop neighbour walk step over `.inline-lines`, and a drop over a lines block resolves as "after the row above". Lines under one row are sorted alphabetically by their text (`localeCompare`, base sensitivity, numeric). At most 50 lines under one row ("…and N more lines") and 1,500 per render ("Showing the first 1,500 tagged lines. Narrow the search to see the rest."). Lines are not counted as rows by the draw budget; carriers count as note slots do.

**Look** (panel.css): the block starts at the row title's left edge, no notebook name, the text wraps up to three lines (`-webkit-line-clamp`), slightly dimmer than a row title; the box is a small rounded SQUARE in the theme's blue (define `--cockpit-inline-box-color`, resolving to a blue in every preset and in Match Joplin), filled with a tick when done; `-done` lines are dimmed. Tags are chips from `cssFor`, emitted by `buildThemeCss` in every theme mode, so the user's Custom CSS still wins. Mobile: a larger tap target for the box, no hover title.

The empty-view decision counts carriers and lines as content. The overview markdown, the peeks and the Pinned section are unchanged.

Harness: placement tables (a to-do due the same day hosts the line; another day gets a carrier; three dates, three days; undated under the first ordinary row; Notes-section carrier with notes hidden; Basic), decisions 5 and 6, sorting, the two caps, off byte-identical, the between-drop and cap-footer walks with a lines block between rows, selection and Shift ranges unaffected. E2E `e2e/inline-tags.spec.ts`: dated lines under Overdue and Today with the button pressed and gone when released; `@name` typed draws the lines under their rows; a line of a hidden-notes profile brings its note; tick and click (section 9).

## 8. The header button

One toggle, the FIFTH button inside `<div id="quickFilters">`, after the four, drawn only while `inlineTags` is on; with the setting off the group is its four buttons, byte for byte as in 2.11.1. The first build drew it in a pill of its own beside the group; the owner, trying it: "Better to combine these buttons in one row, like it done with first 4 buttons. And the same size for all 5 buttons." So it is the group's own `.quick-filter` markup - the same width, height, glyph size, hairline, pressed and released look, hover and focus - while its state stays its own (not a `QUICK_FILTERS` entry, which the checkbox logic iterates):

```html
<button type="button" class="quick-filter" data-filter="inlineLines" aria-pressed="true|false"
    aria-label="Dated inline tag lines" title="Dated inline tag lines: shown&#10;Click to hide them"
    onclick="onInlineLinesToggled()">${icons["inlineTag"]}</button>
```

The icon is a hash sign, one path, 2-unit strokes. The press posts `['inlineLinesToggled']`; the host flips the session value, zeroes the scroll and runs `refreshPanelFastThenFill()`. The value is header state exactly as a quick filter is: applied from `showInlineLines` by `applyProfileHeaderState`, in `headerBaseline`, compared by `headerDiffersFromProfile` (only while the setting is on), written by "Save view into", seeded by `profileSeedFromCurrentView`, carried in `panelViewState`.

## 9. Actions on a line

**Click → the note at that line.** The webview posts `['inlineLineClicked', id, n]`; the host takes the line's text from the index, runs `openNote` as a row click does, then (desktop) `editor.execCommand` with `{ name: 'cockpitShowLine', args: [{ noteId, line, text }] }`, retried a few times at 300 ms while the command throws because no editor is mounted yet. The content script's command waits (its own short retry, 3 s at most) until the editor's `noteIdFacet` is that note, finds the line with `locate` (so a line that moved is still found), puts the cursor at its start, scrolls it to the centre and flashes it for about a second with a line decoration. It never selects the text, so a stray key cannot replace the line. No fixed sleep.

**Tick → the box in the note.** The webview posts `['inlineLineChecked', id, n, checked]`; the operation is "set to this state", never "toggle", so a repeat is harmless.

1. Desktop, when the note is the one in the editor: `editor.execCommand` `cockpitSetLineBox` with `{ noteId, line, text, checked, requestId }`. The script checks the note id, `locate`s the line, replaces the one box character in a transaction (undo and unsaved typing survive, Joplin saves as for any edit) and answers through `context.postMessage({ type: 'lineBoxSet', requestId, ok })`, which the host awaits for 1.5 s. On ok the host calls `patchBox` and repaints; the feed brings the saved note.
2. Otherwise, or when step 1 gives no ok: read the body fresh, `locate`, `setBox`, one bracketed PUT of the body, `noteBodyWritten`, repaint through `showOwnWrite`. When the line cannot be found any more, nothing is written, the note is re-read into the index, the list repaints and a `panelToast` says "That line has changed in the note".

Harness: the data path (the PUT carries exactly one changed character; a moved line is found; a vanished line writes nothing; a failed PUT repaints and toasts). E2E, in `e2e/inline-tags.spec.ts` and `e2e/inline-tags-editor.spec.ts`: a tick with the note closed changes the body; a tick with the note open in the Markdown editor changes the editor text and Ctrl+Z restores it; a click puts the editor's active line on the clicked text.

## 10. Highlighting in notes

Both scripts are registered at startup only when `inlineTags` is on (Joplin cannot unregister a content script), on desktop and mobile, each with its `onMessage` handler registered before it.

- `src/contentScripts/inlineTagsEditor.ts`, `CodeMirrorPlugin` `cockpit-inline-tags-editor`, CodeMirror 6 only: a `ViewPlugin` whose decorations cover the visible ranges only (Tag Navigator's `MatchDecorator` approach with its `NonEmptyRegExp` guard), skipping syntax-tree nodes whose name contains `Code` or `Comment` and the front-matter block, applying the exclude regex on the lowercased tag. It asks the host for `{ regex, exclude, css }` on mount and again on the command `cockpitInlineTagsRefresh`, which the host runs when one of the six settings changes; the CSS goes into one `<style id="cockpit-inline-tags">` in `editor.dom.ownerDocument`, so separate note windows get it. It also registers the two commands of section 9.
- `src/contentScripts/inlineTagsViewer.ts`, `MarkdownItPlugin` `cockpit-inline-tags-viewer`: a core rule after `inline` that wraps matches in text tokens outside inline code, math and code containers; settings through `pluginOptions.settingValue`; the stylesheet as one style token per render. **Gate: a note opened in the Rich Text editor, changed by one character and saved must contain no `<span` and no `<style` from Cockpit.** If that cannot be made to hold, the viewer script is not shipped and the report says so.
- plugin.config.json lists both; webpack.config.js gets `externals` for `@codemirror/view`, `@codemirror/state`, `@codemirror/language` on the extra-script build only.
- E2E `e2e/inline-tags-editor.spec.ts`: chips in the editor and in the viewer, none inside a fenced block or inline code, the excluded `#123` plain, the Rich Text round trip, a colour setting change reaching the editor without a restart.

## 11. Verification and records

- Each agent: its harness checks, the whole harness once before reporting (the summary line), its e2e spec alone under the RAM rule of section 0.
- The manager, on the merged head of each round: `npm run dist`, the harness, the round's specs one after another. Before a release: the whole suite, `quick-filters`, `search-commit`, `notes-on-dates`, `profiles`, `multi-drag`, `mobile-drag` being the ones this change can reach.
- One reviewer reads the index driver, the body write, the search routing and the drag walks; the rest of the UI gets a short look.
- Perf, if RAM allows (`COCKPIT_PERF=1`, the 20,000-note template): the first pass's duration and body count, heap before and after, first paint with the setting on against off. Not run means not verified, and the commit says so.
- README: a section "Inline tags" and the settings table; DEVLOG: the entry of the day; the release step bumps the four version fields and the harness pin.

## 12. The work split

All branches start from `inline-tags` (cut from main at 701fb19); nothing reaches main, GitHub or npm without the owner's word.

1. **Foundation** (alone): section 3 whole, with its harness tables; section 4's settings, getters, synced keys and `profileDefaults` field (not the editors); `src/core/inlineTagIndex.ts` as a skeleton exporting section 5's surface over a real `createIndex()` with no I/O.
2. In parallel, from the foundation commit:
   - **Index**: section 5 (inlineTagIndex.ts, noteStoreFile.ts, the two hooks in joplin.ts, timer.ts's stamp and listener, index.ts).
   - **Editor**: sections 9 (host side in a new `src/core/inlineLineActions.ts`, both commands) and 10 (content scripts, webpack, plugin.config.json, registration in a new `src/ui/inlineTags/inlineTagsScripts.ts`, index.ts).
   - **Search**: section 6 (panel.ts search and routing, timer.ts:352, formats.ts narrowing, joplin.ts id-set read, searchTokens.js, the search part of panelWebview.js).
3. **List** (alone, from the merge of the three): sections 7 and 8, the profile editors of section 4, the webview handlers of section 9, README and DEVLOG.
4. Review, fixes by the authors, the manager's proof.

## 13. Reference

- Maps of today's code, with file:line: `/tmp/claude-1000/-home-mrsir--claude-spares-spare-Wl8N0C/10d8f5dc-132c-47d1-b611-59e0fe8caadb/scratchpad/scout-data-search.md` (search routing, the body scan, the note store, the dropdown) and `…/scratchpad/scout-render-profiles.md` (formats, header, profiles, settings, actions, tests).
- Tag Navigator: findings in `…/scratchpad/scout-tag-navigator.md`, source clone in `…/scratchpad/tagnav-src` (read only; never run anything from it).

## 14. Not in 2.12

Tag inheritance, tag values, relative date tags, extra task states, a tag-tree navigation panel, saved queries inside notes, bulk tag rename, inline terms in a profile's search criteria, the jump to a line on mobile and in the Rich Text editor, persisting the index on mobile.
