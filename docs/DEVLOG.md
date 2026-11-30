# Development log

Dated release narratives and process notes, moved out of the main Joplin note (which keeps only durable rules). Newest last. User-facing changelogs live in GitHub Releases.

## 2026-08-15 — v1.7.5: first publication

CI ("Tests": stubbed harness + real-app Playwright E2E, inherited from the Agenda fork) went green for the first time — both suites were stale Agenda-era code. E2E runs a real Joplin AppImage under Xvfb (~5 min), traces upload on failure. First npm publish was done locally with web auth (`npm login --auth-type=web` → `npm publish`); the Joplin registry crawler ingests `joplin-plugin-*` packages automatically — no PR needed. Trusted publishing (OIDC) was configured afterwards and replaced local publishing entirely from 1.7.6 on.

## 2026-08-15..16 — v1.7.6–1.7.8: theme fixes (Codex)

Light-theme contrast (scheme-1 text on scheme-2 background, ~1.01:1) fixed by pairing `--cockpit-color2` with the sidebar background across all presets; 1.7.7/1.7.8 restored the muted Dark styling for explicit-preset and Match-Joplin paths (webview-side dark-appearance probe on raw `--joplin-*` variables — `--joplin-appearance` is filtered out of plugin webviews). npm OIDC trusted publishing configured (owner pmslava / repo joplin-plugin-cockpit / workflow publish.yml / environment npm) and proven. Local xvfb E2E became possible (`xorg-server-xvfb` installed).

## 2026-08-19 — v1.8.0: speed rework + outside-filters peek

Merged three lines (Codex theme work + speed rework + peek), commit c1e4d9f:

- Performance: optimistic layer (`src/core/optimistic.ts` — completion overrides global by id; item overlay scoped by viewKey = profileID+notebookFilter, never applied cross-view or to overview markdown), desktop fast no-body first paint + background viewport-first ring fill, generation token against stale renders, refresh lanes (profile switch = no cascade; note change = one bounded reconcile with early cancel; overview regen debounced ~10s; sync = fast renders only), ~3s folder poll (id/title/parent_id signature), single idempotent toggle PUT with a ms timestamp (fixed a boolean-write bug).
- "Results outside current filters" peek: committed search + zero rendered rows → one unfiltered search, 15 rows, non-draggable/non-selectable, notes-as-notes, respects excluded notebooks.
- "Excluded notebooks" setting: visible names field + hidden id-list (public:false) as source of truth — rename-safe; server-side `-notebook:"Title"` clauses (title-matched; omitted on collision with a kept notebook) + client-side recursive id filter as authority.
- Search commits on Enter and on suggestion pick (Electron never fires `search`/`change` on Enter in the panel webview — explicit keydown commit).
- Suite: 82 harness checks + 34 Playwright tests.

Process: verification checks stay; token-heavy audit/test phases can be routed to Codex via a self-contained brief, with claims cheaply verified after. Reviewer/verifier agents report plain text, never structured-output schemas.

## 2026-08-20 — v1.9.2: the first batched release

Eight items shipped as one release (intermediate 1.8.1–1.9.1 existed only locally):

- Row-click dead zones fixed (any click on a row opens the note).
- Optimistic-insert re-validation (a profile edit can no longer briefly show now-hidden items).
- Alarm picker rework: two quick-button rows (Today/Tomorrow/Weekends/Next Monday + accumulating +hour/+day/+week/+month(day)/+month(date)); multi-select PLAN+MODE model (respect-own-schedules default vs same-for-all), explanation line, per-todo application with dues re-read fresh at OK. Never `String()`-coerce a postMessage payload that may be an object — "[object Object]" silently became the anchor plan on mobile.
- Alarm dialog layout: buttons above calendar, time columns flush with the calendar bottom (grid height fully pinned: nav 30+4 + weekday 22 + 6×28 = 224 = min-height, equation pinned by an algebraic harness check), explanation row above the footer.
- Plain to-do discs: dark rim via `--cockpit-plain-disc-rim`; the ring renders only when checkboxes exist (`.-plain` strips it deliberately).
- Drag: between-row drops schedule in between (`src/core/between.js` — free-day midpoint at day-start / nearest-:00 / minute midpoint; multi drops divide the interval into equal shares; works in Overdue via null-groupDate bounds); heading drops keep each to-do's own time; "Day start time" setting (default 09:00). Multi-drag lesson: mousedown on an already-selected row must preserve the selection (collapse belongs to click).
- Search: last-resort "Results in excluded notebooks" tier (only when the regular peek is empty; short-circuits when nothing is excluded); "no matches anywhere" now truthful.
- Selection crossing: text selection from the note editor keeps extending over the panel (panel iframe made pointer-transparent during foreign drags, with always-restore paths).

Suite: 194 harness checks + 45 Playwright tests. Process notes: parallel branches in separate worktrees merged cleanly (versions assigned only at merge); subagents repeatedly stalled after yielding to a background E2E run — the manager finishes gate-and-commit itself (`pgrep e2e-cache` + `git status`, re-run the gate, commit); a few subagent launches returned system-prompt junk with 0 tool calls (~30k tokens, worst near usage-cap boundaries) — a fail-fast gate requiring a NEW commit hash in the report makes these cost seconds.

## 2026-08-21 — v1.9.3: optional toolbar button

- `showToolbarButton` Bool setting (default on) gates the note-toolbar "Toggle Cockpit Panel" button in `setupToolbar()`; a Tools › Cockpit command flips it with a restart warning. The plugin API cannot add/remove/re-icon a toolbar button at runtime (`toolbarButtons` exposes only `create()`; `iconName` is fixed at registration) — startup-gated, restart to apply.
- Settings-section icon: `fas fa-tachometer-alt`.

Process notes: the session initially went off-procedure (manual `npm version`, hand-pushed tag, `workflow_dispatch`) because the release-procedure memory wasn't loaded — re-confirmed: the four-field bump must include the harness version-pin test (CI failed the publish until fixed); every `gh` call needs `--repo pmslava/joplin-plugin-cockpit` (it defaults to the upstream Agenda remote); no manual tags — `gh release create --target main` makes the tag. Infra: GitHub runners warn Node 20 actions are deprecated; publish.yml pins Node 20 for the sqlite3 build — a runtime bump will eventually be needed.

## 2026-08-21 — two desktop collapses under E2E load: resource discipline

The laptop's XFCE desktop collapsed twice during heavy Claude work. #1 (20:41): /tmp (a 7.7G tmpfs, shared with the live desktop) hit 100% — stale Claude session scratchpads plus the real desktop Joplin running in AppImage extract-and-run fallback — so glycin's sandboxed PNG decode failed and a libwnck `g_assert` killed all five XFCE wnck processes at once. #2 (22:55): available RAM fell below earlyoom's 10% floor (the real desktop Joplin GPU-process respawn storm + librewolf + two Claude sessions + Claude Desktop on 16GB), earlyoom SIGKILLed the user dbus-broker, and the session collapsed. Neither was caused by the E2E harness.

Verified ground truth about the plugin E2E harness: it is already headless (`test:e2e` wraps Playwright in `xvfb-run -a`, an auto-numbered virtual display — never `:0`), serial within a run (`workers:1`), extracts the AppImage to in-repo `.e2e-cache/squashfs-root`, and keeps profiles in `e2e/.profiles` — it writes nothing to /tmp. The `/tmp/appimage_extracted_*` Joplin seen during incident #1 was the **real desktop app** in extract-and-run fallback, not a test instance. The harness's real gaps: teardown only runs in `afterAll`, so a SIGKILLed run leaks the Joplin process tree, the Xvfb server, `/tmp/.X*-lock` files, and profile dirs (leaked Xvfb `:99`/`:101`/`:102` were found); and there is no cross-run lock (cockpit + ridgeline + worktrees can each start their own run).

New E2E resource discipline (condensed): ONE run machine-wide — `pgrep -f e2e-cache` must be empty before starting (covers cockpit + ridgeline + all worktrees); RAM gate — check `free -h`, don't launch Joplin instances under ~4G available; /tmp hygiene — point bulk scratch (`TMPDIR`) at disk, clean session scratch, never approach 100%; reap orphans after any killed/crashed run (stray `.e2e-cache` Joplin procs, leftover `Xvfb`, stale `/tmp/.X*-lock`, `e2e/.profiles/profile-*`); always launch via `npm run test:e2e` (a bare `npx playwright test` inherits the live `:0`). Code-hardening TODO (both repos, lockstep — ridgeline forked cockpit's harness): pre-run orphan sweep + cross-run lockfile in `setup-e2e.sh`, signal-handler teardown in `e2e/launch.ts`.

## 2026-08-24 — v1.9.8: multi-select in the search token dropdowns

The `tag:` / `notebook:` / `title:` autocomplete became an Evernote-style multi-select.

- **The list**: ~15 visible rows then scroll (capped by the panel height, the `#notebookMenu` `min(66vh, calc(...))` precedent with a larger offset — it hangs off the third control row), an embedded filter box pinned at the top and a muted hint line pinned at the bottom, with only the rows scrolling between them. Candidate caps raised 8 → 200 (tag/notebook, from the embedded island) and 10 → 50 (`title:`, `titleSuggestionLimit` — a bigger page, still one `data.get`). The narrowing is now shared with the notebook menu's filter (`applyMenuFilter`), whose match rule is the pure `SearchTokens.matchesFilter`.
- **Marking**: Ctrl/Cmd+click on desktop; on touch a 500 ms long press marks the first row and enters selection mode, after which a plain tap toggles. Marks are held **by value**, not by row index, so they survive re-filtering and the list being rebuilt on every keystroke. An apply button (enter arrow) appears beside the filter box whenever ≥1 mark exists and doubles as the selection-mode indicator. Escape unwinds one step at a time — marks, then filter text, then the list — swallowed at every step, so the dropdown still wins Escape ahead of the 1.9.7 bare-Escape selection collapse.
- **Insertion is a pure text helper** (`src/ui/panel/searchTokens.js`, `window.SearchTokens`, UMD like `editorNote.js`/`noteMenu.js`). `buildTokenInsertion(query, token, values)` replaces ONLY the incomplete token span and returns everything either side byte-identical: other tokens, free text, `any:1` and negations all survive. Quoting, the duplicate skip (whole-term, case-insensitive, quoted/unquoted normalised, **quote-aware** — the query is split the way Joplin reads it, so `tag:work` sitting inside the phrase `"foo tag:work"` is not a term and cannot silently suppress the insertion; an unterminated quote is read conservatively, never suppressing — and `-tag:x` is deliberately *not* the same term as `tag:x`) and the spacing live there, exercised by behavioural tests rather than pattern-matched. Single pick and multi apply share the one path, and the single-value output is pinned byte-for-byte against the pre-multi-select result — including the double space a mid-query apply leaves, which is what "never rewrite the text after the fragment" actually means — with **two deliberate divergences**, both found by fuzzing and both pinned as tests: a value that is empty once its quotes are stripped now leaves nothing instead of the old litter `tag: `, and a value already in the query is skipped instead of duplicated.
- **Three blocking bugs the design walked into**, all only observable in a real browser and all covered by the extended `search-commit.spec.ts`: (1) the capturing click-closer counted the list as "outside" any `.dropdown` and shut it on the click following a marking Ctrl+mousedown; (2) the field's blur handler tore the list down the moment focus moved into its own filter box (and on mobile would have released the host refresh hold — a full webview reload); (3) **the browser's own `change` event committed the search** when focus left the field for the filter box — the field commits on `change`, so merely reaching for the box ran the user's half-typed query and its re-render landed mid-interaction. Fixed by naming `#searchSuggestions` in the click-closer's selector, by treating the field plus the open list as ONE focus region, and by routing `change`/`search` through `onSearchFieldChanged`, which drops exactly the blur that moves focus into the list (the clear button, which fires `search` while the field still holds focus, still commits). Bugs 1 and 3 were both found by the E2E run, not by review — the list only gained focusable controls with multi-select, so neither could exist before.
- **Adversarial review then found three more in the same focus machinery**, all now fixed. (a) The bug-3 fix worked for the mouse only: `change` fires BEFORE the browser assigns focus, so an inline `activeElement` test is dead code and **Tab** — the filter box is literally the field's next tab stop — still committed. The commit is now **deferred one tick** and decided on where focus actually landed, which makes mouse, Tab and programmatic `focus()` behave alike. (b) That suppression must not be a drop: the field blurs exactly once, so a suppressed commit would strand the typed query uncommitted *and* `leaveSearchField` would null the draft and wipe it. A suppressed commit is therefore held **pending** and flushed by `leaveSearchField` when focus finally leaves the region — deferred, never lost, and superseded by any explicit commit so it can never fire twice. (c) Clicking back into the search field ran the capture click-closer and destroyed the marks; Escape already hands the caret back with the list open, so the mouse now gets the same move (`closeAllDropdowns({ keepSuggestions: true })` for a click in `#searchRow` while the list is open — the other menus still close).
- **Marks survive the no-matches state**: typing one character past the last match used to null them irreversibly, since the marked values are no longer on screen to re-mark. They are now kept across that empty state while the token kind is unchanged, so a backspace brings them back; every other close (blur, commit, Escape, a re-render, the token going away) still drops them.
- **Mobile**: the pick moved from `pointerdown` to `pointerup` — a long press *begins* with a pointerdown, and `preventDefault`ing a touch pointerdown also stops the now-scrolling list from scrolling. Nothing is prevented, so the tap drops focus to `<body>` with a null blur `relatedTarget`; a short-lived press-inside flag tells that apart from the user leaving and hands the caret straight back. Device-check only (MOBILE.md steps 10, 10a–10f).
- **Deliberately NOT routed through `dialogGuard`/the overlay descriptor** (the plan's Option A, Slava's call): the mobile search-focus hold already blocks every Cockpit `setHtml` while the field is focused, so the guard would be redundant — and the list opens and closes on every keystroke, so bracketing it is a leak hazard an overlay's two call sites do not have. A host-initiated renderer kill therefore loses the marks, exactly as it already loses the uncommitted query text; documented as an accepted gap, with a `{ draft, caret, marks }` descriptor on its own channel sketched as the follow-up.
- **Reconcile mitigation**: a background re-render used to close the list outright. An in-progress multi-select now rides across the render and the list re-opens from the restored draft, so a sync landing cannot silently destroy a half-built ten-tag selection.
- **Icon**: the "New to-do" glyph changed from the note icon's document sheet with a checkmark (which read as "note") to a ring with a checkmark inside, matching the panel's own glyph language where circles mean to-dos. The note icon is untouched; the harness pin flipped from "the pair shares one sheet" to "only the note carries the sheet".

Measured: rebuilding the list plus a forced layout costs ~5.2 ms at 200 rows (~0.6 ms at the old 8, ~26 µs/row, linear), so a keystroke stays well inside a frame even on a vault with 200 matching tags; the filter pass over 200 rows is ~0.17 ms. The build loop is two elements and one dataset write per row with ONE delegated listener for the whole list — no per-row listener, no layout read.

Suite: 250 harness checks + 56 Playwright tests (55 run, 1 opt-in showcase skipped).

Process note: an E2E run killed by a foreground timeout leaks the Joplin process tree exactly as documented — reaped by hand (`.e2e-cache` tree, profiles, lock) and re-run in the background instead. Run E2E backgrounded and poll; do not wrap it in `timeout`.

## 2026-08-24 — v1.9.9: two Pixel bugs — the mobile long press, and clearing the search

Slava's Pixel found the one thing the desktop suite and the synthetic-mobile probes could not: a short
tap on a suggestion row picked correctly, but a **tap-and-hold closed the whole list**, leaving only the
typed `tag:` fragment in the field — no mark, no selection mode.

**The diagnosis is a diff, and it was in the CSS, not the JS.** The suggestion-row press tracker was
already a faithful copy of the shipped to-do-row long-press adapter. What it had not copied was that
adapter's *stylesheet*: `.cockpit-mobile .todo` carries `-webkit-touch-callout: none` +
`user-select: none` precisely "so a long press synthesises the context menu instead of selecting text or
raising the system callout". The suggestion rows carried neither, so on Android the native long press won
— it began a text selection on the row's label, which takes the pointer (the resulting `pointercancel`
abandoned the 500 ms hold, so no mark could ever be made) and blurred the search field. The blur then ran
`leaveSearchField`, hiding the list and posting `searchFocusChanged(false)`, which released the host's
refresh hold — exactly the reported "the window closes and only `tag:` is left".

A second, independent defect made the blur fatal rather than survivable: the press-inside flag that tells
a press-caused blur from a real departure was cleared **one tick after the press began**. That is enough
for a tap, whose blur lands immediately, but a hold keeps the finger down for half a second, so every
blur Android raised during the hold read as the user leaving.

Fixes, all mirroring the proven adapter rather than inventing new mechanics:

- The same three-property suppression on `#searchSuggestions .dropdown-item` / `.dropdown-label`,
  mobile-gated exactly like the to-do rule, plus `touch-action: pan-y` — which keeps the list scrolling
  vertically (it is 15 rows and more) while giving up every other native gesture. Deliberately *not* a
  blanket `preventDefault` on the touch pointerdown, which would suppress the gesture and the scroll.
- The press listeners moved from the list element to **document-level capture**, like the to-do adapter:
  capture cannot be stopped on the way up, and one registration survives the list being rebuilt on every
  keystroke.
- `contextmenu` inside the list suppressed on mobile (belt to the CSS braces); desktop right-click
  untouched.
- The press-inside flag now covers the **whole press**, released a tick after `pointerup`/`pointercancel`
  instead of a tick after `pointerdown`. Still tied strictly to the press, so an unrelated blur with no
  finger down is still read as a genuine departure.

Nothing outside `.cockpit-mobile` / `IS_MOBILE` changed, so desktop is byte-identical; the desktop
`search-commit` spec was re-run as sanity rather than the full suite.

### Second Pixel report: clearing the search did not reset the panel

Emptying the field left the panel filtered until the user pressed Enter on an empty field — non-obvious on
desktop, impossible on mobile. Diagnosed empirically against the harness before touching anything, and the
host turned out to be innocent: an empty committed query already restores the unfiltered view on both
platforms. Two other layers were broken.

- **The webview never committed.** `input` is the only event a backspace or a cut fires; `change` waits for a
  blur and `search` for the ×. So the input path updated the draft and nothing else. Fixed with an explicit
  programmatic commit when the value is observed empty — not another event dependency. "Still filtered?" is
  read from `input.defaultValue`, the server-rendered value *attribute*, which the user's editing never
  touches, so the check needs no new state mirroring the host. It routes through `onSearchFilterChanged`,
  which clears any commit held pending by the deferred-commit machinery, so a later blur cannot commit the
  same reset twice.
- **Mobile swallowed the render.** `refreshPanelData` returns early while `mobile && searchFocused`, so even a
  correct empty commit produced *no* render until blur (measured: `renders=0`, the rendered value still the
  old query). The reset now carries `renderNow` as `message[2]`, which the host turns into a one-render
  exemption from that hold — the hold itself stays armed, so ordinary commits while typing are still held
  (measured: still 0). A mobile render is a full webview reload, so the keyboard closes as a consequence;
  Cockpit neither blurs the field nor dismisses it.

On Android the × (`::-webkit-search-cancel-button`) is not rendered at all, so backspace-to-empty was the only
clear path on that platform — and it did nothing. The desktop × already worked and still does; its e2e test
now asserts the full list returns rather than merely that a commit fired.

Suite: 255 harness checks + 57 Playwright tests (56 run, 1 opt-in showcase skipped).

Process note: the device is the only oracle for touch. Two rounds of desktop E2E, a fuzzed pure module and
an adversarial review all passed over a bug that a single hold on a real Pixel exposed in seconds — and
the fix was a stylesheet the JS review had no reason to look at. When porting an interaction, diff the CSS
of the proven path too, not just its code.

## 2026-08-24 — v1.9.10: any:1 restored, and the third go at the mobile long press

### any:1 showed everything (desktop and mobile)

`tag:a tag:b tag:c any:1` listed notes with none of those tags. Diagnosed by logging the query Cockpit
actually sends before blaming anyone: `type:todo    tag:showcase tag:blog tag:main any:1`. Cockpit builds
its searches by concatenating its OWN narrowing onto the user's criteria — `type:todo`, `iscompleted:0`,
`due:19700201`, the excluded-notebook clauses — and Joplin's `any:1` ORs every term in the string. So each
of Cockpit's constraints became an alternative, and `type:todo` alone matches every to-do: the filter
collapsed entirely. Layer (b) of the three hypotheses; the search API and any client-side parser were
innocent.

Fixed where it broke: when the criteria carry a whole-token `any:1`, the user's string is sent **verbatim**
and Cockpit's narrowing is applied to the results instead (`applyTodoNarrowing` / `applyNoteNarrowing`), so
it stays a constraint whatever the user's terms do. Without `any:1` the query is byte-identical to before,
so the common path is untouched. `notebook:` is deliberately left in the query — Joplin keeps notebook scope
as AND even under any:1 — and the excluded-notebook ids were always the client-side authority, so dropping
their clauses costs only a wider first page. Detection errs towards the client-side path, which returns the
same rows: the safe direction to be wrong in.

The harness stub had to learn the shape too: an any:1 search is type-less, which the stub previously read as
the outside-results peek. E2E proof has teeth — with the fix disabled the third to-do reappears.

### The mobile long press, round three

Two device rounds had already failed. The decisive local check this time was what the PROVEN to-do-row
adapter does, and it falsified the working hypothesis: it does **not** `preventDefault()` on pointerdown —
but it **does** swallow the synthetic click the browser fires after a touch gesture, and this list never
did. That click lands wherever the gesture ended; a click outside the list runs `closeAllDropdowns`, which
removes the list while leaving the typed text in the field — precisely the reported "the window closes and
bare `tag:` remains". Both halves are now fixed: the click is swallowed (mobile, capture phase), and the
touch `pointerdown` on a row cancels its default action, which stops the focus change and the native
selection at source rather than suppressing and restoring them. The earlier round had left that default in
place on the belief that cancelling it blocks panning; that is wrong — panning is governed by `touch-action`
(still `pan-y`) and by `touchstart`/`touchmove`.

And because guessing has now cost two device sessions, 1.9.10 ships a diagnostic: a default-off, mobile-only
"Gesture trace" setting that replaces the suggestion list's hint line with the last few gesture events —
including WHY the list closed (`list-closed:field-left`, `:menus-closed`, `:commit`, `:escape`, …). If the
next device round fails, the trace can be read back instead of theorised about.

Review round on the delta found both mobile deltas carried a one-line defect that defeated its own purpose,
each measured with real touch emulation (CDP `Input.dispatchTouchEvent`) rather than reasoned about:

- **The click-swallower arm leaked.** It was set on pointerdown and cleared *only* by the swallower consuming
  a click — but a press cancelled by a scroll produces no synthetic click at all, so the arm survived and the
  next click *anywhere* (the listener is on the document) was eaten. Repro: long-press to mark, scroll, tap
  Apply, nothing happens until a second tap. Now released a tick after the gesture ends, however it ends —
  and the swallow is scoped to clicks landing OUTSIDE the list, which makes it deterministic instead of a race
  with that release: a click inside the list is already safe, and is usually a control the user meant to press.
- **The gesture trace was dead code.** The flag reached the data island but `readSearchData()` never returned
  it, so `gestureTraceEnabled()` read `undefined` and the diagnostic never ran. Surfaced, and now read once per
  render into a cached boolean rather than JSON-parsing the island on every traced pointer event, which is what
  makes "costs nothing when off" true. The harness now drives the real reader against a real island, so a
  missing property fails here instead of on a device.

Also: the any-mode cache key is self-describing (it carries the narrowing state it applied, since an any:1
query no longer encodes it), and the e2e union test asserts the exact row count, not just membership.

Suite: 262 harness checks + 58 Playwright tests (57 run, 1 opt-in showcase skipped).

Process note: two multi-edit scripts aborted midway on a bad assertion and silently discarded *all* their
edits — including one I had reported as applied. That is how the dead-code trace shipped. Write edits
per-item, and verify the file afterwards rather than trusting the script exited.

Process note: three of the four assertion failures this round were my own test premises, not product bugs —
twice a regex matched the word `preventDefault` inside the comment explaining its absence. Pin behaviour by
matching the CALL, never the word.

## 2026-08-24 — v1.9.11: committed searches actually filter on mobile

Pixel round 3: long-press multi-select works, desktop is good, but committing a search — `tag:`,
`notebook:`, `title:`, by pick, apply button or Enter — left the list unfiltered. Slava saw the filtered
view flash twice: once on pressing the ×, once on reopening the panel.

**Diagnosed against the harness before changing anything**, and the whole picture came out of three
measured sequences.

- **The primary bug**: a commit with the field focused rendered **0 times**. `refreshPanelData`
  early-returns while `mobile && searchFocused`, and every commit path deliberately keeps the field
  focused so the soft keyboard stays up. The commit landed host-side — `searchFilter` was set — and the
  paint was swallowed. Hence "it behaves like search doesn't implement at all".
- **The × flash, explained**: pressing × blurs the field / closes the keyboard, which posts
  `searchFocusChanged(false)`; the host then runs the refresh it had been *holding*, and that paints the
  filtered view — the flash. The empty-field auto-reset immediately commits `""` (with `renderNow`) and
  paints the unfiltered view over it. Measured as renders 0 → 1 (`value="tag:foo"`) → 1 (`value=""`).
  Nothing was actively reverting: it was the held render finally landing, then the user's own × .
- **The reopen flash**: measured, and **no path commits `""` the user did not ask for**. A fresh webview
  bootstrap (`dialogGuardReset`) renders nothing by itself and leaves the committed filter intact, as does
  a following refresh. The observation is the same hold mechanism — a held render landing on reopen, over
  a document served from before the commit. Proven absent rather than assumed; final confirmation is a
  device check.

**The rule, per manager decision**: every EXPLICIT commit renders. `renderNow` is now the **default** of
`onSearchFilterChanged`, because all four of its call sites are explicit user commits — a picked
suggestion, an applied multi-select, Enter in the field, the clear button / blur-change — plus the
empty-field reset. A future non-commit caller must opt out with `{ renderNow: false }`, so a commit path
cannot silently forget it. The hold keeps doing its real job: typing never reaches this function, and an
unflagged commit is still held (measured: still 0 renders).

Desktop is provably unaffected: the same commit rendered with and without the flag produces the same
render count and **byte-identical markup**.

Suite: 265 harness checks + 58 Playwright tests (57 run, 1 opt-in showcase skipped).

## 2026-08-24 — v2.0.0: multi-select token search, and mobile search parity

The public jump is **1.9.4 → 2.0.0**: 1.9.6–1.9.11 were internal steps, never published, and the entries
above are their development detail. This is the user-facing sum.

**Multi-select in the search field's token dropdowns** — the headline, and the reason for the major bump.
`tag:`, `notebook:` and `title:` all gained it. The list is ~15 rows tall and scrolls, with its own filter
box pinned above the rows and a muted hint below them. Rows are MARKED and inserted together: Ctrl/Cmd+click
on desktop, and on touch a 500 ms long press marks the first row and enters selection mode, after which a
plain tap toggles. An apply button appears beside the filter box whenever anything is marked, doubling as
the selection-mode indicator. Marks are held by value, so filtering the list, clearing the filter and typing
past the last match all leave them intact, and a background re-render carries an in-progress selection
across. Escape unwinds one step at a time — marks, then filter text, then the list.

Insertion is a pure, tested module (`src/ui/panel/searchTokens.js`): it replaces ONLY the incomplete token
being completed and returns everything either side byte-identical, so other tokens, free text, `any:1` and
negations all survive. Quoting, spacing and a quote-aware duplicate skip live there too.

**Search that behaves**, from four bugs found across desktop review and three Pixel sessions:

- `any:1` listed everything. Cockpit concatenates its own narrowing (`type:todo`, `iscompleted:0`, `due:`)
  onto the user's query, and Joplin's `any:1` ORs every term — so `type:todo` alone matched every to-do and
  the filter collapsed. The user's string is now sent verbatim and the narrowing applied to the results.
- Clearing the field returns the panel to "all" by itself, however it was emptied. This was unreachable on
  mobile, where the soft keyboard has no committing Enter and Android renders no clear button.
- On mobile, a committed search never painted: every commit path keeps the field focused so the keyboard
  stays up, and the render hold swallowed the paint. Every explicit commit now renders.
- Reaching into the dropdown no longer breaks the search: clicking its filter box used to commit the
  half-typed query and tear the list down, and clicking back into the field destroyed the marks.

**Mobile long press**, which took three device rounds. The gesture was a faithful copy of the proven to-do
row adapter — except for its CSS, so Android's native long press won and took the pointer. It now carries
the same `-webkit-touch-callout`/`user-select` suppression (plus `touch-action: pan-y`, so the list still
scrolls), cancels the touch pointerdown's default action, and swallows the synthetic click the way the
to-do adapter always has. A default-off "Gesture trace" setting can replace the list's hint line with the
last few touch events, so a touch problem can be reported instead of guessed at.

**Also shipping, from the unpublished 1.9.6–1.9.7 steps**: the panel's menus and dropdowns now dismiss on a
click anywhere outside the panel iframe, not just inside it; the row highlight follows the note the main
editor is showing, wherever it was opened from, without ever joining a drag or batch selection; Escape on a
multi-selection collapses it to the last row selected rather than clearing it; the create buttons measure
themselves and degrade in two stages instead of wrapping; and the "New to-do" glyph is a ring with a
checkmark, matching the panel's own language, instead of the note icon with a tick on it.

Suite: 265 harness checks + 58 Playwright tests (57 run, 1 opt-in showcase skipped).

Process notes from this batch, worth keeping: the device is the only oracle for touch — two desktop E2E
rounds, a fuzzed pure module and an adversarial review all passed over a bug a single hold on a real Pixel
exposed in seconds, and the fix was a stylesheet. Diagnose before fixing: the `any:1` and mobile-render bugs
were both found by logging what was actually sent and counting renders, and in both cases the layer everyone
suspected was innocent. And pin behaviour by matching the CALL, never the word — several review rounds were
spent on assertions that matched `preventDefault` inside the comment explaining its absence.

## 2026-08-24 — v2.1.0: notes join the selection, and the search survives what interrupts it

Five items, triaged by Slava. The headline is a **capability**, not a regression, and that is what set the
minor bump: note rows have never taken part in the panel's multi-selection. Established from the code and
from git history rather than assumed — the very commit that introduced row selection (`71c435a`, 1.0.3)
already had `onNoteRowMouseDown` **clear** `selectedTodoIDs` and set the highlight-only `pickedNoteID`
instead, and every later change (1.8.1 row-wide open, 1.9.1 multi-drag preserve, 1.9.4 batch context menu,
1.9.6 editor highlight, 1.9.7 Escape collapse) left that asymmetry in place. So: a gap since 1.0.3 → 2.1.0.

**A. Note rows select, and a mixed selection is ordinary.** The two row handlers became ONE path. A new pure
module `src/ui/panel/rowSelection.js` (`window.RowSelection`, UMD like `editorNote.js` / `noteMenu.js` /
`searchTokens.js`, `addScript`ed before `panelWebview.js`) holds the three decisions — `pressSelection`
(plain / Ctrl / Shift, both anchors), `clickSelection` (the collapse a drag-less click makes, with a
`changed` flag so a single click never repaints), `schedulableIDs` — and `onTodoRowMouseDown` /
`onNoteRowMouseDown` are now two-line wrappers over `onRowPressed`, `onTodoRowClicked` /
`onNoteRowClicked` over `onRowClicked`. The store is renamed `selectedTodoIDs` → `selectedRowIDs` (and
`lastClickedTodoID` → `lastClickedRowID`): the old name would now actively mislead. Every invariant extends
by construction rather than by copying — mousedown-on-selected preserves, click collapses, Escape collapses
to the last SELECTING press, and the editor-tracking highlight still never joins a batch. A note row also
gained the modifier guard its to-do twin always had: Ctrl-clicking a tenth row into a batch must not also move
the editor.

**The read-only peek stays out, and adversarial review found that it did not.** `allSelectableRows()` excludes
`.outside-results` from the Shift range and the Escape collapse, and `formats.ts` drops the selection
`onmousedown` from every peek row (`renderTodoRowHtml(draggable:false)` / `renderNoteRowHtml(selectable:false)`)
— but those rows still emit `onclick` unconditionally, because click-to-open is what the peek is FOR. So the
new shared `onRowClicked` collapse wrote a peek row straight into `selectedRowIDs`, where it persisted across
renders; and since a selection now drives the batch menu, that made Delete / Move / Tags / Duplicate /
Switch-type reachable on rows the user was deliberately shown read-only, from outside their own filters and
even from excluded notebooks. The to-do half of the hole predated this release; making the selection
batch-capable is what turned it into a data-loss path. `onRowClicked` now refuses a row inside
`.outside-results` — the same selector `allSelectableRows()` uses — and skips only the selection half, so the
peek still opens.

A second, pre-existing writer turned up in the same audit and is closed with it: the **tick circle's right
click** (`onTodoContextMenu`). `draggable:false` suppresses neither `oncontextmenu` nor the `.todo-checkbox`
element, so right-clicking a peek to-do's circle seeded `selectedRowIDs` with the peek row, opened the due-date
picker for it, and left that id sitting in the selection where Ctrl+adding an ordinary row afterwards made the
batch menu act on both. The branch now bails on `.outside-results` before it seeds anything — the peek is not a
drag-reschedule source, so it must not be a right-click-reschedule source either. The row's other right-click
zones are untouched: they open the single-note menu, which is what a peeked note is for.

Three checks pin all of it. The two on the HANDLERS — the click guard sitting before the collapse with the open
still happening, and the tick-circle guard sitting before the seed and before `requestAlarm` — both fail against
the pre-fix source. The third, on the rendered markup (peek rows carry `onclick`, never `onmousedown`), does
**not**: `formats.ts` was never the broken half, so it passes either way. It is kept deliberately, as a
regression pin on the assumption the handler guards rely on — if a peek row ever gains a selection `onmousedown`
the guards above stop being sufficient — but it is not evidence the bug existed, and should not be counted as
such.

The lesson: an exclusion asserted on the ORDER helper is not an exclusion on the SELECTION. `allSelectableRows()`
excluded the peek from day one and its test passed throughout, while two other paths wrote peek ids straight
into the store. Pin the writers, not the reader.

Batch actions needed **no host change at all** — Joplin has one note store, `runNoteMenuActionMulti` already
took an id array, and `toggleType` already flipped each note's own type — which a new mixed-kind host test
now pins so nothing later starts filtering on `is_todo`. The menu labels are deliberately unchanged:
"Delete 3 notes" is true of a mixed set (a to-do IS a note), and "Switch type of 3 items" already read for
both.

**Where the kind does matter is TIME.** Only a to-do carries `todo_due`, so the drag payload, the
between-drop and the set-alarm call now go through `schedulableSelection()` — the to-dos within the
selection, in selection order, notes silently dropped. The empty case is expressed the way the drag code
naturally does: `onTodoDragStart` calls `event.preventDefault()` and starts no drag. It is unreachable in
practice (only a to-do row is `draggable`, and the pressed row is in the selection by then), so this is a
guard rather than a behaviour.

**B. The dropdown's filter box survives a background re-render** ("Sync is a very often thing here"). The
marks already rode across a reconcile; the embedded filter text did not, so a sync landing mid-selection
widened the list back out and threw the caret back to the search field. The box lives in the markup the host
replaces, so by the time `reconcile` runs its node is gone — the text and caret are therefore mirrored into
module state as they are typed (`applySuggestFilter`, which Escape's clear also routes through), alongside a
`searchFocusTarget` of `field` / `filter` / `apply`. `reconcile` now carries an OPEN LIST across (not merely
"marks exist"), and the restore is applied by whichever list is built next — a `pendingSuggestRestore`
consumed once by `renderSearchSuggestions` — which is what makes it work for `title:`, whose list arrives a
debounced round-trip later rather than synchronously.

**C. Mobile renderer-kill survival for the search draft and its marks** (the 1.9.8 "accepted gap", now
closed — Option B). The host holds a `searchState` `{ draft, caret, marks, filter, filterCaret, focus }`,
posted throttled at 300 ms mirroring `queueOverlayState`, embedded as a `<script id="cockpitSearchState">`
island beside `#cockpitOverlayState`, and restored by `reconcile` on a fresh webview: the draft goes back,
the field is refocused (which re-arms the host's hold — without it the next refresh wipes the restore), and
`onSearchInput` is re-run so the list and the marks come back. `dialogGuardReset` grew a third argument, the
same non-looping handshake the overlay uses, and one render serves both islands. **No `dialogGuard`
involvement**, deliberately: the dropdown opens and closes on every keystroke, whereas an overlay has two
call sites, so bracketing it is a leak hazard whose failure mode is refreshes frozen forever — and the focus
hold already pauses them. This also closes the pre-existing "typed query lost on an Android renderer kill",
which predates the dropdown entirely. The trap that had to be designed around: `onSearchInput` runs
`maybeAutoResetSearch`, which reads "still filtered" off `input.defaultValue` — untouched by a restore — so
an empty restored draft would have looked exactly like the user emptying the field and committed a reset
nobody asked for. The restore arms `searchResetPosted`; the first keystroke clears it again.

**D. Post-commit keystrokes.** The mechanism, stated honestly: a commit nulls `searchDraft`, so a render
landing afterwards repaints the freshly rendered field from its *server-rendered* value. Reading the code, a
character typed after the commit fires `input` and re-establishes the draft before any render can land — so
the pure "lost keystrokes" path could not be reproduced from the source. What IS reachable, and is the same
window, is a render built BEFORE the commit reaching the host (a background refresh already in flight):
`searchDraft` is null, the server value lags, and the field is repainted back to the previous query with the
user's text on top of it — the "corrupts the free text" the e2e comments already describe. The fix closes the
window at the only point where ground truth exists: the blur of the OUTGOING field, which this build fires
with the node still connected and still holding what the user typed. That snapshot is the restore's
**fallback**, never its first choice (a live draft always wins), and it is cleared by every commit and by a
genuine departure, so it can never repaint a value the user has superseded — the case that would otherwise
undo an apply. Proved behaviourally in e2e: Enter, then three characters typed with no settle at all.

**E. The × double-post.** Pressing the clear button fires `input` (on which the empty-field auto-reset
commits `""`) and then `change` and `search` (which reach the deferred commit with the same `""`), so the
host absorbed one or two duplicates on its equality guard. That equality *is* the no-op case, so the
deferred commit now drops itself when its value equals what this webview last asked the host to hold. The
"last committed" anchor is re-read from `input.defaultValue` on every render, because the host can move the
filter without the webview committing anything — a profile switch applies the profile's own `panelSearch` —
and comparing against a stale anchor would drop a commit that was not a no-op. The explicit commits (Enter, a
pick, an apply, the auto-reset) are untouched, so re-running the same query from the keyboard still renders.

**F. E2E lock, in lockstep with HARPER** (harper only — ridgeline still runs the older protocol and is being
brought across separately; nothing here should be read as "all three repos agree"). The earlier "harper
doesn't take the lock" note was wrong: harper has had the identical `~/.cache/joplin-plugin-e2e.lock` mkdir
protocol since its `29e31b4`. The real gap was that BOTH repos failed fast when the lock was held, so the
second session had to poll by hand. Ported from harper's `866b825`: `acquireLock()` is now async and queues
behind a live run (2 s poll, progress every 30 s, `E2E_LOCK_WAIT_MS` budget defaulting to 10 minutes, `0`
restores fail-fast), the lock directory gains an advisory `owner` file (repo path + start time) so a waiter can
name WHICH repo holds it, and two protocol races cockpit still carried are fixed — a lock whose `pid` file has
not been written yet is presumed LIVE for 30 s (otherwise a second acquirer breaks a live lock), and a stale
lock is broken by an atomic rename-aside rather than `rm -rf` + `mkdir` (so exactly one racer can win).
`releaseLock()` refuses to remove a lock whose pid is no longer ours, and `globalSetup` releases it when the
sweep or the RAM gate throws — Playwright skips `globalTeardown` on a `globalSetup` throw, so a failed gate
would otherwise leave the lock standing until the exit handler happened to fire, and a lock nobody owns is
exactly what makes the next run wait out its whole budget. `globalTimeout` covers `globalSetup`, so the wait
budget is added on top LOCALLY only — CI keeps its budget exactly where the job's 20-minute cap needs it.

Deferred to a follow-up (reviewed, none of them reachable in this harness's own flow): the pid-write
`try/catch` swallows a failure that would leave a pid-less lock; `readProc` EACCES noise; no SIGHUP handler;
`Number.isFinite` vs `Number.isInteger` on the pid read; `mtimeMs` rather than `birthtimeMs` for the lock age;
and the rename-aside debris (`…lock.stale-*`) is removed immediately but never swept if that removal fails.

Suite: 276 harness checks + 65 Playwright tests (64 run, 1 opt-in showcase skipped).

Process note: three of the new checks failed first on MY OWN premise, not on the product — the sharpest one
being an e2e that seeded a mixed selection with a plain press and inherited the previous test's selection,
because a plain press on a row already inside a multi-selection deliberately PRESERVES the set. The rule
being exercised was the rule that broke the fixture. Seed a selection with press + CLICK (the collapse half
of that same rule), never with a press alone.

## 2026-08-27 — v2.1.1: the type flip paints on the click, not on the index

One user report carrying two symptoms: switching an item between note and to-do type reached the panel only
after ~5 seconds, and for a while the item rendered TWICE — once in a to-do section, once under NOTES. Both
fall out of the same architectural fact: the panel's two areas are two SEPARATE searches (`type:todo` /
`type:note`) against Joplin's FTS index, and that index lags an `is_todo` write — `notes_normalized` is
refreshed by `scheduleSyncTables` on a 10-second `setTimeout`, with no sync inside `search()` itself. The only
correction was the reconcile ladder (1/3/7/15/30s); the index usually settles between the 3s and 7s rungs, so
the corrected placement first painted at 7s. The double rendering was the optimistic overlay's data model: one
`isTodo` boolean per entry can say "insert me here" but not "and remove me THERE", so while the index lagged,
both queries served the id at once. Cockpit's own toggle was the worst producer — it wrote nothing optimistic
and immediately repainted the stale placement with a blind reconcile arm.

The fix, three independent parts. (1) The overlay is now authoritative about an id's TYPE: an entry inserts
into its type's list AND splices the id out of the other; suppresses cover both lists and retire only via
`finalizeOverlay`, which closes each render's per-list verdicts once both merges have run (a single merge only
ever sees half the answer — retiring inside one was exactly the old self-destruct that left stale NOTES rows
unremovable). (2) `toggleType` widens the GET it already made to the full reconcile field list, builds the
post-flip record locally, and captures it through `applyTypeFlipOptimistically` — same questions as the
external reconcile (trash first, then `noteMatchesView`), so the `onNoteChange` our own PUT fires re-derives
an identical entry. Captured flips repaint from the overlay (`optimistic: true`) with an early-stoppable arm.
(3) `getTodos`/`getNotes` drop rows whose own `is_todo` contradicts their list — the payload's fields are read
from the LIVE notes table even when the match set is stale, which is why this works and why the any:1
client-side narrowing always worked. Measured on the real app: 54–283ms to the new section, never both.

Two review rounds earned their keep. Round one upheld seven findings, the sharpest three: flipping the stale
row of a note already TRASHED elsewhere resurrected it for the overlay TTL (the GET lacked `deleted_time`;
search never returns trashed notes, so nothing could retire the insert); the whole suite stayed green with the
widened GET reverted to `['is_todo']` — the harness handed back full fixtures regardless of `query.fields`, so
the load-bearing field list was pinned by nothing (harness now projects fields, like the real API); and on
views only a search can decide (searchCriteria / typed text) the new filter made the flipped row VANISH from
both sections — an explicit user action reading as a delete — hence `keepMistypedRows`: those views keep the
row where the index still files it, exactly the pre-fix behavior, never blanked and never doubled. Round two
caught a regression before it shipped (a flip-to-hidden suppress outliving the very switch the user re-enabled
— view-miss suppresses now carry their record so revalidation can take them back; DROPPED, not promoted to
inserts, or the trash mechanism above returns) and the finalize view-key race (one notebook-filter snapshot
per render, threaded through key, predicate, merges, and finalize — `noteMatchesView` takes the filter as a
parameter now, so no judgement can read the live global mid-await). A follow-up closed the sibling orphan the
review flagged: trashing a TICKED to-do left its completion override pending for the full TTL, blocking the
lane's early stop; the external-reconcile clear now covers `trashed || !is_todo`, and Cockpit's own delete
paths were audited as covered (they write nothing optimistic; our own writes reach the same reconcile).

Joplin facts settled empirically along the way: a data-API change to a note that is NOT selected/open fires NO
`onNoteChange` to plugins at all (the e2e spec selects the note before the API flip); menu accelerators and
the command palette are handled outside the renderer, so a CDP-driven Ctrl+Shift+P does nothing — the data API
is the only GUI-independent path to "Joplin's own" mutations.

Suite: 292 harness checks + 68 Playwright tests (67 run, 1 opt-in showcase skipped). Every fix in both rounds
was mutation-verified — the fix line reverted, the build re-run, exactly its pin failing, the fix restored.

## 2026-08-28 — v2.1.2: "Copy Markdown link" and "Copy note ID" copy again

Both clipboard entries in the panel's row context menu copied nothing and raised a plugin dialog,
"Cockpit: the clipboard is not available here." — single row and multi-selection alike, on a live desktop
Joplin 3.7.10. It looked like a 3.7 regression in `joplin.clipboard`. It was Cockpit's own defensive guard,
it was never version-specific, and `joplin.clipboard` is neither absent nor broken.

**The root cause is that `joplin` is not an object.** `plugin_index.js` ends with
`globalObject.joplin = sandboxProxy(wrappedTarget)`, and `sandboxProxy`'s `handler.get` records the call path
by MUTATING a shared array on the target it creates: the first member read seeds `__joplinNamespace = [prop]`,
every later read `push`es, and ONLY `handler.apply` pops. A member that is read but never called therefore
leaks a permanent segment onto that chain. The old guard read `joplin.clipboard` (path `clipboard`), then read
`clipboard.writeText` for a `typeof` (path `clipboard.writeText`, never called, never popped), then read it
again to call it — so the host received `joplin.clipboard.writeText.writeText`, `executeSandboxCall` walked it
into `undefined`, and threw `Property or method "writeText" does not exist in ...`. The guard could never have
worked in the first place: a Proxy over a function is always truthy and always `typeof 'function'`, so it can
neither detect an absent API nor pass information — it can only corrupt the path it was inspecting. The damage
is scoped to the target that one `joplin.clipboard` read created, which is exactly why only these two menu
items broke while the rest of the plugin was untouched. Same class as laurent22/joplin#4569
(`joplin.views.dialogs.open.setHtml`); no upstream clipboard issue exists, and
`sandboxProxy.js`/`plugin_index.js` are byte-identical between the 3.6.14 e2e fixture and the live 3.7.10 asar.

The fix, three parts. (1) `copyToClipboard` is now **one uninterrupted expression**,
`await (joplin as any).clipboard.writeText(text)` inside the try — a plugin cannot inspect the API, only call
it and catch, which is also the only way to learn that a runtime has no clipboard at all (iOS refuses one by
App Store rule). (2) The failure notice is the panel's **own toast** on both platforms, never a plugin dialog:
on desktop `showMessageBox` is `showMessageBoxSync`, a native modal that blocks the whole app until dismissed
— a hostile price for a failed copy — and on mobile a dialog opens behind the panel overlay. It travels as a
`panelToast` message on the single existing `onMessage` chain (Joplin allows one handler per view), and every
copy branch returns before the post-mutation refresh trio, so no `setHtml` can be in flight when it lands.
(3) The link text is built once by `markdownNoteLink`, byte-identical to Joplin's `Note.markdownTag`: square
brackets in the title are backslash-escaped, or a `]` closes the label early and the link stops parsing.
Parentheses are deliberately left alone — they sit inside the label, and the URL is `:/` plus a 32-character
hex id, so the app's `escapeLinkUrl` would be a no-op. Both branches use it; the batch join stays a newline,
where Joplin joins with a space.

The harness gained a **structural pin against the whole class of bug**: no `joplin.*` member may be read
without being called in the same expression. That is the rule the old guard broke, and grepping for `typeof`
on a proxy member catches the next one before a device does.

Suite: 296 harness checks + 73 Playwright tests (five new in `e2e/clipboard-copy.spec.ts`, reading the real
system clipboard through the main renderer's own `require('electron').clipboard` — never `xclip -i`, which
stays alive to own the X selection and would hang the worker; every probe is bounded, because the failure
being guarded against is precisely a native modal, and with one open `evaluate()` never returns).

## 2026-09-02 — v2.1.3: the last day of a month, and of the year, stays in its own group

Marxsal opened issue #3: "If you have an item that has the date that is the last day of the year, it is put
into 'future' rather than 'this year'." He was right, and the same shape was hiding one horizon down — the
last day of any month skipped "This Month" and showed up under "This Year", a lone row with a date a day
past the group it sat in.

**Both horizons ended at midnight instead of at the end of the day.** `IntervalFormat.getFormatHeadingString`
walks a strict chain — `< getStartOfToday()` is Overdue, then `< getEndOfToday()`, `< getEndOfTomorrow()`,
`< getEndOfThisWeek()`, `< getEndOfThisMonth()`, `< getEndOfThisYear()`, else Future. Every one of those ends
at the last millisecond of its period except two: `getEndOfThisYear()` returned `new Date(y, 11, 31)`, which
is December 31st at 00:00:00.000, and `getEndOfThisMonth()` returned `new Date(y, m + 1, 0)`, the last day of
the month at the same midnight. A to-do due at any ordinary hour on either of those days is therefore NOT
less than its own boundary, and falls through to the next group — into Future off the end of the year, into
This Year off the end of the month. Nothing about the chain or its operators was wrong; the two ends simply
named the wrong instant. The month half had even been met before and worked around rather than fixed: the
showcase capture pins its "This Month" fixture to the second-to-last day, with a comment explaining why the
last day would look broken. That comment now records the fix instead of the bug.

The fix is one line per helper. Both keep building their date from local components — no UTC arithmetic, no
ISO parsing — and then `setHours(23,59,59,999)`, exactly as `getEndOfToday()`, `getEndOfTomorrow()` and
`endOfWeek()` already do, so daylight saving cannot shift them. The drop targets are untouched and unchanged
by construction: `getHeadingDropTarget` passes both values through `toISODate()`, which reads only year,
month and day, and 23:59:59.999 is the same local day as 00:00:00.000.

Five regression checks pin it, and they had to be built carefully, because the harness has no fake clock —
every check runs on the real date. Each seeds a to-do whose due date is computed from that clock with local
`Date` constructors (the last day of this month and December 31st at 22:00, the first day of next month and
January 1st at noon), renders an interval profile, then reads back which `<h2>` group the row landed under by
splitting the panel HTML on its headings in document order. None of them asserts a single heading, because
the right answer genuinely moves with the date: the last day of this month is legitimately Today on the 30th
of September, Tomorrow on the 29th, This Week in the closing days of a month, and This Month otherwise — so
the check asserts membership in that SET, and the bug is that the set excludes This Year and Future. December
31st likewise ranges over Today, Tomorrow, This Week, This Month and This Year and can never be Future on any
day of any year, leap years included. The two counter-checks run the other way: the first day of next month
must never be This Month, and January 1st of next year never This Month or This Year, so a fix that simply
widened every horizon would fail them. The fifth check stops the drop targets from being an argument: it
reads the `data-drop` of the This Month and This Year headings out of the same rendered panel and pins each
to its own last day. Both headings only exist when their group is non-empty, so it looks away in the closing
days of a month and in December — as do the two positive heading checks, which an earlier horizon then
satisfies with or without the fix. That blind spot is now written into the block comment above them, so a
green run at a month edge is not over-trusted.

Each helper was mutation-verified on its own, in both directions — the build re-run each time, exactly one
check failing and nothing else, then restored: each `setHours` line reverted in turn ("December 31st landed
under Future" for the year, "the last day of the month landed under This Year" for the month), and then each
helper widened the wrong way instead — to the first day of the next period at midnight, which the heading
checks cannot see at all — failing only the drop-target check. All four mutations were run on September 2nd,
mid-month, where every check discriminates.

Suite: 301 harness checks (five new), all passing. Playwright untouched by this pass — 79 tests (72 run, 7
opt-in showcase captures skipped without `SHOWCASE=1`; commit f579b42 grew `showcase.spec.ts` from one test
to seven after the v2.1.2 entry recorded 73, which is why that number moved without a test being written
here). The e2e suite was not run in this pass, only its showcase comment edited.

## 2026-09-02 — v2.2.0: next-period horizons and the first-day drop

The interval view named its groups after periods, and on a Saturday that produced a "This Week" holding
nothing: the week ends tomorrow, and Today and Tomorrow have already taken both remaining days. The owner's
rule replaces the period with the SLICE — each group covers only the time the groups above it have not taken
— and when a slice comes out empty its slot goes to the next period instead. So a Saturday shows Next Week
(Mon the 7th through Sun the 13th, once Today and Tomorrow have eaten the 5th and 6th), the 29th of a month
shows This Week running into October and then Next Month for the 5th to the 31st, and every ordinary December
day shows Next Year, because December 31st is both this month's last day and this year's. A Next slice can
never itself be empty — its end always lies past the one above it — so the chain terminates after one step.

The drop rule changed with it, for all six period headings. Dropping onto "This Week" used to schedule the
to-do for Sunday, the end of the period; it now schedules it for the FIRST day of the group's slice, the day
after the previous group's last day. A plan that puts everything on the last day of the week is a plan that is
already too late. Today and Tomorrow are their own day as before, No Due Date still clears, and Overdue and
Future still name no date. The host-side time rule is untouched (the to-do keeps its own time of day, or takes
the profile day-start when it had none). Between-row drops did need a change, which the first pass missed and
the review caught: `betweenBounds` anchors a group's TOP edge on the heading's date — that one simply moved,
and improved, since the first day of a slice sits at or before every row in it — but it anchored the BOTTOM
edge on the same date, and the bottom edge needs the other end of the group. With the drop day now the first
day, `hi` landed before the group's own rows, the interval inverted, and every to-do dropped below the last row
of This/Next Week, Month or Year was pinned to that row's own due instead of spreading. So a heading that spans
a stretch of days now carries its last day too, as `data-drop-end` beside `data-drop`
(`dropEndDateFor` → `getHeadingDropEnd` → `dropTargetAttributes` → the webview's `betweenGroupInfo` → the
`todosDroppedBetween` message → `betweenBounds`'s new fifth argument), and the two edges anchor on their own
end. A one-day group — a Date-view heading, a calendar cell, Today, Tomorrow — sends none and behaves exactly
as before; a dateless group (Overdue/Future) still derives both ends from its neighbour.

The math went into a pure module, `src/core/horizons.js`, in the same UMD shape as `between.js`: every input
explicit, never `Date.now()` inside, all arithmetic on local calendar parts so no boundary moves across a DST
transition. `horizonPlan(nowMs, weekStartsOn)` returns the five ordered sections with their last millisecond
and their first day; `horizonOf`, `kindOf`, `dropDateFor` and `dropEndDateFor` are what the format asks it.
`IntervalFormat` now computes one plan per render (a formatter is built fresh for every render, so a lazily
memoised field IS per-render) and reads its headings, its row labels and its drop targets out of that one
plan, which is what keeps them from disagreeing. Row labels follow the section KIND rather than its name, so
Next Week reads like This Week and Next Month / Next Year like theirs. One deliberate behaviour change rides
along, worth naming because it is a boundary: 2.1.3 bucketed with a strict `due < end`, `horizonOf` uses `due
<= end`, so a to-do due at exactly 23:59:59.999 now stays in its own slice instead of falling into the next.
It is one millisecond, invisible at Joplin's second granularity, it makes the boundary claims in the owner's
acceptance calendars satisfiable at all, and it settles an old self-contradiction: `getCompletedBucket`
already used `<=`, so such a to-do got the "today" completed bucket and the "Tomorrow" heading. The five
`BaseFormat` period helpers the interval view no longer consults (`getStartOfTomorrow`, `getEndOfTomorrow`,
`getEndOfThisWeek`, `getEndOfThisMonth`, `getEndOfThisYear`) were deleted rather than left as a second,
diverging implementation of period ends — nothing in `src/`, `test/` or `e2e/` called them, and their banners
still narrated the 2.1.3 fix as if they were live. `getStartOfToday` and `getEndOfToday` stay:
`getCompletedBucket` uses both. Three now-unused calendar imports went with them (`endOfWeek`, and
`startOfDay` / `startOfWeek`, which had been dead in this file already), and `endOfWeek` itself followed in
the review round: `getEndOfThisWeek` had been its only caller anywhere, so the export left behind in
`calendar.ts` was a helper nothing could reach. Its sibling `startOfWeek` stays — `buildMonthGrid`,
`buildWeek` and `groupTodosByDate` still use it. The other formats are untouched.

Testing is in three layers. All eleven of the owner's confirmed calendars are pinned check by check — the
exact ordered names, every drop day, every slice's last day, and both sides of every boundary. Then an
exhaustive sweep: every day of 2026, 2027 and 2028 — 2028 a leap year, so February 29 is swept too — at
midnight, noon and the last millisecond of the day, for both week starts — 6576 plans — asserting that the
ends strictly increase, that a period is replaced by its Next exactly when its own end is already covered,
that each drop day buckets into its own slice while the day before it does not, that each slice owns its own
last millisecond and the next owns the one after, and that the Overdue and No Due Date ends of the chain hold.
The 2.1.3 heading checks were kept and their allowed sets widened to admit the Next names — and the widening
is not an offline computation the reader has to take on trust, which is exactly what the 2.1.3 entry above was
written to avoid: the four fixture dues and their allowed sets are one `horizonFixtureSets` table, a pure
check sweeps those same dues over 2024-2040 at three times of day and both week starts, and it asserts both
directions — every name the calendar reaches is in the set, and every name in the set is one the calendar
reaches, so neither a missing name nor a padded one survives. That bound is not silent either: the check opens
by asserting that the year the suite is actually running in lies inside the years it sweeps, so a run past
2040 fails THERE, with a message naming the bound to widen, rather than letting a rendered heading check fail
on a name its set was never asked about. Then the rendered panel: one run puts a to-do on the drop day of
every section, so all five headings render, and it pins each heading's text and `data-drop`, each heading's
`data-drop-end` where the slice spans more than a day, and each ROW's label against what the profile's own
formatting produces for that section's kind — the last of these is what pins feature item 3 end-to-end, where
`kindOf` alone could not. `data-drop-end` needed one more turn of the screw, which the second review round
caught: the rendered check compared it against `dropEndDateFor` — the very function that produced it — so any
wrong span agreed with itself and passed. It is now pinned to literals instead, against the owner's own
last-day column in all eleven calendars, against each slice's own end across the whole 2026-2028 sweep, and
against the null a heading that names no span must return. The plan is taken on both sides of every run and a
match against either is accepted; if midnight actually fell DURING a run the fixtures and the render belong to
different days, so those checks stand down for that one run rather than failing.

Nine mutations verified the checks, each run against the full build and then restored byte-identical; the
first three were re-run in the first review round, against the widened suite, so the counts below are the
measured ones. Making the week flip unconditional (`weekAbsorbed = false`) failed the three Next Week pins,
all three sweep checks and the fixture sweep — seven. Reverting every section's drop day to the last day of
its own period (the pre-2.2.0 rule) failed all eleven pinned calendars, the names check and the drop-day sweep
— thirteen. Loosening the absorption test to a strict `<` failed exactly the calendars where a period ends ON
the previous boundary — Saturday 5 September, Saturday 29 August and Thursday 10 December — plus all three
sweeps and the fixture sweep: seven. Then the four of the review round: anchoring the bottom edge on the first
day again (the regression itself) failed the two new `betweenBounds` checks and the new host-glue drop, three;
swapping the week and month branches of `getFormatTodoString` failed the row-label check alone, one — before
that check existed it passed the whole suite; returning null from `getHeadingDropEnd` failed the
heading-attribute check, one; and narrowing one published fixture set by a single name failed the fixture
sweep on a named December day, one. Then the two of the second round, both aimed at `dropEndDateFor` now that
it is pinned to literals: returning the section's own drop day instead of its slice end — the mutation that
reinstates the bottom-edge inversion, and that used to survive the whole suite — failed all eleven pinned
calendars, the names check and the drop-day sweep, thirteen; returning the day before the slice end failed the
same thirteen. Narrowing a fixture set was re-run against the widened 2024-2040 bound and still fails on a
named day. Nothing else failed in any of the nine. Six were re-run a third time once the invariant sweep grew
to 2026-2028, since a widened sweep is a changed check: the unconditional week flip (seven), the strict `<`
(seven), the reverted drop rule (thirteen), `dropEndDateFor` returning the drop day (thirteen) and the day
before the slice end (thirteen), and the narrowed fixture set (one) — the same counts as before, the leap year
adding days a failure can be reported on rather than checks that notice it. The fixture sweep's new real-clock
guard was proved live the same way, by pointing its own upper bound below the current year: the check then
fails with the widen-the-bound message instead of passing on a range it no longer covers.

README: the interval paragraph and the drag paragraph now state the two rules, the horizon list names the Next
three, and the hero shot's spec closes with its own sentence saying the capture has to be midweek, early in
the month and outside December or the headings read Next and the Future group has nothing to show. In e2e only
comments moved: `showcase.spec.ts` explained that a December capture pushes its far-future row into Future,
which is no longer true — in December the year slice runs to the NEXT December 31st, so it holds both the
+30-day and the +120-day row and the capture has no Future heading at all. Every other spec drops onto Today
or Tomorrow headings only, whose drop days did not change, so nothing else needed touching.

Suite: 323 harness checks (twenty-two new), all passing. Playwright unchanged (79 tests, 72 run, 7 opt-in
skipped) — not run in this pass, three of its comments corrected.

## 2026-09-03 — v2.2.1: drag auto-scroll at the list edges

Slava, dragging a to-do in a long agenda: "It is impossible to drag items to the required date, because it is
out of the list and I can't move it while dragging." He is right, and it is the whole gesture that is blocked,
not a corner of it: once a native drag has the pointer, the wheel does not follow it, and a heading, a calendar
day or a between-rows gap that is not already on screen can never be reached — the list simply will not move.

**The browser's own drag auto-scroll has nothing to scroll here.** Whatever Chromium does for a dragged pointer
near the edge of a scrolling *document*, this document does not scroll: Joplin's webview skeleton sets
`overflow: hidden` on the html element (panel.css says so where it explains the wrapper), `#joplin-plugin-content`
is pinned to exactly `100vh` with `overflow: hidden` of its own, and every scrollable pixel in a list view lives
inside one inner element — `.todos`, `flex: 1 1 auto; min-height: 0; overflow-y: auto`. So the scrolling that
would have to happen is an inner scroller's, and nothing in the platform was going to do it for us.

The fix is a small helper in `panelWebview.js`, written input-agnostic on purpose. It knows nothing about drag
events: `update(container, clientX, clientY, onScroll)` aims it at a scroller and a pointer position, `stop()`
ends it, and the callback is handed that same position back so the caller needs no globals of its own.
The edge band is `clamp(15% of the container's client height, 32px, 72px)` — and additionally clamped to half
the height, so the two bands can never overlap in a short container — and the speed rises linearly with how deep
into the band the pointer is, from 2 px/frame at the band's inner edge to 16 px/frame at the container's own
edge, driven by `requestAnimationFrame`. All six numbers are named constants at the top of the section, so the
feel can be tuned without reading the maths. The container is the nearest vertically scrollable ancestor of the
element under the pointer, falling back to the live `.todos`; in practice it is always `.todos`, and the
fallback only covers a pointer resting on something that does not scroll (a heading, the padding).

Nothing outlives a gesture, which is the part worth being strict about — a list that keeps moving after the drop
would be worse than one that never moved. The loop stops when the pointer moves INWARD out of the band or off to
the side of the container, on `drop`, on `dragend`, and at the scroll limit (a frame that does not change
`scrollTop` ends it); `stop()` cancels the pending frame, so there is no rAF and no timer left standing either
way. "Leaves the band" is only half a rule, because leaving it OUTWARD is the overshoot case below, which pins the
speed at maximum rather than stopping — so a pointer carried out through the top or bottom edge is the one exit
none of those four covers, and the review round below is where it got its own stop.

`AUTOSCROLL_IDLE_MS` sits on top of those as a **safety net**, and the first draft had it at 150ms on the
assumption that a native drag keeps `dragover` coming while it is over the document. That assumption was never
measured, and it is at best half true: the HTML drag-and-drop model's own processing loop iterates every 350ms
for a stationary pointer, and an X11 drag is driven by `XdndPosition` messages that follow pointer *motion*. A
150ms watchdog would therefore kill the loop before the next event could possibly arrive, and ship the feature as
"wiggle the mouse continuously to keep it scrolling" — a hair away from the report it exists to answer. Worse for
the reuse plan: a finger holding still emits no `touchmove` at all, ever. So the watchdog is now 800ms, the real
ends of the gesture do the stopping, and the harness pins the constant at ≥ 500ms with the reason written next to
it. A runaway is still bounded by the scroll limit.

The wiring is delegated on the document like the between-rows gesture — one wiring that survives every `setHtml`
— and it is gated on `IS_MOBILE` (there is no HTML5 drag there at all) and on ownership: a drag this panel did
not start must never make the list run away under the cursor. Ownership was a bare `panelDragActive` flag, which
is sticky state whose only clears are `drop` and `dragend` — and the panel re-renders on every sync, so a drag
held for a couple of seconds routinely outlives its own source row, whose `dragend` (if Blink dispatches one at
all) no longer bubbles to the document. A flag left raised would then hand the next foreign drag the scroll loop.
So the drag now carries its ownership itself: `onTodoDragStart` stamps `application/x-cockpit-todos` on the
`dataTransfer`, and `isPanelDragEvent` requires both the flag and that type — `types` is readable in dragover's
protected mode, unlike `getData`. The between-rows dragover is gated the same way, which as a side effect stops
it drawing an insertion line for text dragged in from another window.

One thing did not survive contact with the design. The insertion line between rows is resolved from a pixel band
inside the row under the pointer, and while the list is scrolling the rows move under a pointer that is holding
perfectly still — the browser's next `dragover` can be a few hundred milliseconds away, which at 16 px/frame is
a couple of hundred pixels of lag in a line that is meant to sit in a specific gap. So `betweenTargetFor` was
split into a coordinate form, `betweenTargetAt(element, clientY)`, the indicator painting was factored out into
`paintBetweenIndicator`, and the scroll loop re-asks the question after every frame that moved, from
`document.elementFromPoint` at the last pointer position — the same answer a `dragover` there would have given.
The whole-row targets (headings, calendar days, week columns) were left out of that refresh at first, on the
grounds that they are room-sized rather than pixel-banded. That answered the visual lag and missed the binary
half: **whether the drop is offered at all**. The browser decides whether to fire `drop` from the *last*
`dragover` it delivered, and acceptance is granted per event by whatever sits under the pointer — a heading's
inline `ondragover`, or `onBetweenDragOver` for a gap. Hold the pointer over a row's inert middle, let the list
scroll "This Week" under it, release: the last `dragover` said *not accepted*, so no `drop` event fires and the
to-do silently does not move — the exact complaint, one layer down. And `-drop-over` is only ever removed by that
element's own `dragleave`, which a still pointer never fires, so a heading that scrolled away kept its highlight
until the next re-render. Both are new with the scrolling, because the content now moves while the pointer does
not. So the loop's callback re-resolves *both* affordances (`refreshDropTargetsUnderPointer`, with
`paintDropTargetHighlight` as the single owner of that class), `endPanelDrag` sweeps both paints, and — while a
scroll loop is armed, which is all `edgeAutoscrollRunning()` reports — `onDragAutoscroll` accepts the drop at the
document level. The drop
handlers already re-resolve their target from the release point, so accepting broadly there costs nothing: a
release over an inert spot becomes a no-op instead of a cancelled drag, with the default action still suppressed.
Two smaller corrections came out of the same pass: a pointer that has overshot the container vertically now pins
the speed at maximum instead of dropping to zero (the controls block sits directly above `.todos`, so the
instinctive shove to the very top landed one pixel outside the box and stopped the scroll dead), and the callback
runs after the next frame is booked, inside a `try`, so a throwing callback cannot leave the loop
dead-but-not-stopped.

The programmatic scroll deliberately flows through the existing `.todos` scroll listener, so the position is
saved and posted exactly as a user scroll is — a drag is now a new source of `scrollChanged` traffic, which is
harmless: the host stores it and explicitly never refreshes on it, and the 300ms trailing throttle bounds it.
`restoringScroll` only ever covers the two frames after a re-render
installs a fresh container, and a mid-drag re-render is self-healing anyway — the loop's old node is detached,
its `scrollTop` stops changing, the limit check ends it, and the next `dragover` finds the new `.todos`.

Six harness pins guard the wiring rather than the maths, in the style of the between-drop source pins (the
harness cannot execute the webview, so these read its source): the document `dragover` path feeds the helper and
both `drop` and `dragend` end the drag *and* clear both paints; the watchdog is a named constant of at least
500ms and stopping cancels the frame; the handler is gated on `IS_MOBILE` and on ownership, which the dragstart
stamps on the drag and `isPanelDragEvent` reads off `dataTransfer.types`; the loop stops at the scroll limit and
outside the bands, and hands the pointer position to a callback that re-resolves *both* target kinds after the
next frame is booked; a release while the list moves is accepted, and an unmatched drop still suppresses the
default; and the band and speed constants are declared together and read by the maths rather than inlined, with
the overshoot pinned at full speed. Eight mutations were run and the file restored byte-identical — deleting the
scroll-limit stop, putting the watchdog back to 150ms, dropping the ownership stamp, removing the acceptance,
dropping the whole-row half of the refresh, inlining `AUTOSCROLL_SPEED_MAX`, calling the callback without the
pointer position, and booking the frame after the callback each failed exactly one pin with the message that
names it, and nothing else moved. The band and speed curve were checked separately by lifting the step maths out
of the file and running it against fake containers: a 72px band at a 600px height, −16 px/frame at the very top
edge and above it, −2 just inside the band's inner edge, 0 through the middle and off to either side, and — in a
50px container, where the half-height clamp bites — an exactly inert midpoint with the two bands touching but not
overlapping.

`e2e/drag-autoscroll.spec.ts` is new: seven cases at this point in the story — ten by the end of this entry —
driving the real handlers with the HTML5 sequence a browser
fires, measuring `.todos.scrollTop` around each phase — the bottom band scrolls down, the middle is inert, the
top band scrolls up, a `dragend` stops the scrolling while the pointer stays in the band and the events keep
arriving (so only the drag's end can explain it), and a foreign drag with no `dragstart` moves nothing — which,
as the round below found, proves the FLAG half of ownership and not the type half it was written to claim.
The silent case is there because the first draft of this suite could not have failed for the assumption the
feature rested on: every case drove its own 50ms `dragover` stream, a cadence no real drag produces. That case
sends a SINGLE `dragover` and then goes quiet for 1200ms, and requires the list to have coasted more than 200px
— more than a 150ms watchdog could ever have contributed — before a second, equally silent phase requires it to
have stopped, with no `drop` and no `dragend` anywhere in sight; and it requires the coast to have ended with
list still left to scroll, so the claim in its name is the watchdog and not the bottom of the list. All four
scrolling cases bound the distance from above as well, at the animation frames the phase actually spanned ×
16 px, so a helper with the wrong speed constants can no longer pass a direction-only assertion — an unbounded
floor would have let a helper scrolling at 200 px/frame with no watchdog at all through. Every polled case
retries a run whose `.todos` was replaced mid-probe rather than reporting its numbers. The whole timed sequence
runs inside one `frame.evaluate`, because a dragover dispatched per tick over CDP would put the round-trip into
the very interval being measured.

The seventh case is the only one that finishes the gesture instead of stopping at the scrolling, and so the only
one that speaks to the second half of the report — not "the list would not move" but "the to-do does not reach
the date". A row is grabbed at the bottom of the list, the pointer is placed once in the top band and never moved
again, the auto-scroll carries a DATED heading up to it, and the release happens there, mid-scroll; what must
then be true is not a pixel count but a reschedule, read back from Joplin's own record of the note and then seen
in the panel under that heading. It needed a fixture change to be possible at all: every seeded to-do had been
undated, and the one heading that produced was "No Due Date", whose `data-drop` is `clear` — excluded from
between-drops and not a date to arrive at. A small dated group is now seeded alongside them through the same data
API, and since the default profile moves "No Due Date" to the end of the list, that group is the first one and
its heading is what sits above the fold: the journey runs upwards. What the case cannot prove is the document-
level ACCEPTANCE the release depends on — a dispatched `drop` fires whether or not any `dragover` called
`preventDefault()`, so that half still rests on the source pin and on a manual in-app drag.

To have something to scroll, 90 undated to-dos plus that dated group are seeded through Joplin's data API rather
than the GUI (90 × "New to-do" would not fit in a `beforeAll`), and the suite refuses to start until the panel
itself reports more than 1200px of scroll and a container taller than two bands. The range grew with the
watchdog's own reach: 800ms at 60fps × 16 px/frame is about 770px, and the silent case's "the watchdog stopped
it" is only a distinguishable claim while the list still has somewhere to go. The negative cases are never polled
on their measurement: an `expect.poll` around a negative retries until a run happens to hold still, which is the
failure they exist to catch.

**Merging onto 2.2.0, and the last review round.** The branch was cut from 2.1.3 and 2.2.0 shipped while it was
out, so the two met in the merge — and they met inside the *same four functions*, because next-period horizons
changed the between-rows drop as well. 2.2.0 gave period headings a `data-drop-end` (a heading now names a
STRETCH of days, and its `data-drop` is only the first of them, so the bottom edge of a between-drop needs the
other end), which `betweenGroupInfo` reads, `betweenTargetFor` carries and `onBetweenDrop` posts as a sixth
argument. This branch had split `betweenTargetFor` into `betweenTargetAt(element, clientY)` so the scroll loop
could re-ask the question from `elementFromPoint`. Both landed: the coordinate form takes `clientY` and returns
`groupEndDate` alongside `groupDate`. The rest was text — the README drag paragraph now carries the first-day
drop rule *and* the auto-scroll sentence, and both DEVLOG entries stand as written.

Four findings from the branch's last re-check were fixed here rather than there:

The e2e case named "a foreign drag never scrolls" was not testing what it said. With no `dragstart` of its own,
`panelDragActive` is false, `isPanelDragEvent` returns on that first line, and the drag's types are never read —
so the `text/plain` the fixture carefully carried decided nothing, and the ownership TYPE, the half that exists
because the flag can go stale, had no cover at all. The case still proves the flag half and now says so; an
eighth case reaches the other branch: a real `dragstart` from a row raises the flag, then a `dragover` stream in
the bottom band carries a SECOND `DataTransfer` holding only `text/plain`, and the list must not move. Its second
phase is a control — same band, same pointer, the drag's own payload — which must scroll, or the first phase's
stillness could as easily be a dead panel as a working type check.

Leaving the panel through the top or bottom edge had no end of its own, and the overshoot rule made that the
worst exit rather than the mildest: a pointer outside the container vertically is pinned at `AUTOSCROLL_SPEED_MAX`,
so the list ran on for the whole 800ms watchdog — the better part of a thousand pixels — after the drag had
visibly gone. A document `dragleave` now stops it, on a deliberately strict test: `relatedTarget` null AND
the pointer outside the document's own box. `relatedTarget` alone would not do, and this is the one place where
the auto-scroll bites its own tail — a `dragleave` also fires when the element under a HOLDING-STILL pointer
changes, which is precisely what scrolling the rows under it does, and Blink does not reliably name the element
the drag moved to. Acting on `relatedTarget` alone would have killed the loop the moment its own scrolling
started working. The asymmetry decides the test: missing a real departure costs no more than the old behaviour
(the watchdog still ends it), while stopping a live gesture's scrolling by mistake would cost the feature for as
long as the pointer then held still.

That stop, as first written, was a **one-way door**, and the round after it caught what that cost. It called
`endPanelDrag`, which drops the ownership flag — and `panelDragActive` had exactly one place that raised it, the
panel's own `dragstart`, while the HTML5 drag OPERATION outlives the pointer leaving the iframe. So: shove a dragged
to-do out through the top edge (the very move the overshoot rule exists to encourage, one pixel further than "outside
the container"), bring it back into the list, release it in a gap between two rows, and it would silently not move.
`onBetweenDragOver` bailed on the ownership gate before its own `preventDefault`, no insertion line was drawn, so
Chromium fired no `drop` at all — and the auto-scroll stayed dead for the rest of that drag too. Heading and
calendar-day drops went on working, since `onDropTargetOver` is not gated, which would have made it read in use as
"between-drops are broken" rather than as this. It was a regression against 2.2.0, where nothing gated that handler
and a leave-and-return dropped normally; it was the review item's own blind spot rather than a deviation from it.

The fix is to say what leaving actually is. A departure is not an END of the gesture, it is the end of the gesture's
*effects over us*: the scroll loop and the two transient paints. Those three moved out of `endPanelDrag` into
`clearPanelDragEffects`, which is what the `dragleave` now calls; `endPanelDrag` is that plus the flag, and stays
wired to the drag's own two ends, `drop` and `dragend`. Ownership therefore never changes hands on a departure — the
same drag coming back finds the panel exactly as it left it, and nothing about the stale-flag argument that
introduced the ownership type moves either. The alternative considered first was letting the type RE-RAISE the flag
in `isPanelDragEvent`; it works for the return trip, but it also makes the type sufficient on its own, and the e2e
case that proves a `dragend` stops the scrolling while the pointer stays in the band caught it doing exactly that —
the dragover stream after the `dragend` carries the same `DataTransfer`, so the loop came straight back. The
narrower split has no such reach. With ownership out of it, the guard's remaining assumption — that an in-document
`dragleave` never arrives with a zeroed coordinate — is worth one pixel at the top-left corner, and only until the
drag's next `dragover` restarts the loop.

The two cases that must not be polled failed outright whenever a background refresh replaced `.todos` mid-probe —
numbers read off a detached node, a failure with nothing behind it. They now go through `validProbe`, which
retries up to three times on that one condition and asserts on the FIRST valid run, chosen before its
measurements are read, so nothing about the retry can select for a result. And the entry above claimed the
document-level acceptance holds "while and only while the list is actually moving", which overstates
`edgeAutoscrollRunning()`: it reports that a frame is booked. It now says a scroll loop is armed.

The dragleave had arrived with no runtime cover at all — it rested entirely on source pins and on an unverified
premise about Blink — and its two halves are load-bearing in opposite directions, so it now has two e2e cases of its
own. One carries the drag out through the top edge and requires the list to stop dead inside the watchdog's own
window (without an end of its own it would coast right through, at maximum speed), then streams the SAME drag back
over the panel and requires it to scroll again — the case that says the departure is not a one-way door. The other
dispatches the dragleave the auto-scroll itself provokes, at the very coordinates the pointer is already sitting at,
and requires the loop to survive that. Both go through the same `probe` machinery, which grew one option: a phase can
dispatch a synthetic `dragleave` before it starts, in either form.

Suite: 329 harness checks, all passing (the 2.2.0 and drag auto-scroll blocks both intact through the merge; the
dragleave is pinned to `clearPanelDragEffects` and pinned AGAINST ending the drag, and `endPanelDrag` is pinned as
that sweep plus the flag — each proved by a mutation: pointing the dragleave at `endPanelDrag`, and having it drop
the flag alongside the sweep, each fail exactly one assertion with the message that names it). Playwright:
`e2e/drag-autoscroll.spec.ts` is ten tests now, all ten green (1.4m) — the run that first showed the RE-RAISE
alternative failing, and then the split passing. The merge round before it ran the targeted set —
`drag-autoscroll`, `multi-drag`, `selection-crossing` and `panel-todos`, the four that touch the drag paths the
merge rewired — and this round re-ran `drag-autoscroll` alone, since nothing outside it moved; the full suite is
the verifier's run, not this one's.

## 2026-09-03 — v2.3.0: drag to reschedule on mobile

The one thing the mobile panel could not do that the desktop one could. Rescheduling on touch has been
possible since the mobile phase — a long press opens the to-do menu, "Move to date…" opens the alarm
overlay — but that is the *precise* route, three taps deep, and the desktop's own gesture (pick a to-do
up, put it where it belongs) had no equivalent. MOBILE.md had carried "full touch drag-to-reschedule"
as optional work since the phase began. This makes it real, and the whole feature is an INPUT layer:
everything under it — `betweenGroupInfo`'s eligibility, the neighbour walk, the two indicator painters,
the edge auto-scroll helper from 2.2.1, and both message shapes — is the desktop drag's own machinery,
reused unchanged, so the host cannot tell a finger from a mouse and `panel.ts` gained exactly one line
(the new module's `addScript`).

**Four decisions, and what each one turned down.**

*Targets: the gaps AND every existing `[data-drop]`.* The alternative was gaps only, on the argument
that between-drops are the interesting half. Rejected because the headings are the coarse, forgiving
target a finger actually wants — "sometime tomorrow" is most of what rescheduling means — and because
they already exist in the markup with the highlight already written. So a touch drop reaches everything
a mouse drop reaches: the gaps, the group headings including No Due Date, the calendar days and the
week columns.

*Gesture: the long press already there.* The alternative was a per-row drag handle — a grip column on
every row, unmissable, immune to Android's gesture arbitration. Rejected because it is permanent chrome
on every row of a list whose whole point is density, for a gesture that should be discoverable by
holding, and because the 500 ms press is already the panel's "this row, deliberately" on mobile. It is
kept, explicitly, as the documented fallback: if the device round shows Android taking the gesture, the
handle is what ships instead. The press was made *speculative* — it lifted the row, and a release that
never travelled handed the context menu back exactly as before, so nothing was taken away to add this.
**The first Pixel round then broke that half of it, and the redesign below is the answer**; the other
three decisions are untouched by it.

*Payload: `schedulableSelection()` after collapsing onto the dragged row.* Which is `[thatOneRow]`
today — mobile has no multi-select — but it is the same call the desktop `dragstart` makes, so a mobile
multi-select would inherit dragging for free rather than needing this path rewritten.

*Feedback: the lifted row, one indicator, and a banner. No ghost clone.* A cloned row under the finger
is a second thing to keep in sync with the gesture and says nothing the insertion line does not already
say; the banner says it in words instead — "before X", "after X", "onto Today", "release to cancel" —
and it is never silent: exactly one of the three states is painted at every moment, so a finger over
nothing droppable is *told* so rather than left to guess.

**The hazards, which is where the work actually was.**

*The passive-listener trap.* `preventDefault()` on a `touchmove` is the only thing that stops Android
panning the list under the lifted row — and a document-level `touchmove` listener is passive by default
in Chrome, where `preventDefault()` does nothing at all and merely logs. So the drag's listener is
registered `{ passive: false, capture: true }` and removed with the same options; a mismatch there
would leave a listener cancelling every touchmove for ever, which is the list's scrolling gone for the
life of the webview. What is deliberately NOT used is `touch-action` on `.todo`: it would apply to
every touch on every row, always, and the rows must still flick-scroll. This is also the one thing no
test here can settle — whether Android's compositor honours the cancel rather than starting a fling is
a device fact, and it is the make-or-break step of the Pixel round. The review round added the one thing
worth knowing before that step: the listener goes on MID-GESTURE, 500 ms into the touch, and Chromium
decides a sequence's blocking-handler region on the compositor, so a late handler can be handed
non-cancelable moves — which looks exactly like the failure 18b is watching for. Registering the same
listener once at load with `if (!touchDrag.active) return` as its first line has identical behaviour and
a region that is blocking from `touchstart`; it is not the default because it routes every ordinary
flick through a main-thread handler, so it is written down as the cheap thing to try BEFORE the
drag-handle fallback, with its own cost to be measured on the device rather than assumed away.

*The checkbox ring overhangs its own row.* The mobile tap-target rules grow the 18 px ring to a 40 px
content box and cancel the growth with an equal negative margin, so the box sticks out of a ~26 px row
without moving anything on screen. `elementFromPoint` anywhere in the left column therefore returns the
NEIGHBOUR row about as often as the right one — a gesture that would have rescheduled the wrong to-do
roughly half the time it was aimed near a circle. Rows are found geometrically instead: an index of the
rows' boxes, built at the arm - while the list is certainly still - and shifted by every scroll, searched by y. That search
is the part that would be wrong on a device and invisible in review, so it lives in a pure module
(`src/ui/panel/touchDrag.js`, `window.TouchDrag`, the `between.js` pattern) the harness requires
directly. The big `[data-drop]` targets are still asked of the DOM, and asked FIRST, for a reason that
took a second look to see: a heading is a *sibling* of the rows, so it sits in the very gap the row
index would attribute to the row above it — resolve the gaps first and a drop on "Tomorrow" becomes a
between-drop under the last Overdue row.

Asking `[data-drop]` first turned out to be only half of that, and the review round found the other
half: not every heading HAS a `data-drop`. "Overdue" and "Future" name no date, so `getHeadingDropTarget`
gives them none and `dropTargetAttributes` emits nothing — they missed the `[data-drop]` branch and fell
straight through to the row index, which handed the heading's whole band to the row above it. A finger on
"Future" would have rescheduled the to-do into the group BEFORE it, silently, at a point where the mouse
drag is completely inert (`betweenTargetAt` starts from a `closest('.todo')`, and a heading is not one).
Worse while scrolled: headings are sticky, so a dateless one floats over the rows, and the insertion line
would have been painted behind it on a row nobody aimed at. The resolver now bails on any `h2` under the
finger, after the `[data-drop]` test — the headings that do accept drops have already returned by then.
The row index picked up a second correction in the same round. It was rebuilt from scratch after every
auto-scrolled frame: one `getBoundingClientRect()` plus `betweenGroupInfo`'s walk back to the heading for
every row in the list, at 60 fps, on the device, in the one phase of the gesture where the frame budget
is real — when a scroll moves every row by the same delta and changes nothing else about them. It is
shifted by that delta instead, and shifted from ANY scroll rather than only the drag's own: if Android
pans the list without taking the gesture away (18b's failure mode, in the sub-case where no
`pointercancel` follows), an index measured before the pan would have written neighbours read off rows
that had scrolled away.

*The guard, and where it is taken.* Every in-panel overlay brackets itself with `['dialogGuard', true/
false]`, and a leaked `true` freezes every mobile refresh for the life of the webview. A drag needs
that guard — a mobile refresh is a full webview reload, which would destroy a drag in progress — so
there is exactly ONE end, `endTouchDrag(reason)`, that every exit calls: a drop, a release over
nothing, a second finger, a `pointercancel`, `visibilitychange`, a resize, an orientation change and a
15 s watchdog. It has a single `return`, the not-active guard on its first line, which is what makes
"every exit releases the guard" a property of the shape rather than of a reviewer's attention.

The one deviation from the approved design is *when* the guard is taken: at the LIFT, not when the
press first commits to the gesture. The host answers the last guard coming down by repainting
(`panel.ts`'s `dialogGuard` branch runs `refreshPanelData`), and a mobile repaint is a webview reload —
so on any path that ends with the context menu still open, the release would have reloaded the panel out
from under that menu, breaking a gesture that works today. Taking it at the lift keeps the pair strictly
inside the drag proper: a hold-and-release, and (after the redesign below) a hold-and-swipe, never touch
the guard at all. The price is that a refresh landing in the gap before the lift ends the gesture by
reloading — nothing is held, so that is the harmless direction. The drop message is posted BEFORE the
release, for the same repaint reason in reverse: guard-first would reload once for the release and again
for the write.

*A still finger sends nothing at all.* The edge auto-scroll helper stops itself after 800 ms without an
`update()` — a watchdog sized for the HTML5 drag, which re-fires `dragover` every ~350 ms even for a
stationary pointer, and noted in 2.2.1 as the net for "a gesture that ended without an event reaching
us". A finger holding at the edge — the entire gesture an edge scroll exists for — emits no `touchmove`
at all, so the list would have run for 800 ms and then stopped until the user wiggled. The touch drag
re-aims the loop from its own scroll callback instead; nothing is lost, because every end of a touch
drag calls `endTouchDrag`, which stops the loop, with the 15 s watchdog behind them all.

*The gap that must not be offered.* Both neighbours absent in a dateless group is the one gap
`betweenBounds` returns null for — nothing bounds the interval, no group date anchors it — so the host
would write nothing. It is not painted and not droppable, rather than a line that promises a move that
never happens.

**The trace had to be fixed first**, as its own commit, and the reason is a small lesson: it wrote only
into the search suggestion list's hint line, and every gesture on a to-do row happens with that list
closed. The one diagnostic built for exactly this kind of device question was blind to the gesture it
was needed for. It now falls back to the toast in a sticky mode when there is no hint line, the ring
buffer holds 10 rather than 6 (a drag arms, retargets, scrolls and drops), and the drag speaks in
`menu-open`, `drag-lift`, `drag-released`, `drag-sideways-ignored`,
`drag-target:before|after|drop|none`, `drag-autoscroll:up|down`, `drag-drop:between|date` and
`drag-cancel:<reason>` — target and scroll traced on a CHANGE only, or one move would flood the buffer
it is meant to fill. A whole gesture reads as `menu-open > drag-lift > drag-target:after >
drag-drop:between`, or `menu-open > drag-released`, or `menu-open > drag-sideways-ignored`, so the three
outcomes of the redesigned first-move rule are told apart at a glance.

**Tests.** The pure module is driven directly: the midline (which goes *before*, so the split is total),
a zero-height row, the gap that belongs to the row above, both ends of the list, an empty index, and the
binary search compared against a linear scan at every pixel of a sixty-row list. The gesture is webview
source this harness renders but never executes, so its load-bearing shapes are pinned — and four of them
are proved by mutation rather than asserted: adding a second `return` to `endTouchDrag` before the guard
release fails "endTouchDrag is ONE end that cannot return before releasing the refresh guard"; making the
`touchmove` listener passive fails "the touchmove listener is NON-PASSIVE"; moving the guard release
above the drop message fails "the drop message is posted BEFORE the guard release"; and letting the arm
path accept a `.todo-checkbox` press fails "the arm refuses the tick circle, the notebook pill and the
read-only peek". Each fails exactly one check, with the message that names it.

The review round added seven more, each also failing exactly one check: deleting the `h2` bail fails the
resolver check; rebuilding the index instead of shifting it, and dropping the re-sync on a foreign
scroll, both fail the index check; taking the payload from `longPress.id` instead of
`schedulableSelection()` fails the payload check — the Q3 decision had been the only one with no test at
all, since both e2e payload assertions read the same single id either way; letting `cancelLongPress` tidy
up anything besides its timer fails "a release that never moved tears the arming down and leaves the menu
standing", which pins the orderings that menu quietly rests on; and a `touch-action`
smuggled in under `.todo.-dragging` fails the CSS check, which used to look only for the one selector
spelling the feature happened to use and now scans every rule whose selector mentions a row.

`e2e/mobile-drag.spec.ts` runs the MOBILE panel under the desktop app — `forceMobilePanel` injects the
`#cockpitPlatform` marker onto `<body>` (so it survives every `setHtml`) and re-runs the panel's own
`applyPlatformClass`, which is the whole switch, no code path faked — and drives it with REAL CDP touch
(`Input.dispatchTouchEvent` on a session of its own), never synthetic `PointerEvent`s: only the
browser's own input layer produces the compatibility mouse events, the synthetic click the swallower has
to eat, and a pan the drag has to stop. A third helper wraps `webviewApi.postMessage` and records what
the panel posted, which is what makes the negatives real — "nothing was written" is otherwise
indistinguishable from "the write has not landed yet", and the guard pair is invisible from outside the
webview entirely, since the desktop host consults the guard only when `mobile`. Twelve cases (eleven
before the redesign): a gap drop read back from Joplin's own record, the two halves of ONE row resolving
to two different gaps, a dated heading that keeps the time of day, the No Due Date heading that clears
it, a drop-refusing heading that must write nothing at all (the review round's find, and the only case
whose failure would be a WRONG write rather than no write), the menu that is up WHILE the finger is
still down and survives a release that never moved (with the note not opening behind it and no menu item
firing on the synthetic click), a hold whose first move goes SIDEWAYS and must lift nothing, write
nothing and never take the guard, a 300 ms press that pans the list and writes nothing, a tap that opens
the note, the ring's two gestures, a peek row that never lifts but still gets its menu, and a cancel over
the header whose balanced guard pair is the leak check.

Four of those cases were only apparently passing, which is the useful half of what the round found in
this file. The pan case leaves the list scrolled 220 px and nothing put it back, so every case after it
was aiming at rows that had moved off screen — `settle()` now returns the scroller to the top, and every
point helper asserts its y is inside the `.todos` box and, when it is not, says so with the list's own
metrics instead of failing on the gesture. The cancel case asserted the banner "contains cancel", which
the LIFT banner ("release outside the list to cancel") also does, so it could not fail the way it was
named; it now reads the `-cancel` class the painter actually toggles and asserts the text names no
target. The pan case took a `dragState()` evaluate 300 ms into a 500 ms hold, and an evaluate slow
enough on a loaded machine would have let the row lift and turned the case into its own opposite; the
first move now goes in immediately after the wait, past the slop, which cancels the press outright
before anything is probed. And `armMessageLog` now returns whether its wrap actually took: every
negative in the file rests on that wrap, and a `postMessage` that had become non-writable would have
made "nothing was posted" true of an empty log rather than of the panel — the pan case additionally
asserts the one message that MUST be there, its own `scrollChanged`. Playwright's `globalTimeout` went
from 18 to 25 minutes and the CI job's cap from 20 to 28: this spec is the seventeenth file, each file
launches its own Joplin, and a suite that overruns is hard-cancelled without a report.

The first full e2e run of the file then found what only a real run could: two cases red, both for the
same reason, and neither of them about the gesture. `beforeAll` creates two notebooks — this spec's own
and an outside one the peek case needs — and `createNotebook` leaves the notebook it just made selected
in the app, so Joplin sat on the outside one, whose note list holds a single note. The two cases that
park the editor before judging whether a note opened were clicking for a row in a list that was never
going to contain it, and each spent its whole 240-second budget doing so. The outside notebook is now
created first and this spec's second; the park itself moved off `td-lo` — an early fixture, and
therefore at the bottom of a fifty-six-note list Joplin renders a viewport of at a time — onto a plain
note seeded last, which a fresh profile's newest-first sort puts at the top where no virtualisation can
hide it, and which the panel never lists at all because it is not a to-do. That premise needed one more
thing to be true, and the `parkEditor` assertion is what said so out loud: Joplin GROUPS the list before
it sorts it, and `uncompletedTodosOnTop` — default on, File-storage — ranks every uncompleted to-do above
every plain note, so the very property that made the park note safe also sank it below fifty-five to-dos
and back out of the rendered viewport; the spec now presets that setting off in the settings it launches
Joplin with, the same way it presets the data API. A `parkEditor` helper checks
the row is there before clicking it and checks the editor followed afterwards, so the next fixture that
cannot be reached says which notebook is showing, in seconds, rather than hanging. The peek case's
notebook filter was one open-and-click and flaked on exactly the race that shape invites — a repaint
between the two, leaving `#notebookMenu` hidden with nothing chosen; it is now a bounded poll whose exit
condition is the filter the panel itself reports as `-current`, with both clicks short-timed and
swallowed, since the raised error would otherwise end the poll on the very race it was written to ride
out.

### The first Pixel round, and the menu-first redesign

The device answered before the checklist could be worked through: **the drag did not work**, and what the
owner reported was that it **conflicted with Joplin's own side menu on the long press**. That is the
observation, and it is all of it — the gesture-trace lines from that round never arrived, so nothing below
is measured. The *working diagnosis* is that a lift at the 500 ms fire lands inside the app's own
side-menu gesture (a hold followed by movement is how the drawer opens) and that the two fought over the
same touch sequence with neither winning. It fits the symptom, and it is what the redesign is built on;
it is not proven, and the hazards this section was originally written for are **not** excluded by it —
§7 and 18b keep "Android refuses the non-passive `touchmove`" as a live hypothesis with a cheap fix
attached. What would confirm the diagnosis is 18b-bis (a sideways stroke from a held row opening the
drawer while the panel lifts nothing) and, if the round produces trace lines,
`menu-open > drag-cancel:pointercancel` at the 500 ms mark would point the other way. Either way, the half
of the old design that had felt safest — "the 500 ms press already means this row deliberately, so let it
lift" — is the half that has to go: on this device that press is not exclusively the panel's to interpret.

Slava's call, and the shape it takes: **the gesture becomes menu-first**, and the panel gives the
sideways stroke back.

- The hold does exactly what it did *before* this feature existed: it opens the to-do's context menu,
  with the finger still down. That gesture was never in question — it has worked on the Pixel since the
  mobile phase — so nothing that already worked is being risked to add a drag.
- Behind that menu the drag is **armed** silently, by `armTouchDrag()`: pointer capture, the non-passive
  `touchmove` listener, the row index, the 15 s watchdog. Nothing visible, no payload, no selection
  change, and above all no refresh guard.
- The **first** travel past the 10 px slop decides, once and for good. `|dy| >= |dx|` → `liftTouchDrag()`:
  the menu closes, the guard is taken, the selection collapses, the payload is resolved, the row dims and
  the banner goes up, and everything from there is the drag exactly as it was already built.
  `|dx| > |dy|` → `endTouchDrag('sideways')`: the arming is thrown away, the menu is left standing, and —
  the point of the whole change — **nothing was ever `preventDefault()`ed**, so the stroke reaches
  Android's own arbitration untouched and the side menu can have it.
- A release without travel is now the *cheapest* path rather than the interesting one: `endTouchDrag('released')`
  takes the listener, the capture and the watchdog back off, and the menu the press opened simply stays.

Three consequences worth naming. First, `preventDefault()` moved behind a `touchDrag.lifted` gate: an
armed gesture blocks nothing at all, which is the only way a sideways move can reach the native layer,
and the harness pins that the first `preventDefault` in `onTouchDragMove` is the guarded one and the only
other is after `liftTouchDrag()`. Second, `endTouchDrag` must never touch the context menu — it is now
the end of two gestures whose whole point is that the menu stays open, and closing it is the *lift's* job,
done explicitly in `liftTouchDrag`. Third, the direction rule is a pure function,
`TouchDrag.firstMoveDirection(dx, dy, slop)`, built on `movedBeyond` so the slop gate cannot drift from
the long press's; the tie (a perfect diagonal) goes to vertical, because a refused swipe is one flick from
being re-tried and a refused lift is not.

The synthetic click needed nothing new, which is the quiet evidence that this order is the old one: the
adapter's swallower already eats the click after a fired long press, which is what keeps the note from
opening AND — since it `stopPropagation()`s at the document — what keeps that click from reaching the
menu now sitting under the finger and running one of its items.

The review round that followed left the state machine alone and spent itself on the two things that decide
whether the *next* device round is conclusive. First, 18b's failure list had survived the redesign unchanged
and was now wrong in a way that would have cost the feature: it read "the list scrolls under the finger"
as proof that Android had taken the gesture, and sent the operator to the load-time listener registration.
But the panel now prevents nothing for the whole 0-10 px armed window, on purpose, while Chromium starts
its own pan at roughly 8 - so a twitch before the lift is this design's expected behaviour on any device,
and the load-time registration cannot fix it, because the handler is declining to cancel those moves by
design. The operator would have run the cheap fix, seen the same twitch, and concluded the design was
dead. 18b now separates three failure shapes with three different remedies - the twitch (lower
`TOUCH_DRAG_SLOP`), the pan *after* the lift (the load-time registration), and no lift at all (the
registration, then the drag handle) - and one line of code makes the middle one name itself:
`onTouchDragMove` traces `drag-uncancelable` when the lifting move arrives non-cancelable, which is
Chromium saying it had already decided the sequence's blocking region before the listener existed. Second,
the e2e lifting step was picking its direction on "does the point stay inside the list", which let it park
the finger inside the drag's own edge auto-scroll band (32-72 px deep): the list would then scroll under a
still finger through the whole aim, and the drop would land wherever it had got to - failing like a bad
aim, the one misdiagnosis that file's header exists to prevent. It now steps towards the middle of the
list and refuses, by name, a landing point within 80 px of either edge. The rest was accuracy: the
`cancelLongPress` comment still justified itself by the deleted deferred menu (its real reader is
`longPress.fired`, which both click listeners consult after the cancel has run); the lift reached back into
`longPress.id` at a moment minutes of gesture after the arm had snapshotted everything else, so the arm now
takes `touchDrag.id` too and the lift touches no `longPress` field at all; and §2 of MOBILE.md was still
describing a hold that lifts.

A second review round caught that the band guard, as first written, was stricter than the hazard and
would have failed the very cases it was added to protect. It used a flat 80 px against *both* edges, but
the panel's band is `min(height/2, max(32, min(72, 0.15 x height)))` and, more to the point, a band only
bites where the scroller can still move that way: `edgeAutoscrollTick` stops the loop on the first frame
that does not change `scrollTop`, so at the top of an unscrolled list - which is exactly where `settle()`
parks every case, and where the first rows of the "Overdue" group sit - an upward auto-scroll moves
nothing at all. The flagship gap case would have thrown on a layout error before dragging anything. The
step now computes the band with `edgeAutoscrollStep`'s own arithmetic, treats a band as an obstacle only
when the list can actually scroll into it, and tries the other direction before giving up. The same round
found the new sideways case pressing at 75% of the row width - inside the notebook pill, which
`canLiftRow` refuses and whose own long press opens the notebook overlay - so the case could never have
armed the gesture whose sideways rule it exists to test; it presses mid-row now, clear of both the pill
and the tick circle. Two smaller things went with it: `armTouchDrag` no longer clears `touchDrag.guarded`
in place but ends any live gesture through the single `endTouchDrag('re-arm')` first, so "a taken guard is
always released" is a property of the shape rather than of an argument about which listener runs when;
and the peek case now asserts its menu *before* its unbounded pan, since any scroll dismisses the context
menu through the panel's own `document` listener and the case is not about that. That listener is also
why 18b-bis now names one thing that is **not** a failure: a stroke with any vertical component pans the
list and closes the menu without the drag having touched it, so only "the row lifted" and "the guard was
taken" decide that step.

A third round put the whole spec through Playwright for the first time since the redesign, and one case
came back red - the spec's, not the panel's. `the checkbox ring keeps its own gestures` opens the date
picker with a hold on the tick circle and then makes a vertical move, to prove the ring arms nothing
behind its menu. That move carries the touch past Chromium's tap slop, so the release synthesises no
click at all - and `longPress.fired`, which is cleared by the click the swallower eats, outlives its own
gesture. The case then dismissed the picker with Playwright's `.click()`, a MOUSE click: the adapter's
`pointerdown` returns on `event.pointerType === 'mouse'` before it can reset anything, so the stale flag
was still standing when that click arrived and the swallower ate the Cancel press instead. The overlay
stayed open and the case timed out on it.

The panel was left alone on purpose. On a phone the stale flag costs nothing, because every input that
can reach the swallower is a touch and the adapter clears `fired` at the very top of each touch
`pointerdown` - above the zone check and above the `#cockpitOverlay` return - so whatever the next tap
lands on, it consumes the leftover before it can be eaten. Releasing the flag earlier, on the
`pointerup`, the way the search suggestion list releases its own click arm (1.9.10), would buy nothing
there and would stake the make-or-break gesture on it: 18a needs `fired` STILL set when the release's
synthesised click arrives, or the menu the press had just opened would vanish under the finger. A mouse
click landing in the panel after a touch gesture is a desktop-host artefact and nothing a Pixel can
produce, so the fix is in the spec - the ring case dismisses the picker with a finger now, which is what
the device does anyway - and a new pin holds that reset above every early return in the `pointerdown`,
since the case rests on the ordering rather than merely benefiting from it.

### The second Pixel round: Android's own `contextmenu`, and the handler nobody was watching

The device answered again, and this time with a much sharper report. 18a passed — the hold opens the menu with
the finger still down. Then: keep holding and move up or down, and **the row lifts (it dims), but the menu does
not close** (it stays, or sometimes vanishes), **and the row is not moved between rows on release**. So the
redesign's own half worked: the gesture is being read, the lift happens, Android is not stealing the sequence.
Something else was putting the menu back.

It was the rows themselves. Every to-do row is rendered with an inline
`oncontextmenu="onTodoContextMenu(event, id)"` and every note row with `onNoteContextMenu` (`src/core/formats.ts`,
the list rows and the week cards) — markup that predates the mobile phase entirely and exists for the desktop
right click. Android's native long press fires a **real `contextmenu`** on whatever is under the finger, and the
panel's only suppression of it was scoped to `#searchSuggestions`: the belt added in 1.9.8 for the search
dropdown's own native-callout problem. So on a row the event went straight through to the inline handler, which
called `showNoteContextMenu` behind the long-press adapter's back.

The nasty part is the timing, because it is **the device's, not ours**: Android's long press is governed by the
"Touch & hold delay" accessibility setting *and* by Chrome's own ~500 ms, both independent of our adapter's
500 ms timer. So the platform's `contextmenu` can arrive **before** the fire (a second menu opening over the
first — which is very plausibly what the FIRST round felt as "a conflict with the side menu on the long press",
and would mean that diagnosis was half right about the symptom and wrong about the cause), or **after** the lift
has already run `hideNoteContextMenu()` — which re-opens a menu over a lifted row, exactly the reported "the menu
does not close". And a menu re-opened under the finger is also what stops the drop: `#noteContextMenu` is a
`position: fixed` element on `<body>`, so the release lands on IT rather than on a row or a gap, the resolver
finds no target, and the to-do is not moved. One cause, both halves of the report.

None of it appeared in the gesture trace, and that is the second lesson of the round after the trace's own
blindness in the first: a row's inline handler is on no traced path, so the panel was doing something visible on
screen with nothing whatsoever to say about it.

The fix is one line of scope and one word of API. The mobile `contextmenu` listener now refuses the event for
**every** target — rows, headings, the list, the body alike — and calls `stopImmediatePropagation()` as well as
`preventDefault()`. That second call is the whole point: `preventDefault()` cancels the *native* menu and the
selection callout, but an inline `oncontextmenu` is a listener like any other and runs anyway. Stopping the event
dead in the capture phase, at the document, is what makes the long-press adapter the only way a touch can open a
context menu. Desktop returns on the listener's first line, so a right click there is byte-identical.

The review round that followed found the one thing "panel-wide" swept up that it should not have: **text fields**.
The panel has real ones on mobile — the search box, the notebook filter, the alarm overlay's date and time — and
Android raises the text-selection handles and the **Paste / Select-all bar** through this same `contextmenu`
event, which in a field on a phone is the only way to paste. Cancelling it there would have been a regression on
exactly the target platform, invisible to the harness and to 18a/18b (the drag would have passed while the search
box quietly lost its paste). So the listener exempts a *kind of element* rather than a zone of the panel's, and
past the desktop line that exemption is now the listener's ONLY early return, with the pin asserting that count
rather than a spelling: the version it replaced forbade an `if`-shaped gate, which a ternary early-return would
have walked straight through while re-introducing exactly the scoping the pin exists to forbid. Step 18 gained a
device check of its own (18j-bis: hold inside the search box, the Paste bar must appear).

**The third review round found what "a kind of element" had let back in**, on the tick circle of every to-do row.
The exemption was first written as `input, textarea, select, [contenteditable]`, justified by "none of those
carries an inline `oncontextmenu`, none is a drag source, and none is a zone the adapter recognises" — and two of
those three claims are false for the one element that selector unavoidably catches. `input.todo-checkbox` is the
FIRST CHILD of the `<div class="todo" … oncontextmenu="onTodoContextMenu(…)">` it belongs to (`formats.ts`, list
rows and week cards alike), the exemption returned *before* `stopImmediatePropagation()`, and the event bubbles
from the circle to the row's own handler — whose first branch IS the circle: selection rewritten, then
`requestAlarm` → `openAlarmOverlay`. On mobile that circle is deliberately grown to a 40 px tap target, so it is
one of the panel's primary long-press zones rather than a sliver, and it is the zone step 18j exercises. Neither
belt covers it: the checkbox branch never reaches `showNoteContextMenu`, so the `touchDrag.active` guard is not
on that path, and `canLiftRow` refuses the circle so nothing arms. The failure is this round's own bug narrowed
to one circle — hold the ring, our adapter opens the picker, and Android's own `contextmenu` opens it a second
time at a moment the device's "Touch & hold delay" picks; `openAlarmOverlay` has no re-entry guard, so the second
call rebuilds the overlay and discards a date or time already typed. The exemption now has two teeth, and each is
load-bearing rather than defensive: the input branch excludes `[type="checkbox"]` and `[type="radio"]` (neither
takes text, so neither raises the Paste bar the exemption exists for), and no exemption may reach INSIDE an
element carrying an inline handler (`.todo, h2[data-todo-ids]`) — whatever control a row grows next. Both
selectors are named once, as `CONTEXTMENU_TEXT_FIELD` and `CONTEXTMENU_HANDLER_ZONE`, and the harness pins what
they MEAN (it reads `formats.ts` to prove the circle really is an `<input>` nested inside the handler, then
decomposes each selector) rather than one spelling of them. The e2e case that dispatched a synthetic `contextmenu`
on a row and on the search box now dispatches a third on the row's circle — a target that is a *child* of the
handler-carrying element, which is the whole shape of the hole — and asserts both that it is cancelled and that
no `#cockpitOverlay` opened. The same round tightened the trace's zone words to the adapter's own vocabulary:
`row` is `.todo[data-todo-id]`, `note` is `.todo[data-note-id]` (a note row opens a different menu and is no drag
source), `heading` is `h2[data-todo-ids]` — a bare `h2` carries no handler — and everything else is `other`. A
strip meant to be read literally on a device is worth only as much as the words on it.

The inline-handler inventory was one short as well: `src/core/html.ts` renders group headings with
`oncontextmenu="onHeadingContextMenu(event)"`, a fourth handler outside `formats.ts`. The capture listener always
covered it (zone `heading`), but the pin counted three and the docs named two kinds; both now count four. The
*belt* stays asymmetric on purpose — `onHeadingContextMenu` never reaches `showNoteContextMenu`, so a heading has
the capture listener only, which is right for something that is not a drag source and opens the alarm picker
rather than a menu.

A belt went on those braces at the other end, in `showNoteContextMenu`: while a touch gesture owns the finger —
armed behind the menu, or lifted into the drag — any other caller is turned away (`menu-blocked`) **before** the
function's own `hideNoteContextMenu()` can run, which is the other half of the report (the menu that "sometimes
vanishes" is a blocked opener tidying up on its way in). What makes `touchDrag.active` a sufficient test is the
fire's ORDER, which the redesign had already fixed for its own reasons: `onLongPressFire` opens the menu *before*
`armTouchDrag()`, so the adapter's own call is the one call in the panel that finds the flag false. That order is
now load-bearing rather than merely tidy, and it is pinned from both sides.

The drop path got the trace it should have had from the start. `drag-drop:between` and `drag-drop:date` said only
that a release had resolved *something*; they now carry **what is about to be written** — four characters of each
neighbour id (`-` for the end of a group), or the `[data-drop]` date verbatim — and are followed by
`drag-drop:posted` once the `postMessage` call has been made (it is asynchronous and `void`-prefixed, so that
code says the post was issued without throwing, not that the host has written anything — the docs say so in as
many words, since a device reader must not read a landed write out of it). A drop into the wrong gap, a correct drop that was never posted,
and a release that reached no target at all were three states with one code between them; they are three codes
now, the last being `drag-release:no-target`, which is deliberately NOT one of the `drag-cancel:` family: that end
is the user's own doing (the banner said "release to cancel" and they did), while every remaining cancel is the
platform taking the gesture away. Every end of the drag still speaks exactly once.

### The third Pixel round: Android's own drag underneath everything else

Four findings came back, and for a day they read as four bugs: *"the context menu doesn't appear at all on the
long press"*; *"broken: the mobile multi-selection - long-hold selects one note, then taps on other notes select
them all too"*; *"moving one note doesn't land between other notes, only on headings, as before"*; and *"some
tolerance for hold and move is needed: I hold the note and it is moving a little straight away, so it is probably
always considered as moving"*. The gesture trace was on, and the strip for a failed drag read
`contextmenu-suppressed:row` and then **nothing** - no `menu-open`, ever. The screenshot showed why: a
**translucent copy of the pressed row floating below the finger**. That is not anything this panel draws. It is
Android's own HTML5 **drag image**.

So the belief this feature was built on was simply wrong, and it was written into the source: "Android's WebView
fires no HTML5 drag at all". It does. A long press on a `draggable` element starts a native drag - `dragstart`
fires (the desktop `onTodoDragStart` ran, selecting the row and dimming the payload), the platform floats its drag
image under the finger, and the touch sequence is **cancelled**, which takes the panel's own 500 ms timer with it.
Every one of the four reports follows from that single fact: no menu opens and nothing arms (finding 1); the row
"moves a little straight away" because the drag image is following the finger (finding 4); a drop onto a heading
still works because the NATIVE drag finds the heading's inline `ondrop` - the desktop path - while a gap needs the
touch path that never started (finding 3); and the pressed row is left selected by `onTodoDragStart`, so later taps
look like they are adding to a selection (finding 2). The panel had been fighting a phantom for two rounds: the
gesture was never being read at all on those presses.

The fix is a subtraction in the markup. `renderTodoRowHtml` takes a new `nativeDrag: false` for a mobile row and
`renderWeekCard` applies the same rule to a card: no `draggable` attribute, no `ondragstart`, no `ondragend`, **and
nothing else changed** - the selection `onmousedown` stays, which is the whole difference between this and the
peek's `draggable: false`. The harness proves that difference rather than describing it: a mobile row is asserted
to be the desktop row **minus exactly those three things, byte for byte**, so a future "no drag on mobile" edit
cannot quietly take the row's selection, its `oncontextmenu` or its `onclick` with it and disable half the phone's
panel. Two belts behind the subtraction, because this failure is silent: `-webkit-user-drag: none` on
`.cockpit-mobile .todo`, which is what the WebView reads before it decides an element can be picked up, and a
**capturing document `dragstart` listener** that cancels every drag on mobile and traces `native-dragstart`, so the
next strip says whether Android is still trying. `onTodoDragStart` returns on `IS_MOBILE` before it touches the
selection.

**The tolerance** (finding 4, and half of finding 1) was a real second bug underneath the first, and it is
arithmetic. The press survives a hold only within 10 px of the **press point**, and the lift fired at 10 px
measured from that **same origin** - so at the instant the menu opened the finger could already be sitting one
pixel from its own lift threshold, and any drift lifted the row and closed the menu in the frame after it appeared.
Both halves are fixed rather than one. The travel is now measured from the **fire point** - where the finger was
when the menu opened, kept in `longPress.lastX/lastY` because the fire has no event of its own - and it has to pass
`TOUCH_DRAG_LIFT_PX`, a threshold of its own. The pure rule the first round introduced as
`firstMoveDirection(dx, dy, slop)` is `liftDecision(dx, dy, threshold)` now: the same arithmetic under a name that
says which of the two thresholds it is being asked about. It was set at 24 px while the native drag was still in the picture
(part of what looked like drift was the platform pulling its drag image around) and is **20** now that it is gone:
twice the press's own gate, about twice Android's ~8 dp touch slop, and still under half a 40 px mobile row, so a
deliberate stroke crosses it at once. There is deliberately no settle window - nothing shows the fire itself jitters
the coordinates, and a window in which travel is ignored is also a window in which a drag cannot be started. The
armed phase now also `preventDefault()`s **every** touchmove, where it used to prevent nothing until the lift: an
un-prevented pan drags every row out from under the just-opened menu and fires the document `scroll` listener that
closes it, which is a second, lift-independent route to "no menu". The sideways rule survives that because Joplin's
side-menu responder is on the **native** side of the WebView - this document's `preventDefault()` cancels this
document's own default and nothing beyond it. That is a claim about the platform, so it is written down as one and
18b-bis is what checks it. And a third route to a missing menu, unrelated to either: a gesture whose `pointerup`
never arrived sits there `active`, and `showNoteContextMenu` turns every opener away for up to the 15 s watchdog.
The adapter's own pointerdown now ends that gesture through the single end (`drag-cancel:stale-pointer`) - and the
review round below is why that reset is written on `event.isPrimary` rather than on a pointer id.

**The selection** (finding 2) had no feature to repair: there is no mobile multi-select of rows, on this branch or
on main. A row carries `onmousedown` and `onclick` and no touch handler at all, Shift and Ctrl are unreachable from
a finger, and the shared `RowSelection` rules therefore answer either "the pressed row alone" or "the multi-set you
already had", while a click always collapses. What the branch had broken was the other direction: `liftTouchDrag`
cleared `selectedRowIDs` and put the pressed row in it on **every** lift, and with the lift firing on nearly every
hold (see the tolerance above) a hold left a row painted `-selected` that the user had not selected and nothing took
back - sitting there while the editor-tracking highlight moved with each tap, which is what a selection that grows
looks like. The rule now is `onTodoDragStart`'s, verbatim: a drag from a row **outside** the selection makes that row
the selection; a drag from a row **inside** it sweeps the whole set and changes nothing. The payload is
`schedulableSelection()` either way, every payload row dims rather than only the row under the finger, the banner
says "Moving 3 to-dos" rather than picking one title out of three, and the one end undims them all. The arm touches
the selection not at all, and neither do the ends that took nothing. Whether a phone even delivers the compatibility
mouse events those rules run on is a platform question this repo cannot answer from its own source, so `onRowPressed`
and `onRowClicked` now trace on mobile with the resulting size (`row-press:<id> n=2`), and the next round's strip can
settle it.

**The gap** (finding 3) was already half-explained by the native drag, but the resolution was tightened to the rule
it was always meant to have, because the previous strip could not have told us which of five refusals it was hitting.
The geometry is **authoritative for rows**: `elementFromPoint` is asked exactly two questions - is there a
`[data-drop]` here, is there an `h2` here - and its answer to anything else vetoes nothing, since on a phone the
banner, the trace strip, a menu and the dragged row itself all float over the rows. (Both floating elements were
already `pointer-events: none`; that is now pinned rather than assumed.) Each refusal is named where it is decided -
`outside`, `refused-heading`, `no-row`, `no-info`, `both-null` - the resolver has no bare `return null` left, a change
of refusal re-traces (two refusals for different reasons are not the same answer), and the release carries the
standing one out with it: `drag-release:no-target:no-row y=612 rows=23`. The index is verified before it is read as
well: `syncRowIndex` shifts the boxes, which is exact for a scroll and for nothing else, so the CANDIDATE row's live
box is checked against the indexed one - one `getBoundingClientRect()` per lookup - and more than
`ROW_INDEX_TOLERANCE_PX` apart rebuilds and re-searches; with no candidate the cheap question asked instead is
whether the list still holds the number of rows it was measured with. The trace ring holds 12 to fit the reasons.

A successful 18b now reads `menu-open > drag-lift n=1 > drag-target:after > drag-drop:between a1b2|c3d4 >
drag-drop:posted`, and a refused gap says which refusal it was rather than leaving the next round to guess.

**The review round after it caught a fix that could not fire.** The stale-gesture reset above was written as
`event.pointerId === touchDrag.pointerId`, on a stated belief that one finger pressing twice is handed the same id.
Blink hands every touch point a **fresh** id and does not reuse the last one, so on the device that comparison is
never true: the reset was dead code, and the route to "the context menu doesn't appear at all" it was added to
close stayed open. It is written on **`event.isPrimary`** now - a press that begins with no other finger on the
glass, which a gesture still holding one cannot be joined by - so it needs no claim about ids at all, and the one
claim it does rest on is checked on the phone (new step 18f-ter) instead of asserted in a comment. The press itself
is deliberately not cancelled: it is the user's next hold, and what keeps it alive is the registration order - the
adapter's pointerdown runs before the drag's second-pointer listener, which then returns at its own guard rather
than cancelling the press it was just rescued for. That order is pinned. In the same round the lift stopped writing
`lastClickedRowID` and `lastSelectionInteractionID`: they are a **click**'s Shift-range anchors, `onTodoDragStart`
writes neither, and "verbatim" has to be a claim about what is not written as much as about what is - so the pin
now asserts their absence, against `onTodoDragStart`'s own body so it retires honestly if that ever changes. Two of
the round's own tests were also proving less than they read as. The e2e check that the drag banner and trace strip
are `pointer-events: none` ran **after** the release, and `hideDragBanner()` removes the banner at every end, so it
was comparing `'none'` with `'none'` for two elements that were not on the page - deleting the CSS rule would have
left it green; it is read while the row is still lifted now, and asserts the element is there before it reads its
style. The tolerance case drifted 12 px from a fire point 8 px below the press point, which is exactly the
threshold from the press point and `movedBeyond` is strictly greater, so a build that regressed only the **origin**
would have passed it: 13 px makes that travel 21 and the case proves both halves. And the multi-selection case had
seeded three new dated rows, which push the "No Due Date" heading - which another case needs on screen at scrollTop
0 - three rows further down; it reuses three rows already in the fixture now, by the file's own aliasing rule, so
this round's e2e geometry is exactly the one the file was last proven green on.

**The Pixel round** is step 18 of MOBILE.md's checklist, with the trace ON. 18a is now "the menu opens
with the finger still down"; **18b** is the one that decides the design — keep holding and move up or
down: the menu must close, the row must lift, and the list must not scroll; and **18b-bis** is its other
half — move sideways instead, and nothing may lift while the menu stays and the side menu gets its
stroke. If 18b still fails, the cheap fix (registering the `touchmove` listener once at load) comes
first, and only then the drag-handle fallback.

Suite: 359 harness checks, all passing - the closing round below rewrote one more in place (the gesture-trace
pin, which now pins `public: false` as well) and added none - and Playwright's `globalTimeout` went 25 → 30
minutes with the CI job's cap 28 → 40, because `e2e/mobile-drag.spec.ts` has since grown to twenty cases whose
`beforeAll` seeds ~100 to-dos while main alone already ran 82 tests in ~12 minutes: the same relationship as
before, the suite's own cap ending a stuck run gracefully with its report written, the job's cap only the
backstop behind it. (The review round above rewrote three checks in place and added no new
ones - the stale reset pinned on `isPrimary` and refused on the pointer id, the registration order the rescued
press depends on, the two selection anchors the lift must not write, and a table row in the `liftDecision` pin that
had reduced to `X === X` and now asserts what it meant). Two further mutations were run for those: restoring the
pointer-id comparison fails "a stale gesture is cleared by the next press that begins alone", and writing
`lastClickedRowID` at the lift again fails "the lift respects the selection instead of collapsing it". 351 before
the THIRD PIXEL ROUND above, plus 8: three at the MARKUP,
which is where that round's fix lives - a mobile list row and a mobile week card carry no draggable attribute and
no drag handlers, nothing anywhere in a mobile panel does, and the mobile row is the desktop row minus exactly
those and nothing else - one for the two belts behind it (the capturing dragstart listener with its trace code,
the `-webkit-user-drag` rule, and `onTodoDragStart` refusing before it writes the selection), and four inside the
three pins the earlier partial commits added for the tolerance, the selection and the geometric gap, which were
rewritten in place rather than duplicated: the lift measured from `longPress.lastX/lastY` past a threshold of its
own with `TOUCH_DRAG_SLOP` absent from the decision, the single unguarded `preventDefault()` before the two-finger
bail, the lift's selection rule compared against `onTodoDragStart`'s rather than described twice, and
`resolveDragTarget`'s five named refusals with no `return null` left. Both thresholds are now read off the panel
source by the pure checks, so a change to either cannot leave them proving things about a number the gesture no
longer uses. Five mutations were run against the round's own pins, each failing exactly what names it: restoring
`draggable="true"` on mobile rows fails all three markup pins - the list row, the week card, and the byte-for-byte
difference - each by its own message, which is what says the three are independent rather than one assertion
written out three times; measuring the lift from the press point again fails "the
lift is measured from the FIRE point, past a threshold of its own"; dropping the armed `preventDefault()` fails
"the touchmove listener is NON-PASSIVE, and prevents the pan from the ARM"; collapsing the selection at the lift
again fails "the lift respects the selection instead of collapsing it"; and letting a non-list element under the
finger veto the gap fails "the GEOMETRY is authoritative for a gap". The e2e file grew six cases and two travel
constants - the lifting step is sized against the new threshold rather than the old slop, and a drift constant
that must decide nothing. One thing that file deliberately does NOT claim is the markup: the row HTML is rendered
by the host from its own `isMobile`, and the host under that spec is a desktop Joplin, so its native-drag case
takes the harder half instead - a row that really is draggable, in a webview that believes it is mobile, where a
dragstart must still be cancelled, lift nothing, and never reach the selection rewrite.)

The 351 it grew from: 350 before the SECOND PIXEL ROUND above, plus 1: the panel-wide contextmenu
suppression and the menu guard, pinned together with the fire order that makes the guard sufficient, the
editable-field exemption and the fields it exists for, and the four inline handlers (`formats.ts` and
`html.ts`) that are the hazard — the pin asserts those exist, so it retires itself honestly
if the markup ever stops emitting them. Two existing pins were rewritten in place rather than added to: the
suggestion list's contextmenu pin now asserts the ABSENCE of its own old `#searchSuggestions` scope, and the
trace pin carries the four new codes and the drop path's before/after pair. Four more mutations were run against
the round's own pins, each failing exactly the pin that names it: restoring the `#searchSuggestions`-only
condition fails "the suppression must NOT be scoped to the suggestion list any more" (and the rewritten
suggestion-list pin, which now names the same regression from the other side); dropping
`stopImmediatePropagation()` fails "the event must be stopped dead, or preventDefault alone leaves the inline
oncontextmenu handlers to run"; removing the `showNoteContextMenu` guard fails "a live touch gesture must block
any other opener of the context menu"; and swapping the fire's order so the arm runs before the menu fails "the
fire must open the menu BEFORE it arms the drag" twice over — in the new pin and in the redesign's own. That
last one is the interesting mutation: with the arm first, `touchDrag.active` would be true on the adapter's own
call and the guard would block the menu the hold exists to open, so the two changes hold each other up. A fifth
was run for the review round's fix — deleting the text-field exemption fails "that one return is the
text-field exemption", and re-scoping it as a ternary instead fails the early-return count, which is the
mutation the pin it replaced would have missed. Four more for the third round's, three of them
restoring the hole it closed and each caught by a DIFFERENT pin, which is what says the two teeth are pinned
independently rather than by one string: widening `CONTEXTMENU_TEXT_FIELD` back to a bare `input` fails "a
checkbox takes no text, raises no Paste bar and (for the checkbox) IS a row's tick circle"; dropping `.todo` from
`CONTEXTMENU_HANDLER_ZONE` fails "every to-do row, week card and note row is a .todo and every one of them
carries an inline oncontextmenu"; dropping the `!el.closest(CONTEXTMENU_HANDLER_ZONE)` conjunct altogether fails
"that one return is the text-field exemption"; and loosening the trace's zone words back to `.todo` / `h2` fails
"the zone word must be told apart by .todo[data-todo-id]". The harness count is unchanged at 351 across both
review rounds: every one of these assertions went inside the round's existing pin rather than into a new check.)

How the 350 it grew from was reached, and what was already proved by mutation, is unchanged below. 350 (347
before the redesign, plus 3: one driving the new pure
`firstMoveDirection` — including a grid sweep proving its slop gate cannot disagree with `movedBeyond` —
and two pinning the new order, the menu-before-arm fire with an arm that takes nothing, and the
first-move rule with the lift that closes the menu and takes the guard; the pins that encoded the old
order were rewritten in place, so the rest of the count is unchanged; the review rounds added
assertions inside those blocks rather than blocks of their own, so 350 has held since). Ten mutations
were run against it - six kinds in the first pass (seven edits: the sideways one was tried in two
places), three more for the pins the second round changed, and one for the third's - and each failed the
pins that name it:
taking the guard at the arm instead of at the lift ("the hold opens the MENU first...", "the FIRST move
decides...", "the drop message is posted BEFORE the guard release"), calling `preventDefault()` while merely armed ("the touchmove listener is NON-PASSIVE..."),
treating a sideways-first move as vertical both in the module ("touchDrag.firstMoveDirection...") and by
deleting the panel's bail ("the FIRST move decides...", "EVERY exit routes through that one end"), letting
a release-without-travel skip `endTouchDrag` so the `touchmove` listener outlives the gesture ("EVERY exit
routes through that one end", "a release that never moved tears the arming down..."), dropping the
`drag-uncancelable` trace on the lifting move ("the touchmove listener is NON-PASSIVE...", "the trace falls
back to the sticky toast...") and having the lift read `longPress.id` instead of the arm's snapshot ("the
hold opens the MENU first..."), and moving the `pointerdown`'s `fired` reset below its `#cockpitOverlay`
return ("a release that never moved tears the arming down..."). The second round's three: moving `armTouchDrag()` out of the fire's
`todo` branch into the else-if chain, which the old ordering-only pin let through and the containment
slice now catches ("the arm refuses the tick circle..."); deleting the arm's `endTouchDrag('re-arm')`
("the hold opens the MENU first..."); and giving `.todo.-dragging` a `padding-left`, which would move
every row under the index the arm had already measured ("panel.css touch drag..."). Playwright:
`e2e/mobile-drag.spec.ts` was fourteen tests at the end of THIS round (twelve before it, plus two for Android's `contextmenu`:
one dispatching the event on a mobile-mode row and asserting it is `defaultPrevented` and opens NO
`#noteContextMenu` while the row still carries the inline handler that would have opened one, and one firing it
in the middle of a LIFTED drag — by the event and again by calling the row's own handler outright, which is what
an inline handler that survived would do — and then completing the drop, which must still land the to-do
strictly between its new neighbours as read back from Joplin. The event is synthetic in both, deliberately: what
is under test is the event PATH, which a dispatched `MouseEvent` exercises exactly, while the gesture that
produces it on the device is Android's and no harness of ours can make Chromium under Xvfb emit it. The gesture
halves are real CDP touch as everywhere else in the file.) Of the twelve that came before, the verifier ran the
file for the first time since the redesign and got eleven green, the ring case red for the spec reason above and
fixed there; the file is not re-run here — that is the verifier's, and the two new cases have never been run.
(The rounds after this one took the file to its shipped twenty, which is the number the `globalTimeout` note
above is sized for; fourteen is this round's count, not v2.3.0's.)

**The fourth Pixel round passed, and the trace goes quiet.** 18a: the hold opens the to-do's context menu
with the finger still down. 18b, the step the whole design rested on: keep holding and move, and the row
lifts — Android's compositor honours the cancelled `touchmove`, the list does not pan under the finger, and
neither the cheap fix (registering the listener once at load) nor the drag-handle fallback is needed. And a
gap drop landed: the to-do came back from Joplin due strictly between its new neighbours. That is the
gesture end to end on a real device, which is what four rounds were for.

So the diagnostic that got us there leaves the Settings screen at the owner's request. `gestureTrace` is now
registered `public: false` in `src/core/settings.ts`: Joplin keeps the setting, it still defaults to OFF,
`panel.ts` still reads it into the search-data island and every trace point in `panelWebview.js` is still
compiled in — it is simply never offered to a user, who has no reason to be shown a strip of `drag-target:`
codes. **Nothing was deleted.** The next device round turns the public flag back on in a dev build, rebuilds
and sideloads, and the trace is exactly what it was for these four rounds; MOBILE.md §7 and every checklist
step that said "Settings → Cockpit" now say that instead. The harness pin for the setting was rewritten in
place rather than dropped — it asserts the hidden shape (`public: false`, and no enabled spelling left in the
block to contradict it) on top of everything it already asserted about the default, the type, the island and
the reader — so the count stays at 359, and README's settings list, which describes the Settings screen,
loses the bullet that is no longer on it.

**The merge review, and the numbers it caught.** The independent read of the merge found one real defect: the
"Where the trace is now" paragraph had been spliced into the MIDDLE of a sentence in MOBILE.md §7 — the line
ending "...told apart at a glance, which is the whole" was cut off from "job of the trace on the device", and
with no blank line between them the rendered Markdown ran the broken half into the new bold paragraph. The
block now sits after the ring-of-12 paragraph that used to be interrupted, and the sentence reads as one line
again. That is the one doc the next device round reads end to end, so it is the one that had to be right.
Three counts were wrong with it. `playwright.config.ts` justified the 25 → 30 minute cap with "sixteen cases"
while `e2e/mobile-drag.spec.ts` holds twenty (`test()` calls, none skipped) — ironic in a comment whose other
half was fixing stale numbers, and now twenty, matching the `globalTimeout` note in this entry. The v2.3.0
entry also said the spec "is fourteen tests now"; that was true of the round it describes and stale by the
time the entry shipped, so it now says *was*, at the end of THAT round, with a clause pointing at the shipped
twenty. And the hidden setting's label had grown a "(diagnostic, hidden - see src/core/settings.ts)" suffix —
text no user can ever reach, pointing a developer at the file they would already be reading, and actively
wrong in the dev build where the flip makes it visible again; it is back to the shipped "(diagnostic)". Two
things the review raised were documented rather than coded. A user who turned the trace ON in a shipped build
(public from 1.9.10 through 2.2.1) keeps their stored `true` with no switch left to turn it off: a forced
`setValue(false)` on upgrade would have to be gated or it would stamp out the dev flip the next device round
depends on, and the population is mobile users who deliberately enabled a diagnostic on a sideload, so §7
names the case instead of fixing it. And the dev-build recipe now says why it stops at `npm run dist`: with
`public: true` in place the harness pin that holds the setting off the Settings screen fails BY DESIGN, which
is a confused minute saved for whoever runs the next round.

## 2026-09-03 — v2.4.0: commands for Whereabouts

Cockpit gains two commands it never calls itself. The Whereabouts plugin puts a notebook chip under the note
title; its left click runs core's `openNote` and then fires `joplin.commands.execute('cockpit.filterByNotebook',
folderId)`, its double click reveals the note in Joplin's own list and then fires
`joplin.commands.execute('cockpit.revealNote', noteId)`. Both are fire-and-forget over there and every failure is
swallowed — `CommandService` throws on an unknown name, and Whereabouts must work identically with and without
Cockpit — so **the two names ARE the contract**. Renaming one here does not break a build anywhere; it silently
stops the integration working, which is why the harness pins the two strings verbatim with a comment saying who
calls them, and pins the whole registration set beside them so a command added or dropped is a deliberate edit of
one line. They are namespaced (`cockpit.`, unlike the three plain names this plugin has carried since Agenda),
labelled so the command palette can reach them, and given no menu or toolbar item: neither is useful without an
argument.

**`cockpit.filterByNotebook` is the dropdown, without the dropdown.** The panel's own `notebookFilterChanged`
branch used to write the three lines of state itself; it and the command now share one exported
`setNotebookFilter`, so the two routes cannot drift apart — a source pin asserts the branch calls it and assigns
nothing. `""` or a missing argument clears the filter, exactly as the dropdown's own "All notebooks" row does. An
id the notebook map does not hold is a **no-op, not a clear**: a caller that has lost track of a notebook (a
deleted one, a stale chip) must not silently blank the filter the user is working in, and the panel is not
repainted for it either. The saved profile is untouched — the filter is where the user has navigated to, not a
setting — and since the whole thing is state plus one refresh, with no panel show or hide anywhere in it, it
behaves identically on the mobile panel tab.

**`cockpit.revealNote` is a cascade, and the last step is the interesting one.** Desktop only, for exactly the
reason `togglePanelVisibility` is: on mobile the panel is a tab inside Joplin's own plugin-panel dialog, which
the user opens and closes, so a plugin that shows or hides it there is fighting the app — a mobile reveal
therefore does nothing at all rather than half of it. On desktop the note is read first (five fields), so an id
that resolves to nothing leaves everything exactly as it was; a hidden panel is then shown, because
`refreshPanelData` does no work while the panel is hidden and every render below would otherwise paint nothing.
Then: (a) the note already renders — nothing about the view changes; (b) it does not, so the filter switches to
the note's OWN notebook and the typed search is cleared (the two live states the panel's own controls write; no
profile is switched and none is written); (c) it *still* cannot be listed, and this is the case the owner had to
call.

A plain note under a to-dos-only profile, a completed to-do the completed switches hide, an item the profile's
own `searchCriteria` excludes, a note inside an excluded notebook: no filter can put any of those on screen. The
two obvious answers were **do nothing** — which leaves the user staring at a panel that did not answer a request
they made deliberately from another plugin — and **a toast**, which tells them about a note instead of showing
it. The owner chose neither: the note is **pinned below the list as the same read-only peek row the "results
outside current filters" section already draws**, under its own heading, taking the muted `-excluded` heading
variant when it lives in an excluded notebook — the one case where the panel is showing something the user
deliberately hid, and should say so. It is not draggable, not selectable, and openable, exactly like every other
peek row, because it is literally `renderPeekRows`.

**"Would render" is never re-implemented.** The membership question — profile search criteria, typed search text,
notebook filter with its descendants, the exclusion boundary, `showNotes`, the four completed switches — already
has one answer in this codebase, and a second copy of it in the reveal would rot within a release. So each step
of the cascade simply *renders* and then asks the produced markup whether the row is in it
(`renderedRowIsListed`, a substring test on `lastRenderedHtml`, which holds the current markup whether the paint
happened or the equality guard suppressed it). The cost is up to three renders for the worst case and exactly one
for the common one; the benefit is that the reveal cannot disagree with the panel about what the panel shows.

**The flash rides in the markup, not in a message.** The revealed row is scrolled to centre and flashed for ~1.5s
with `.todo.-revealed` — distinct from `.-selected` on purpose, since the revealed note is usually *also* the
note the editor just opened and therefore already wears that highlight (Whereabouts' left click opens it, which
reaches the panel through `trackEditorNoteSelection` as it always has). The obvious implementation — post a
message after the render — races the render it is about: the row may only exist in a paint that has not landed
yet, and on mobile a `setHtml` is a full webview reload that eats the message. So the host embeds
`data-reveal-id` (a sequence number) and `data-reveal-note` on the `.todos` container, and `reconcile()` consumes
a marker **once, and only on a render that actually holds the row** — the earlier paints of the cascade carry the
same marker without the row and deliberately leave it unclaimed. The marker is part of the equality-compared
content, so a new reveal gets past the guard even when the view is otherwise byte-identical, while an unchanged
marker leaves the guard exactly as strict as it was. The scroll waits two frames, because `restoreTodosScroll`
puts the list back where the user had it on the next frame and would otherwise undo it, and then records itself
as the remembered position so the following background refresh does not take the revealed row straight back off
screen.

**The pin's lifecycle is the user's, not the timer's.** It is host-held state re-emitted by every render, so a
sync landing, a tick or the 60-second backstop leave it alone; it goes when the user moves on — a profile switch,
a notebook change (from either route), a search commit, the next reveal, and opening the pinned row itself, which
is the one clear that needs a repaint of its own since opening a note mutates nothing.

**e2e turned out to be feasible, which was not the expectation.** A plugin command that takes an ARGUMENT has no
in-app trigger a spec can click: Joplin's command palette runs a registered command but passes it nothing, and
the renderer is a webpack bundle whose own services `window.require` cannot reach — it resolves real node modules
(`electron`, `@electron/remote`, which is how `activateJoplinMenuItem` already works) but any `@joplin` module
would come back as a second, unconnected copy whose singletons know nothing of the running app. Reading the
packaged AppImage settled it: Joplin publishes the running instances itself — `window.joplin = { commandService,
pluginService, bridge, ... }` — in an app-startup step gated on `Setting.value('env') === 'dev'`, and `--env dev`
is a flag its own parser accepts. So `launchJoplin` grew an `envDev` option used by this one spec, and one helper
executes a command through the very `CommandService` entry point a plugin's `joplin.commands.execute` lands in.
`e2e/whereabouts-commands.spec.ts` holds three cases: `filterByNotebook` filters the panel and `""` clears it;
`revealNote` on a note outside the filter switches the filter to its notebook and its row is seen carrying the
flash class (watched with a `MutationObserver` installed before the call, since ~1.5s is too short to poll for);
and `revealNote` on a plain note under a to-dos-only profile pins the peek row. **None of it has been run here** —
e2e is the verifier's, and this spec is the first in the suite to start Joplin with a Joplin flag, so it is also
the first thing to look at if the file misbehaves; the owner has Whereabouts installed and checks the pair by
hand besides.

Suite: 375 harness checks (sixteen new), all passing. Sixteen because the reveal is mostly *behaviour*: the two
command names and the full registration set; four for `filterByNotebook` (filter and mark, `""` and no argument,
the unknown-id no-op, and the shared write plus "no setting or profile written"); eight for `revealNote` (already
in view, the notebook switch with the search cleared, the pinned peek row, the `-excluded` heading, survival
across a sync refresh, all five clears, the hidden panel, the unresolvable id) plus the mobile case; and two
source pins for what the Node harness cannot execute — that `reconcile()` claims the marker after the
row-not-found return and never twice, and that the flash class is distinct from `-selected` and changes no row
box. `panels.visible`/`show` became stateful in `test/harness.js` (an unknown handle is still visible, as it
always answered), which is what made the hidden-panel case writable. Five mutations were run against the pins and
each was caught: renaming a command (the contract pin, plus every case that executes it), making
`filterByNotebook` write `profile.notebook` (the "neither touches the profile" pin), making `revealNote` clear
the filter instead of switching it to the note's notebook, dropping the pin on a background refresh, and letting
`revealNote` act on mobile — the last three each by exactly the one pin written for them. Playwright: 112 tests in
18 files now (105 run, 7 opt-in showcase captures), three of them new here and none of them run in this pass.

## 2026-09-03 — v2.5.0: the note title bar — due date on hover, the bell opens Cockpit's picker

Two small owner requests about the same three square centimetres of Joplin's UI, the note title bar. Both are
desktop-only, both ship **off** by default, and both say "takes effect after a Joplin restart" — which is not
politeness, it is the API: Joplin can neither unload a chrome stylesheet nor unregister a content script.

**A. The due date beside the bell.** When a to-do has an alarm, Joplin renders the datetime as *text inside the
bell button* — `<button class="toolbar-button -has-title"><span class="toolbar-icon …"/><span>2026-08-23
12:00</span></button>` — and on a narrow editor column that text takes the space the title wanted. Slava had been
running his own userchrome block for weeks to hide it and bring it back as a hover bubble; the request was simply
to make that a setting. The block is ported verbatim into `src/ui/chrome/dueOnHover.css` and loaded, when the
setting is on, with `joplin.window.loadChromeCssFile(`${installDir}/ui/chrome/dueOnHover.css`)`. No build change
was needed: the webpack `CopyPlugin` already ships every non-`.ts` file under `src/` into `dist/` verbatim, so the
path inside the installed plugin mirrors the source tree.

**Why the selector is the bell and nothing else — the correction that cost this feature its first draft.** The
first version scoped every rule to `.note-title-info-group button.toolbar-button.-has-title` on the reasoning that
`-has-title` (and the second text `<span>`) appear on a `ToolbarButton` only when its command supplies a
`mapStateToTitle`, and that `editAlarm` is the only title-bar command that has one. **That last step is false**,
and reading the packaged bundle rather than trusting the reasoning is what caught it. `NoteToolbar`'s
`mapStateToProps` builds the row from `["showSpellCheckerMenu", "editAlarm", "toggleVisiblePanes",
"showNoteProperties"]`, and `showSpellCheckerMenu` *also* has a `mapStateToTitle` — it returns the enabled
dictionary languages, `"en"`. It is not a corner case either: `spellChecker.enabled` defaults to true and
`SpellCheckerService.setupDefaultLanguage()` fills the language list on first run, so on an ordinary profile that
button carries `-has-title` and a text span. The first draft would have hidden the spell checker's language label
too and turned it into a hover bubble — a change the setting's own label does not promise anyone.

So every rule additionally carries `:has(span.toolbar-icon.icon-alarm)`. That discriminator is exact, and
structurally so: `ToolbarButton` renders an icon name of the form `fa …`/`fas …` as an `<i>` and anything else as a
`<span>`, so the spell checker's `fas fa-globe` is an `<i class="toolbar-icon">` and cannot match
`span.toolbar-icon` at all, while the bell's `icon-alarm` is a `<span>`. The layout and note-properties buttons
have no title, and Cockpit's own gauge (`fas fa-tachometer-alt`) is excluded on both counts. Whereabouts' notebook
chip is mounted outside `.note-title-info-group` entirely. `:has()` wants Chromium 105+; every Joplin that has this
DOM ships far newer (3.6 is on Electron 40, Chromium ~140), and on anything older the selector is simply inert —
the same no-op as leaving the setting off, which is the safe direction to fail in. The pin now asserts the
discriminator on every rule, so the narrow selector cannot be widened back by accident.

**B. The bell opening Cockpit's picker.** Clicking the bell runs `CommandService.execute('editAlarm')`, which
opens Joplin's `PromptDialog` — a bare `datetime-local` field. Cockpit already has a much better picker for
exactly this, so the ask was to put it on the bell.

**Overriding `editAlarm` is not possible, and would break the bell.** The obvious move — register a declaration
under the same name — *replaces* Joplin's entry in `CommandService`, and the replacement carries no
`mapStateToTitle`. The bell would immediately stop printing the due date at all, which is the very thing feature A
is about. There is no "wrap" or "before" hook. So the click has to be taken in the DOM, and reaching Joplin's
title-bar DOM has exactly one route: a `ContentScriptType.CodeMirrorPlugin` script, which `PluginLoader` injects
as a plain `<script>` into the renderer window — unsandboxed, same JS realm as Joplin's UI. The CodeMirror editor
is only the vehicle. This is Cockpit's first editor content script, so `plugin.config.json` had to be created
(`{"extraScripts": ["contentScripts/titleBar.ts"]}`); `webpack.config.js` has always built extra scripts from that
file and was simply a no-op while it was absent. The bundled `api/types.ts` predates the CodeMirror editor
typings, and regenerating the whole API surface for an intercept that touches no editor state was not worth the
diff, so the script declares the three shapes it uses locally — no `@codemirror` dependency is needed to add a
click listener.

**The four constraints that make the intercept correct**, each of them a mistake that would pass review:

1. **Bind on `.note-editor-wrapper`, never on the button.** The bell's React key embeds the due-date text, so the
   button element is *remounted every time the alarm changes*. A listener bound to it would be thrown away by the
   first alarm the user set through it — the feature would work exactly once, per note, and then silently stop.
2. **Discriminate by the alarm icon, not by `-has-title`.** A to-do that has no alarm yet has no title text and no
   `-has-title`, and it is precisely that to-do a user most wants the picker for. The test is
   `closest('.note-title-info-group button.toolbar-button')` **and** `querySelector('span.toolbar-icon.icon-alarm')`,
   which also keeps the other title-bar buttons (spellcheck, layout, properties, Cockpit's own gauge) out.
3. **Capture phase, and stop the event there.** React 18 delegates `onClick` from a *bubble* listener on its root
   container, so a bubble-phase listener anywhere below it fires too late. A capture-phase listener on a stable
   ancestor below that root, calling `stopPropagation()` (with `preventDefault()` and `stopImmediatePropagation()`
   as belt and braces), is what reliably keeps Joplin's `editAlarm` from running.
4. **A listener whose editor has been destroyed must stand aside** — the constraint the first draft missed, and the
   one the stability of constraint 1 quietly creates. `.note-editor-wrapper` is created by the *layout renderer*,
   wrapped around `<NoteEditor>`; it therefore **outlives** the CodeMirror instance, while `plugin()` runs once per
   editor **mount**. Toggle a note to the Rich Text editor and back and there are now two listeners on that wrapper,
   the older one holding a destroyed `EditorView` whose `state` still answers with the note it died on. Because this
   listener *stops the event*, the stale one is first in the capture list and **wins**: click the bell on to-do B
   and Cockpit writes the alarm on to-do A, with nothing on screen to contradict it — the dialog shows no note
   title. The guard is that a destroyed view's DOM is detached, so `view.dom.isConnected` is the test; a stale
   listener returns without touching the event (the live one then handles it) and unbinds itself, so a session of
   editor toggles cannot accumulate them. Whereabouts disposes via a CodeMirror `ViewPlugin` lifecycle extension
   instead, which is the fuller fix but needs the `@codemirror/view` dependency this script otherwise does without.

Two more details that are easy to get wrong. `plugin()` runs once per **editor mount**, not once per note —
switching notes reuses the same CodeMirror instance — so the open note's id is read from
`editorControl.joplinExtensions.noteIdFacet` **at click time**, never captured at mount; an id captured at mount
would be the first note that editor ever showed, forever. And every path that cannot proceed (no id, a disabled
bell, unexpected DOM) leaves the event **alone**, so the worst failure mode is Joplin's own picker, not a dead
button.

The plugin half (`src/ui/titlebar/titleBar.ts`) treats the renderer as untrusted: the payload shape and the id are
re-checked, the note is re-read fresh with `joplin.data.get(['notes', id], { fields: ['id','is_todo','todo_completed'] })`
in one expression (the sandbox-proxy rule), and a plain note or a completed to-do is **refused** — those are exactly
the two states in which Joplin disables the bell, so opening a picker for them would be Cockpit inventing an action
Joplin does not offer. An unknown id makes `data.get` throw `Not Found`, which becomes `{ ok: false }` like any
other refusal; nothing here ever rejects, because a rejected promise on this side reaches the renderer as an
unhandled rejection with no visible effect at all. On success it calls the existing `openAlarmDialog([noteId])` —
the same dialog the panel's own `setAlarmClicked` opens, created once at startup by `setupAlarmDialog`, whose
OK/Clear paths already write the due and refresh the panel and the overview notes through `afterAlarmWrite`.
`openAlarmDialog` itself was not touched.

**The harness had to learn two APIs before any of this could be tested.** `test/harness.js` stubbed neither
`joplin.window` nor `joplin.contentScripts`, so with the new startup wiring in place *every* scenario crashed at
`onStart`. Added minimally and faithfully: `window.loadChromeCssFile`/`loadNoteCssFile` recording paths into
`state.chromeCssFiles`/`noteCssFiles` (the real API can only load, never unload, so the ordered path list is the
whole observable surface), `contentScripts.register` recording `{ type, id, scriptPath }`, and
`contentScripts.onMessage` storing the handler **wrapped with `withTimerCapture`** — the same treatment
`views.panels.onMessage` gets, because this handler can reach an alarm write and `afterAlarmWrite` arms the
reconcile and overview lanes; an uncaptured `setTimeout` would leak across scenarios on a real clock.

**e2e was feasible, and is in.** `e2e/title-bar.spec.ts` launches Joplin against a kept profile, sets an alarm
through Joplin's own prompt while that is still what the bell opens, and asserts the OFF default: the due-date
span's computed `display` is not `none`, a real click on
`.note-title-info-group button.toolbar-button:has(.icon-alarm)` opens `.prompt-dialog` and no Cockpit dialog. Then
it turns both settings on through the Options screen, **closes Joplin and relaunches against the same profile** —
the restart is the feature, not a workaround for it — and asserts the ON behaviour: the span computes to `none`
and to `block` under a real `hover()`, and the same click opens Cockpit's picker (a plugin webview iframe carrying
`#alarmForm`) while `.prompt-dialog` stays away. Both cases also assert that the **spell checker's** language label
in that same row is untouched — the collateral the first draft of the selector caused — and the spec's profile
presets `spellChecker.enabled` and `spellChecker.languages` (both File-storage settings) so that label is
deterministically there rather than depending on what the runner's dictionary set happens to be. Cockpit's settings live in Joplin's database, not in the profile's
`settings.json`, so they cannot be preset the way `launchJoplin({ settings })` presets Joplin's own File-storage
settings; the Options screen is the only route a user has and so it is the route the spec takes, through a new
`setCockpitCheckboxes` helper (Joplin renders a Bool setting as a checkbox with a `<label for>` carrying the
registered label, so it is reached exactly as the enum controls are; it and `setCockpitSetting` now share their
open/close half through one `withCockpitOptions` wrapper rather than carrying two copies of it). This is the only
file in the suite that launches Joplin twice, which is why `globalTimeout` went 30 → 34 minutes, still well under the workflow's 40-minute
job cap. Its `restarted` latch is safe under `retries: 1`: Playwright discards the worker process on failure and
starts a fresh one for the retry, so `beforeAll` runs again against a new profile and `restarted` is false again —
a retried first case can never meet a profile whose settings were already turned on. **None of it has been run
here** — e2e is the verifier's, and the verifier's first full pass is what caught the one thing a spec written
from the outside gets wrong: it created its to-do against a profile with no notebook in it. Joplin only draws the
note list's "New to-do" button once a notebook exists, so `createTodo` waited out the whole 240s `beforeAll`
timeout against a button that was never coming, and the ON case never ran at all. Every other spec in the suite
opens with `createNotebook`; this one now does too.

Suite: 388 harness checks (thirteen new), all passing. Thirteen because most of this is registration and refusal:
one for the two settings themselves (public, Bool, default OFF, Cockpit's section, and the restart, desktop and
Markdown-editor caveats present in the descriptions), three for the stylesheet (loaded exactly once from the
installation directory when on; never when off; never on mobile), three for the content script (registered as
`codeMirrorPlugin`/`cockpit-title-bar`/`./contentScripts/titleBar.js` with its handler, and with that file proven
present in `dist/`; never when off; never on mobile), four for the handler (an uncompleted to-do opens the dialog
and OK writes one numeric `todo_due`; a plain note and a completed to-do are each refused with nothing written; an
unknown id and six malformed payloads all come back `{ ok: false }` rather than throwing), and two source pins for
what a Node harness cannot execute — the four intercept constraints in the content script, and the four rules in
the stylesheet (each scoped to the row **and** narrowed to the bell's own icon). Seven mutations were run and each
was caught by exactly the pin written for it: binding the listener to the button, dropping the `icon-alarm`
discriminator, and removing the stale-listener guard (all three by the content-script source pin), removing the
`:has(span.toolbar-icon.icon-alarm)` discriminator from the stylesheet (by the CSS pin), removing the mobile gate
on the registration, removing the `is_todo` gate in the handler, and loading the stylesheet with the setting off. Playwright: 114 tests in 19 files now (107 run, 7 opt-in showcase captures), two
of them new here — never run on this side, and their result is the verifier's to record.

## 2026-09-03 — v2.5.1: the hidden gesture trace switches itself off

The owner's report from the Pixel: the mobile panel still shows the gesture-trace strip at the bottom, and the setting that switched it off is gone.

Both halves of that are true, and together they are the bug. The trace was switched ON on that phone during the 2.3.0 device rounds, while the toggle was still public (it was, from 1.9.10 through 2.2.1). 2.3.0 then took the toggle off the Settings screen — `public: false`, "kept readable for the next device round" — and Joplin, correctly, kept the stored value. So `joplin.settings.value()` went on answering `true`, `panel.ts` went on putting that `true` on the search-data island, and `panelWebview.js`'s `traceGesture` went on writing the sticky strip, on a build with no switch anywhere to turn it back off. 2.3.0 knew about this case and wrote it down as deliberately left alone (MOBILE.md §7: "the population is mobile users who deliberately enabled a diagnostic on a sideloaded build"). The population turned out to be the owner, and the reasoning was wrong anyway: a diagnostic that a user cannot switch off is not a diagnostic, it is a defect.

**The fix: the build decides, not the value.** `export const gestureTraceAvailable = false` sits next to the registration in `src/core/settings.ts`, and it is the only thing the trace answers to. Every reader of the setting is gated on it — there are exactly two, and the harness now counts them: the island writer in `panel.ts` (`gestureTraceAvailable && !!(await joplin.settings.value(...))`, so a release build never even asks for the stored value) and the self-heal itself. `resetUnavailableGestureTrace()` runs at startup, right after `registerSettings` and deliberately *before* the change handler is registered so its one write cannot re-enter it: a stored `true` is written back to `false`, with a `console.info` line saying so. A stuck profile therefore heals on the first launch of 2.5.1 — and because the reader is gated too, the very first render, the one that precedes that write, already carries the flag off. The registration is untouched (`public: false`, `value: false`), as is every trace point in the webview.

**The dev build is one word.** Flip the constant to `true` — and, only if the toggle should also be reachable from the Settings screen rather than just the strip, `public: true` on the registration — then `npm run dist` and sideload. The self-heal returns on its first line, the island stops short-circuiting, and the trace behaves exactly as it did for the 2.3.0 rounds. Neither flip is ever committed; with one in place `npm test` goes red by design, which is why the recipe in MOBILE.md §7 says `npm run dist` and not `npm test`.

**Pins.** Five new checks. Two runs model the stuck profile exactly — a stored `gestureTrace: true`, once on mobile and once on desktop — and each asserts both halves: `settingWrites` carries exactly one write of that key to `false`, the stored value ends the run off, and the rendered island reads `"gestureTrace":false` with no `"gestureTrace":true` anywhere in the panel html. The 2.3.0 pin keeps its name and gains the build side: the constant is `false` in the shipped source, the reads of the setting across `src/` number exactly two (so a third reader cannot be added later that quietly trusts the stored value), each is shown gated, and the self-heal is called after `registerSettings`. The fifth pins the dev-build behaviour as such — the constant is a single literal, and MOBILE.md names it, so the next device round flips the right word. Three mutations, each caught by the pin written for it: the constant `true` (no reset, the island carries `true` — the documented dev build, and six pins go red); the startup call removed (the scenario pins fail on the missing write); the island gate removed (the *source* pin fails, and only it — at runtime the island is still false there, because the reset lands first, which is exactly why that half is pinned on the source).

Suite: 393 harness checks (five new), all passing. Playwright: 114 tests in 19 files (107 run, 7 opt-in showcase captures) — unchanged and not run on this side; the e2e pass is the verifier's.

## 2026-09-11 — v2.5.2: the panel toggle gets a keyboard shortcut

Issue 4 (Marxsal): the DDDot plugin's panel can be shown and hidden from the keyboard, Cockpit's could not. One clarifying question settled that the ask was a plain show/hide, not a cycle through profiles.

The cause was one missing field, and it hid a second defect. "Toggle Cockpit Panel" was registered as a command and placed in Tools › Cockpit with `joplin.views.menus.create`, but Joplin's Keyboard Shortcuts screen lists only what sits in KeymapService's keymap, and a plugin command reaches that keymap through exactly two calls: `views.menuItems.create` always (with a null accelerator when none is given, so the row shows as Disabled and can be bound), and `views.menus.create` only for an item that carries an `accelerator`. `commands.register` and `toolbarButtons.create` register nothing. So the command was absent from the screen altogether, and a user could not even bind a key by hand. Ridgeline and copy-note-id already did this right (an accelerator on every submenu item; a Note-menu item); Cockpit and Excalidraw did not.

**The chord: one literal Ctrl+Shift+H on every platform**, Control key on macOS too, by the owner's decision, chosen from a survey of what is taken. Joplin's own defaults use Ctrl+Shift with B, L, M, N, O, P, S, T and V. Its CodeMirror build loads `standardKeymap`, `historyKeymap` and `searchKeymap`, so Ctrl+Shift+G (find previous) and Ctrl+Shift+L are editor keys, while Ctrl+Shift+K is not (`defaultKeymap`'s extras are not loaded). The Rich Text editor adds only Meta+Shift+7/8/9. Among plugins, DDDot takes Ctrl+Shift+., Jarvis CmdOrCtrl+Shift+C/J/R/E/A and CmdOrCtrl+Alt+C/F, Commands CmdOrCtrl+Shift+C/Space/M/1–5, Copy as HTML Ctrl+Shift+C and Ctrl+Alt+C, Ridgeline Ctrl+Alt+R/M/H/P/O. C was taken three times over; P, D, T, A and G each somewhere; H (hide/show) nowhere. F9 was the runner-up, since it would sit beside Joplin's own F10 and F11 panel toggles, but macOS maps it to a media key and the per-OS default it would need was declined in favour of one chord. Joplin keeps whatever a user later sets on the Keyboard Shortcuts screen, so the value in `menu.ts` is only the default.

**Pins.** The harness now keeps the items a menu was created with, and one new check asserts the chord sits on the toggle item and on no other. Suite: 394 harness checks (one new), all passing.

**The e2e gate found a date-fragile spec.** Playwright: 114 tests in 19 files (107 run, 7 opt-in showcase captures), run in full here as the release gate: 106 passed and one failed twice, `mobile-drag.spec.ts` › "a drop on the No Due Date heading clears the due date". Its retry named the cause itself: the "No Due Date" heading was 20px below the visible list (y=856, list 112..836, scroll top 0 of 1233). The file's fixture seeds exactly enough rows for that last heading to be on screen at scroll top 0, "the geometry the file was last proven green on" — on the 4th. On the 11th an overdue row reads "September 10, 2026 - td-band-up-<stamp>", one character longer than "September 3", and five of them wrapped onto a second line, which is the 20px. Not the plugin: the same single test failed the same way against the origin/main build in a separate worktree. The fix is in the spec only: that one case now scrolls the heading into view before the finger goes down, parked 120px above the bottom edge so it stays clear of the 72px auto-scroll band, and never mid-gesture, which `assertOnScreen` refuses by design; `settle()` returns the next case to the top as before.
Re-run of the whole `mobile-drag` file after the fix: 20 passed, the pre-scroll moving the list by 118px. The other eighteen spec files were not run a second time: nothing in the plugin changed after the full pass, and the fix touches one case in one file.

## 2026-09-12 — v2.6.0: the notebook picker becomes a list Cockpit draws

The owner's screenshot: the "Create to-do in notebook" dialog on a dark theme, over a vault of about a
hundred and twenty notebooks. Three complaints, and the first two have the same cause. The dialog held a
native `<select name="folderId">`, and a `<select>`'s open list is not part of the page — it is a platform
window. So its scrollbar was WHITE against the dark dialog and no stylesheet could reach it, and there was
nowhere to put a filter box, because there is nothing inside a `<select>` but `<option>`s. The third was
that the dialog sits too low.

**The replacement is ordinary markup.** `pickNotebook` now emits a `.picker-filter` input, a `.picker-list`
of `.picker-row` divs (one per notebook, sorted by full path, excluded notebooks already gone, `(top level)`
first when the caller asks for it) and a HIDDEN `folderId` input inside the same `<form name="picker">`. The
result shape is therefore byte-identical to what every caller and the three harness checks that already
drive this dialog expect — `{ picker: { folderId } }` — and the `__root` sentinel still maps back to `""`.
Being ordinary markup, the list takes `::-webkit-scrollbar` rules exactly as `.cockpit-overlay-body` does in
the panel, and the box above it narrows the rows through `SearchTokens.matchesFilter`, the very rule behind
the notebook dropdown's filter and the search suggestion list. The dialog widened 300 → 380px, because
"Parent / Child / Grandchild" is what these rows say.

**The keyboard is a pure module.** `src/ui/panel/notebookPickerModel.js` (UMD, like `searchTokens.js`)
answers four questions and owns no DOM: which rows survive a filter, where an arrow key lands, what Enter
commits, what Escape means. The arrows walk the VISIBLE rows and wrap, so a filtered list behaves as though
the hidden rows were not there; a highlight the filter has hidden is not a position to step from, so down
enters at the first visible row and up at the last; Enter commits the highlight when it survived and the
first visible row when it did not, which is what makes "type three letters, press Enter" work. The harness
drives all of that directly. `notebookPickerWebview.js` is the glue and stays thin: it reads the rows the
host emitted, hides and shows them, moves one class, and writes the hidden input. It never builds a row.

**On the vertical placement: nothing can be done from inside, and it was worth proving rather than
asserting.** Joplin 3.6.14's dialog frame is `dialog.dialog-modal-layer.user-webview-dialog` in the MAIN
document, appended to `body` and opened with `showModal()`. `gui/styles/dialog-modal-layer.scss:8` sets
`align-items: flex-start`, but `gui/styles/user-webview-dialog.scss:6` sets `align-items: center`, and in
the compiled `style.min.css` the second rule comes later (line 887 against 847) at equal specificity — so
the box is centred, vertically and horizontally. A plugin's stylesheet is injected as a `<link>` into the
IFRAME's head (`services/plugins/UserWebviewIndex.js:115-120`), so it cannot select the dialog, the
`.content` box, `.user-dialog-wrapper` or the iframe element: those all live in the parent document, and
there is no `::part`, no `!important` route and no custom property pointing outward. The one lever a plugin
does have is SIZE — `#joplin-plugin-content` is measured and its size written as `--content-width` /
`--content-height` inline on the iframe (`services/plugins/UserWebview.tsx:119-122`) — and because the box
is centred, extra height grows it symmetrically. You cannot bias it upward. `setFitToContent(false)` was
checked and rejected on evidence rather than on taste: it does not "fill the window", it falls back to the
`--content-width: 90vw` / `--content-height: 90vh` declared on the dialog element
(`gui/styles/user-webview-dialog.scss:7-8`) — a 90-percent box, still centred, still not higher up. So the
dialog is not moved; it is simply TALLER now, which puts its top edge well above where the old two-line
dialog's sat. That is the whole of what was available.

**Enter-to-submit is real, and it is the host's.** `services/plugins/UserWebviewIndex.js:234-236` listens
for `submit` on the dialog DOCUMENT and posts `form-submit`; `services/plugins/hooks/useSubmitHandler.ts:9`
routes it to `onSubmit`, which in `UserWebviewDialog.tsx:58-63` finds the button whose id is one of
`ok`/`yes`/`confirm`/`submit` and runs its own handler — serialize the forms, close with the result. So the
iframe's submit event IS the OK button; nothing clicks the real one. The same file also carries its own
keydown handler at `:237-243` whose Enter branch fires for `target.tagName === 'INPUT' && target.type ===
'text'`, on `document`, in the bubble phase, without consulting `defaultPrevented`. Our filter box is
exactly that, so Enter reaches it whatever the dialog's own script does — and it runs AFTER the box's own
listener, which is the ordering we want: the row is committed into the hidden input first, then the host
serializes. The script therefore does NOT dispatch anything on Enter; it only calls `preventDefault`, and
for the other path — the browser's own implicit submission, which this form (one field that blocks it)
would otherwise perform, navigating the iframe and reaching the host's submit listener a second time. One
accept, not two. The double click, which has no host handler of its own, dispatches a synthetic `submit`
event instead: an untrusted submit event never triggers real form submission, so on a host that did not
listen it is a harmless no-op rather than a navigated-away dialog.

Two smaller confirmations from the same read. The serializer is `new FormData(form)` over
`document.getElementsByTagName('form')` (`UserWebviewIndex.js:61-81`), so a `type="hidden"` input with a
`name` is included like any other — visibility has nothing to do with it — and the form's `name` is the key,
which is why `formData.picker.folderId` still arrives. And Escape has two routes: the iframe's own
(`UserWebviewIndex.js:240-242` → `findDismissButton`, matching `cancel`/`no`/`reject`) and the native
`<dialog>` cancel in the parent document, added for isolated iframes. The filter box swallows the first
Escape when it has text — `stopPropagation` for the first route, `preventDefault` for the second, which is
what a close request is specified to respect — so the first press clears the box and the second cancels the
dialog. **The second route is the one thing here that could not be settled from the source**: whether the
native cancel fires at all when focus is inside a non-isolated plugin iframe is runtime behaviour, so the
two-step Escape is designed and pinned but not yet seen on screen. Worth one look during the next round.

**One finding that contradicts a standing rule, reported rather than acted on.** The project's gotcha says
a fit-to-content dialog is measured ONCE, before its scripts run, and never again. In 3.6.14 that is not
what the code does: `watchElementSize` (`UserWebviewIndex.js:83-92`) installs a `ResizeObserver` plus an
initial `requestAnimationFrame`, and every size change posts `updateContentSize`, which
`hooks/useContentSize.ts:17-32` applies unless width, height and the html hash are all unchanged. Nothing
here relies on that: the rows are still all in the initial markup, the list is still capped in pixels and
there is still no `@media` rule — a viewport query inside a webview whose size is derived from its own
content is circular regardless of how often it is measured, and the harness pins its absence. But the rule
as written is stale for this app version, and somebody should decide whether to restate it.

**Mobile gets the box too.** `openNotebookOverlay` grows the same `.cockpit-overlay-input` filter pinned
above its rows, narrowing through the same shared matcher, with Enter selecting the first row still visible
(selecting, not committing — OK still has to be pressed). It is deliberately NOT focused: a focus pops the
Android soft keyboard over the list the user opened the overlay to read, which is exactly why the notebook
dropdown leaves its own box unfocused on mobile. The typed text joins the overlay's reload-survival
descriptor and is re-applied to the freshly built rows on reconstruct, so a renderer kill brings back the
narrowed list rather than a full one under a selection that no longer explains itself.

**Pins.** Twelve new checks, and the dialog stubs had to learn to record first: `setHtml` and `addScript`
kept nothing, so nothing about a dialog could be asserted at all — they now keep `dialogHtml` by handle and
`dialogScripts` as handle/script pairs, and `workspace.selectedFolder` joins the stub so the pre-selection
can be driven. Three checks on the markup (a filter box above the list, rows sorted by full path with the
excluded notebook absent and no `<select>` anywhere; the hidden input inside the form with the shown
notebook's row pre-marked and its id already in the input; `(top level)` first for "Move notebook under…"
and never for a note move), one on the CSS (the three `::-webkit-scrollbar` rules, a pixel cap, the 380px
width, `[hidden]` beating the row's own `display`, and no `@media`), one on the three scripts the dialog
loads in order plus their presence in `dist/`, one on the glue's shape (reads rows, never builds them; every
decision through the model; the MutationObserver bootstrap), four driving the pure model, and two on the
mobile overlay. Three mutations, each caught by the pin written for it: the scrollbar rules removed (the CSS
pin, on the first assertion), an `@media` rule added (the same pin, on the `@media` assertion), and the
excluded-notebook filter dropped from `pickNotebook` (two markup pins, both listing the excluded notebook
among the rows).

**The review found two real ones, and both were the same species: state that stops agreeing with itself.**

The first is the one that mattered. `applyPickerFilter` showed and hid rows and did nothing else — so the
SELECTION, which is the answer the hidden input carries and the thing OK commits, stayed wherever it was
before the user typed. Reproduced in jsdom against the shipped files: rows Alpha/Beta/Gamma with Alpha
pre-selected, type "beta", and the one visible row is Beta while the marked row is still Alpha and the
answer is still `idAlpha`. Click OK and the to-do lands in a notebook that is not on screen. Typing
something that matches nothing was worse, because it left no visible row to contradict the stale id at all.
The fix is one call: after every filter pass the selection is re-pointed by the very rule Enter already
used — the highlight if it survived, else the first visible row — and CLEARED when nothing survived, which
empties the hidden input. The emptying is safe only because of a contract that was already there and is now
pinned alongside it: `pickNotebook` returns `picked || null`, all three of its callers abort on null, and
the one answer that is legitimately an empty string arrives as the `__root` sentinel and is mapped before
that line. The same hazard existed in the mobile overlay for the same reason, and got the same treatment:
a selection its filter hides is dropped, so OK is inert (it returns early on a null selection) until a
visible row is tapped.

The second was a race that had simply not been thought about. The model resolved `SearchTokens` ONCE, at
load. `joplin.views.dialogs.addScript` appends ordinary classic `<script>` elements with no `async=false`,
so a dialog's scripts run in whatever order they finish fetching, and nothing makes `searchTokens.js` win.
Lose that race and the binding is null for the life of the dialog: jsdom, loading the model first,
throws `TypeError: Cannot read properties of null (reading 'matchesFilter')` on the first keystroke — the
filter, the arrows and Enter all dead, while the host's own Enter handler goes on cheerfully submitting the
pre-selection. The lookup now happens per call, in a `tokens()` getter, which is how `alarmWebview.js` and
`panelWebview.js` have always reached their own pure modules. It is pinned twice: a source check that every
`window.SearchTokens` read sits inside that getter (a load-time binding cannot), and a behavioural one that
evaluates the model in a `vm` context holding a window with no matcher on it and no `require` to fall back
to, then lets the matcher arrive afterwards and proves the filter works from the first call.

Three smaller ones came with them. **"Move notebook under…" no longer pre-selects the notebook the app is
showing** — in that flow it is very often the notebook being moved, so the dialog was offering to make it
the parent of itself; with `includeRoot` the pre-selection is the first row, "(top level)", exactly what the
old dropdown defaulted to, and the host is not even asked which notebook is open. **A row click now hands
the caret back to the filter box**: the rows are plain divs, so a click dropped focus to `<body>`, after
which Enter reached nothing and Escape cancelled the dialog instead of clearing the filter — which is what
makes the README's "Escape clears the filter first" true unconditionally rather than only until the user
touches the mouse. And the **"measured once" comments were corrected** to what the code actually does (see
the `ResizeObserver` note above): the first measurement is taken from the host's markup before any script
runs, and a later change resizes a dialog that is already on screen — so the practice is unchanged (rows in
the initial HTML, a pixel cap, no `@media`) but for the honest reason, which is that a list built from
script would open at the height of an empty dialog and then jump.

Five more mutations, each caught by exactly the pin written for it: the re-point dropped from
`applyPickerFilter` (the new glue check), the model bound at load again (both new model checks), the
`includeRoot` pre-selection reverted to `selectedFolder()` (the "(top level)" check), the refocus removed
from the row click (the glue check), and the overlay's selection-clearing removed (the overlay check).

Suite: 409 harness checks (fifteen new), all passing. Playwright: 118 tests in 20 files (111 run, 7 opt-in
showcase captures) — the multi-move spec updated off `selectOption` onto type-then-click, and a new
`notebook-picker.spec.ts` with four cases, the last of them keyboard-only: type three letters, press Enter,
and assert both that the to-do landed in the typed notebook and that the dialog is gone, which is the one
case that covers the re-pointed selection and the single accept together. Not run on this side; the e2e
pass is the verifier's.

### From the owner's first live round

Two items came back from the first run of this against a real vault, and the more serious one is not about
the picker at all.

**The dialog still sat low, and it now jumped while filtering.** Both are the same mechanism, and it is the
one written up above: Joplin keeps a `ResizeObserver` on `#joplin-plugin-content` and re-centres the frame on
every change. The list shrank as rows hid, so the whole dialog crept upward under the cursor, keystroke by
keystroke. The earlier conclusion — that a plugin cannot position the frame and can only make it taller —
still stands; this is the deliberate use of that one lever. The panel now posts its own `window.innerHeight`
on load and on a throttled resize (300 ms, the `queueScrollPost` pattern), the host caches it in a branch
that renders nothing, and `pickNotebook` writes ONE fixed pixel height onto the content box: 0.62 of that
viewport, clamped to 360–880 (the floor itself yielding to a window too short to hold it, so a title and filter box are never centred off the screen), falling back to 420 when no panel has ever reported. The form and the list fill
it (`flex: 1 1 auto` with `min-height: 0`, or a flex item refuses to shrink below its content and the rows
get their height back) instead of sizing themselves from their rows. Filtering therefore changes nothing the
observer can see, and a tall dialog's top edge lands in the upper quarter of the window. The mobile overlay
had the identical shrink-jump — centred, capped at 90vh — and gets the smallest fix that works: its panel is
locked to its rendered height once the rows are in the DOM, inside the cap that produced that height.

**The real bug: the notebook filter could point at an EXCLUDED notebook.** Reported with a screenshot — a
note open in an excluded "Archive", the dropdown reading "All notebooks", the list empty, and New to-do
creating straight into Archive without asking. Three wrong answers, one cause. `notebookFilter` was holding
Archive's id; the dropdown builds its rows from the excluded-filtered list, so it could not mark a row it
does not list and fell back to its "All notebooks" label; the search really was narrowed to Archive, which
the exclusion then emptied; and `createItem` saw a non-empty filter and used it. The last of those is the
one that does damage, because it puts a note somewhere the user cannot see and did not choose.

Three writers could put it there and none of them looked: `filterByNotebook` (the Whereabouts contract)
checked only that the notebook map held the id, and that map includes excluded notebooks; `revealNote` wrote
`note.parent_id` for a note living in one; and `applyProfileHeaderState` restored a `profile.notebook` saved
before the notebook was excluded. The rule is now stated once — **the notebook filter must never point at a
notebook the panel cannot show** — and one helper, `creatableNotebookID`, answers it (in the map, not in
`getExcludedNotebookIdSet`, which already carries descendants). Every writer goes through it.
`filterByNotebook` refuses an excluded id as a no-op *with a notice*, unlike the unknown-id no-op it keeps
silent: an unknown id is the caller's mistake, an excluded one is a setting the user made and has probably
forgotten, and silence is how this confusion started. `revealNote` skips its filter-switch step entirely and
goes straight to the pinned peek row — nothing is lost, since the row could not have been listed either way.
`applyProfileHeaderState` starts the session at "all notebooks" and does **not** rewrite the profile, so
un-excluding the notebook brings its stored filter straight back. `setNotebookFilter`, the single state
write both routes share, sanitises what it is handed as a last gate.

`createItem` then re-checks on the way out whatever wrote the filter. That check is unreachable while the
writers hold, which is exactly the point and exactly why it is pinned on the source rather than by scenario:
of the three symptoms it is the only one that cannot be undone by the user, so it does not get to depend on
every writer staying correct.

Two things can make a filter the user is already working in unshowable **without writing to it**, and
neither could be caught by a writer: the notebook is added to the Excluded notebooks setting, and the
notebook is deleted elsewhere in Joplin. The exclusion resolver and the folder poll each call
`dropUnshowableNotebookFilter` just before their own repaint. The deletion half was not in the report — it
turned up while mutation-testing the read-side defence, which nothing caught until there was a route that
could actually reach it.

The other create paths were checked and are clean: the mobile notebook overlay builds its rows from the same
excluded-filtered island the dropdown uses, so `notebookPicked` → `createItemInFolder` can never be handed an
excluded notebook; `pickNotebook` filters the exclusion out of its own list; and the desktop
`newNoteClicked` / `newTodoClicked` handlers reach the data API only through `createItem`.

**Pins.** Nine new checks, harness at 456. Two for the dialog height (a panel reporting 1000px gives 620px,
the clamps hold at 360 and 880 while a 400px viewport gets 260 because the floor yields to the window, a zero report is ignored, a run where nothing ever reported falls back to
420px, and the report itself costs neither a paint nor a request; the overlay lock pinned on source,
including that it is measured after the rows are in the DOM and before a restored filter narrows them) and seven for the filter: the report itself,
a reveal into an excluded notebook, a profile whose stored notebook was excluded afterwards, excluding the
filtered notebook, deleting it, the source shape of the four writers plus the read-side defence, and the
invariant that ties them together — the dropdown can never say "All notebooks" while a notebook filter is
set, asserted across every route that writes one. Eight mutations, each caught by the pin written for it:
`height` back to `max-height`, and one per guard.

Playwright: 118 tests in 20 files, two of them extended rather than added. The picker's filter case now
measures the dialog's own box from the main window — top edge in the upper third, and the same height and
position before and after a filter hides a row, with the measurement asserted to be smaller than the window
so a match on the full-screen modal layer fails loudly instead of passing vacuously — and the Whereabouts
spec gains the report end to end, declared last in its file because it excludes a notebook the cases above
still need. `setCockpitTextSetting` is the String sibling of the enum and Bool Options-screen helpers. Not
run on this side.

## 2026-09-12 — v2.6.0: the settings note — profiles and view settings between devices

Issue 5: Joplin syncs notes and never plugin settings, so every device needs its profiles built again by hand. The owner's decision settled the shape before any code: ONE note, titled exactly `Joplin Cockpit Plugin Settings`, carrying a JSON payload; its id in a new public setting; empty setting means the plugin behaves exactly as it did yesterday. The design is Harper's sync note (same author, same conventions), ported rather than reinvented — a mailbox read whole and written whole, with the loop-prevention token that makes such a scheme terminate.

**Two files, split along the one line that matters.** `src/core/settingsNote.js` is pure — the body format, the payload normalisation, the content key and the reference parser, with no `joplin` and no `api` in it, the same UMD shape as `horizons.js` and `between.js`. The Node harness `require()`s that very file and webpack bundles it into the plugin, so the rules the unit checks pin are the rules that run. `src/core/settingsSync.ts` is everything that has to talk to the app: when to write, when to apply, and the four pieces of state that decide.

**What travels, and what does not.** The whole profile store (`{nextID, profiles}`) plus eleven settings: the panel CSS, the theme mode and its six colours, the completed-to-do style, the day start time, and both halves of the excluded-notebook pair. Left behind, deliberately: the selected profile, the refresh interval, the toolbar button, the two title-bar switches, the gesture trace, the panel sort state, and the font and circle sizes — a phone and a 27-inch monitor want different sizes, so a size is a property of the machine, not of the view. The excluded notebooks travel as ids *and* names because notebook ids are identical on every device of one account; the ids are written first on apply, so the names' own resolver finds everything already resolved and writes nothing back.

**The body** is one human sentence, a blank line, and a fenced `json` block. Nothing else is read and nothing else is preserved. Every object in it is rebuilt with its keys sorted and printed with `JSON.stringify(payload, null, 2)`, so two devices holding the same state produce the same characters — which is what makes "write only when there is something to say" a real no-op instead of a coin flip that re-dirties the note on every warm-up.

**Loop prevention is one remembered string**, the canonical form of the synced CONTENT with `version` and `updatedAt` excluded. Include the timestamp and the scheme never terminates: applying a body writes settings, which schedules a write, whose key would differ from the one just applied, and the two devices rewrite the note at each other forever with the content never changing. The key is the string itself rather than a digest — a hash would be a few bytes cheaper and would carry a collision risk whose failure mode is silent.

**Three write gates, each of which defers rather than cancels.** (1) The note must have been READ successfully this session: a device that has never seen the note may not write over it, which is how a machine that has just installed Cockpit would otherwise wipe everyone else's profiles. (2) Nothing is written while the settings note is the note open in the editor — a plugin write evicts the mobile editor mid-edit — and the selection change away from it is a drain point, alongside the periodic tick and a completed sync. (3) The content key equals what this device last wrote or applied: nothing to say, pending cleared, no note touched. The note id is re-read immediately before the write, because a repoint can land in any of the awaits above.

**Reads** happen at startup (before the first paint, so the panel's first render already shows the synced state), on sync complete, on a change to the note itself (its own short-debounced lane — the note carries no to-dos, so it belongs in neither the reconcile lane nor the external-change path), and on the periodic tick, which asks for `updated_time` alone and fetches the body only when it moved. An apply is WHOLESALE: the profile store is replaced, then each synced setting written only where the value differs. Two departures from Harper: a note that reads perfectly well but is EMPTY (the user made it by hand on the second device and connected it by title) is SEEDED rather than left blank; and a payload from a NEWER Cockpit is not merely refused but never written over either, because this build cannot see the fields a wholesale write would delete.

**The reference setting takes five things**: a bare 32-hex id, `:/<id>`, `[title](:/<id>)`, a `joplin://x-callback-url/openNote?id=` link, and — anything else — a TITLE. The title is how a phone connects: there is no comfortable way to carry an id between devices, but typing a name is easy. Joplin's `title:` token is a token match rather than an equality test, so the search only narrows the vault and the exactness is decided on the results. One match rewrites the field to the bare id; zero or several leave the field exactly as typed, warn, and toast. Every notice in this feature is a panel toast, never `showMessageBox` — a blocking native modal on desktop, and drawn behind the panel overlay on mobile.

**The command** `Cockpit: Connect settings note` (Tools › Cockpit, no accelerator — the toggle keeps the only one) does the three cases: connect to the configured note, adopt the one that already exists, or create one seeded from this device. Adoption is the only merge there is: a local profile whose name the note does not carry is appended with a fresh id, once, at that connection, and the merged store is written back to the note before the setting points at it — so the read the repoint starts is what installs the merge, one path rather than two. Creation remembers the seed's own content key before the setting write and consumes it on the serialized chain, so the device does not read its own handwriting back as news; without that, anything changed between the POST and that read is taken as absent from the incoming state and thrown away.

**Everything is serialized on one promise chain** (`.then(fn, fn)`, so a rejected predecessor cannot wedge the sync). Reading and writing are both read-modify-write over the remembered key across real suspension points, and the overlap is ordinary rather than exotic: the startup read awaits a whole interface refresh, and a sync completing during it fires its own read straight into that.

**Off costs nothing.** With the setting empty there is no note id, and every entry point returns before a single data call: startup, the tick, every note change, every selection change. One harness check drives a full startup, a profile edit, a theme change, a sync, a selection change and a note change against an empty setting and pins zero note reads, zero writes, zero creations, no scheduled write and the same five workspace subscriptions Cockpit always had.

**Pins.** 23 new checks, harness at 417. Five are the pure module: the body's shape and the approved sentence verbatim; a build/parse round trip proving the per-device settings never travel even when a payload carries them, and that key order cannot change the bytes; the five unreadable-body cases; the content key against `updatedAt`, `version` and key order on one side and every part of the content on the other; and the reference parser on all five forms plus whitespace and a near-miss id. The rest drive the live bundle: the feature off; a configured note replacing the store at startup while a per-device setting stays untouched; the flush that follows writing nothing; a local edit reaching the note in exactly one write after the debounce; a remote change applied on sync complete and answered with silence; a change to the note taking the read lane and not the reconcile lane's five offsets; the tick costing one field while the note has not moved and the body when it has; both write gates; the three reference forms and the ambiguous title; the three command cases; and a `version: 2` payload neither applied nor overwritten. Three mutations, each caught: recording the applied key AFTER the apply (the source pin — the ordering is not observable from outside, because the chain never lets a write interleave with an apply, so it is pinned where the rule lives); removing gate 1 (the unread-note check, and the future-version one); and putting `updatedAt` back into the key (the key check plus five runtime checks, which is what a ping-pong looks like from the outside).

**Harness.** `workspace.selectedFolder` (throwing when a test gives none, which is what mobile and older desktop builds do); a `title:"..."` phrase search answered from the note fixtures as a CONTAINS match, discriminated by the `deleted_time` field nothing else asks for, so the plugin's own narrowing to exactness is the thing under test; `data.put` moving a fixture's `updated_time` when it carries one; an opt-in `livePostedNotes` that gives a created note a real 32-character id and puts it in the note map. Two timer fixes that are general rather than feature-specific: timeouts armed DURING startup are captured like every other lane timeout, and a `clearTimeout` for a handle the capture did not issue now clears the real timer instead of being dropped — either of which would otherwise leave plugin code firing on the wall clock in the middle of a later scenario. One existing check was edited deliberately: the Whereabouts contract pins the full command registration set, and `cockpit.connectSettingsNote` joins it.

**What the review found.** Three must-fix defects, all reproduced against the bundle, and each one a case where the feature was correct between two identical devices and wrong between two real ones.

*Cross-version ping-pong.* The read side took its content key from the RAW payload while the write side took it from `getProfileStoreSnapshot()`, which is `normalizeProfileStore`: unknown profile fields dropped, missing ones filled with this build's defaults. Same-version devices agree and nothing shows; a device on the newer build and one on the older cycle forever. Both halves were driven: a payload carrying a field this build has no place for was applied and then answered by writing the field back out, and a payload missing `maxDotsPerDay` was completed to 4 and the completed form published straight back. The read side now keys on the store AS THIS DEVICE WILL HOLD IT — `settingsContentKey({ profiles: normalizeProfileStore(payload.profiles), settings: payload.settings })` — and applies that same object, so the key the apply records is the key the next flush computes. `mergeProfileStores` normalizes the adopted store before merging for the same reason: a payload with no `nextID` handed the appended profile an id the note already carried (ids 1, 2, 1).

*An exclusion deleted on every device by whichever device had not caught up.* The excluded-notebook pair travels as ids and names. A receiving device that has not synced one of those notebooks yet — or that is inside the notebook map's own 20 s TTL — resolves the name to nothing, and both reconcilers then tidied the "dead" id away and published the truncated pair back, which deleted the exclusion everywhere, permanently. Two routes, both driven: the settings resolver on the apply's own writes, and `reconcileExcludedNotebookText` on any notebook change at all (the 3 s folder poll). The rule now is: WHILE A SETTINGS NOTE IS CONNECTED, an exclusion id that is not in the map is kept. The names field already keeps an entry it cannot resolve verbatim, so the pair stays byte-identical to the payload and nothing is written at all; the folder poll leaves the whole pair alone on a pass where something would be dropped, because a name it cannot see cannot be rebuilt either. With the setting empty both functions behave exactly as they did — a notebook that is gone is gone — and that is pinned too. The review also corrected a claim in the code: the "ids first, then names" ordering is not a protection in the app at all, because `Setting.saveAll` batches the change event and fires it once after both writes. The order is kept (a resolver that does run in between should see the ids), but the comment now says plainly that the keep-rule above is what protects the pair.

*Pointing the setting at the wrong note destroyed it.* A non-empty body that did not parse still set `initialized = true`, so the next profile edit wrote Cockpit's payload over "Dear diary…". The read now fetches `title` with the body: a body that does not parse opens the write gate only when the title is exactly `Joplin Cockpit Plugin Settings` (a mangled settings note is still ours, and rewriting it wholesale is the repair); anything else leaves the gate shut and says so once, in the panel toast — "Cockpit: that note is not a Cockpit settings note". The whitespace-only seed path is untouched.

**And six smaller ones.** A `setValue` that throws mid-apply now also shuts the write gate, so a half-applied payload cannot be published back by the write the store listener has already armed. Adoption skips its write-back entirely when the merge adds nothing. The editor gate gets a starting value at startup from `joplin.workspace.selectedNoteIds()` — `onNoteSelectionChange` does not fire for the note Joplin restored on launch, so a device reopened on the settings note wrote straight into the editor the user was looking at. `findNotesTitled` pages through `has_more` instead of capping at 50: `title:` is a token match, so the note wanted can be on any page, and a cap answered "no note of that name" to a user whose note sorted late. A title that named nothing is retried when a sync completes, which makes the notice ("wait for the note to sync to this device") true rather than aspirational; the retry is silent, so the toast is not repeated every sync. And the loop-prevention check was tightened to assert a write really was pending before it drains, so it cannot pass by there being nothing to flush.

**Pins for the review.** Thirteen more checks, harness at 430, each one the reviewer's own scenario: both halves of the cross-version cycle (applied, then zero writes, then zero writes again on the next sync), the merge's distinct ids, the exclusion kept through both routes with sync on, the exclusion still tidied with sync off, the wrong note left byte-for-byte intact while a damaged one under the right title is repaired, the half-applied payload never published, the quiet adoption, the startup-on-the-note deferral and its drain, the paged title search, and the retried title. The harness gains `workspace.selectedNoteIds`, a one-shot `onSettingWrite` hook (the only way to model a host refusing a write mid-apply) and a page size for the title search. Nine mutations were run, one per fix, and each was caught by the check written for it — the only spillover being that restoring the settings resolver's old behaviour also fails the folder-poll check, since the resolver runs from the names write.

**Two more from the re-check.** Both were notices the feature made and then quietly failed to keep. The startup notice was *raised* before there was a panel to put it in — `setupSettingsSync` is wired up beside the profile store it syncs, well ahead of `setupPanel` — so a user who typed a title on their phone and restarted before the note had synced got a console line and nothing else; and because the automatic retries are deliberately silent, that was the only chance to tell them. `showPanelToast` now answers whether there was a panel to tell, and a notice that had nowhere to go is kept and flushed by the startup read, which runs after the panel exists. Exactly one notice is ever pending, and the retries still say nothing. The second: a refused apply clears `initialized` but leaves `lastUpdatedTime` behind, so the periodic tick's cheap change check answered "nothing moved" for ever and the device sat out of step — its own edit unpublished — until some sync happened to complete, at which point the wholesale apply threw that edit away. The cheap check is now skipped while the write gate is shut: an uninitialized device fetches the body whatever the stamp says. Two more checks (432), each mutation-verified: removing the flush loses the only notice the user ever gets, and restoring the stamp shortcut leaves the refused apply unfinished after a tick.

**Not driven in Playwright:** the inbound half. `e2e/settings-note.spec.ts` covers the command creating a real note with a body that really parses, a profile made through the GUI reaching that note, a second run of the command adopting rather than duplicating, and — on its own instance, because that one needs a profile that has never had a settings note — the whole setup done by typing the title into the Settings field. Proving an *incoming* change needs the note's body rewritten from outside Cockpit, and the harness has no route to it — Joplin's data API is not reachable from the renderer, and typing JSON into the Markdown editor goes through CodeMirror's bracket auto-closing. The apply path is covered end to end in the Node harness instead, on all four of its triggers.

**From the owner's first live round.** "For what reason we need this setting in the Tools menu? It is a one-time action, it is better to do in plugin Settings." Correct, and it was the right question to ask before the release rather than after: creating the settings note is something a user does once, and someone who is configuring a plugin is already in Settings › Plugins › Cockpit. Two menu entries for one one-time job is one too many.

So the Tools item is gone and the **Settings field is the whole setup UI**. Typing `Joplin Cockpit Plugin Settings` into it now does every branch the command did: no note of that name → create it (same placement, same seed, same loop-prevention token, field rewritten to the new id, same toast); exactly one → connect to it; several → the same refusal. The creation code is the one function it always was, `createSettingsNote`, which now returns the new id so the resolver can hand it straight back; nothing is duplicated. The description says the whole story in the order a user meets it, ending with the second-device rule the feature actually has: sync first, then type the same title.

**The one thing that does NOT create is a title that is not the note's own name.** `isCanonicalSettingsNoteTitle` is a trimmed, case-insensitive comparison, and anything else keeps the old behaviour exactly — field left as typed, one notice, a silent retry when a sync completes. A typo must not quietly become a second mailbox, and that is the only outcome here worth refusing outright. The mutation that drops the guard (create for any unmatched title) is caught by the check written for it.

The command stays REGISTERED, palette-only, exactly like the two commands Whereabouts calls.

**Pins.** Three new checks (450), and three existing ones taught the new rule. New: the Tools menu carries exactly the three items it had before the settings note existed while the command is still registered; typing the canonical title with no such note posts exactly one note, rewrites the field to its id, parses, and neither self-applies nor writes twice; a non-canonical title posts nothing, says so, and still connects when the note later arrives with a sync. Changed: the "exact title" reference check and the ambiguous-title check now also pin ZERO creations (the second one pins zero field rewrites and exactly one notice as well), and the two "a title that named nothing" checks were moved off the canonical title — under the new rule that title is a request to create, not a request to wait, so they now use a title of the user's own. One small delivery fix rode along: the "settings note created" toast goes through the pending-notice path, because the Settings field can trigger a creation at startup, before there is a panel to toast into.

**And the asymmetry that flagged itself.** Moving the setup into the field left the one-time merge behind in the command: connecting *by command* folded this device's own profiles into the note, connecting by typing the title or pasting an id replaced them. That is the worse half landing on the route the plugin now tells everyone to use — a second device set up the way the setting describes would silently lose whatever profiles it had built. It was flagged rather than quietly shipped, and the answer is one rule with one implementation.

**`mergeOnFirstConnection` lives in the READ**, not in any of the four ways to reach it. A flag, `pendingAdoption`, is armed by the repoint — which every route causes, because typing a title, pasting an id, pasting a link and the command all end in the same `setValue` on the reference — and consumed by the next successful read of that note, before the content key is taken. The merge appends local profiles the note does not carry by name, keeps a synced setting the payload leaves out, writes the merged store back *only when something was appended*, and then applies it. After that the note wins wholesale, for ever: the flag is not re-armed by a startup, a tick or a sync, so a profile deleted on another device disappears here rather than being resurrected and published back. Repointing at a *different* note is a first connection to that note and merges again, which is the same rule read the other way.

`adoptSettingsNote` is gone; the command's "a note already exists" branch is now `connectToNote`, which writes the id into the setting and lets the repoint do the work — with one deliberate extra: when the field ALREADY names that note (a device whose note had not synced at startup, which is exactly when a user runs the command), there is no repoint to ride on, so the merge is armed by hand. A write-back that fails aborts the whole connection — nothing applied, write gate shut, merge re-armed — because both alternatives destroy something: applying the merge leaves the other devices permanently behind, applying the note alone throws this device's profiles away.

**Pins.** Three more (453) and six taught the new rule. The three reference forms became four (the bare id joined the internal link, the Markdown link and the title) and each now pins the whole contract: field holds the id, one body read, the store is the note's profiles plus this device's own, zero creations, exactly ONE write carrying the merged store, and the next 60 s tick writing nothing. Two new ones: connecting from the field to a note that already holds every local name writes nothing at all, and a profile deleted elsewhere after the first connection disappears here with nothing written back. The mutation — the repoint stops arming the merge, i.e. the field path drifts back to replacing — fails ten checks, the four reference forms and the two command adoption checks among them, which is the drift this change makes impossible to reintroduce quietly.

**The review found the hole under all of it: Joplin's search index is not live.** `findNotesTitled` asked `data.get(['search'], { query: 'title:"…"' })`, and that is served from the FTS index, which `SearchEngine.syncTables()` rebuilds on a fixed ten-second timer after notes change and once at app start. So for up to ten seconds after device A's note syncs in — and at startup for anything changed late in the previous session — the search answers *nothing*. That is precisely the moment the second device is asked the question, and the answer was fatal: "no note of that name" sent the canonical branch off to POST a second `Joplin Cockpit Plugin Settings`, the field pointed at the duplicate, and the two devices talked to their own mailboxes in silence for ever (reproduced: B stayed on its own through three sync-completes with no notice at all).

**The fix is a union, in the one function every caller already goes through.** The paged `title:` search stays exactly as it was — it is the only half that can see a note nobody has touched in a year — and it is now unioned with an index-independent scan: one page of the plain `['notes']` listing, `order_by: updated_time DESC, limit: 100`, filtered client-side for the exact title and `!deleted_time`, deduped by id. A note that has just synced in is by definition among the most recently updated, so the scan finds it while the index is still catching up; a note that has sat untouched is nowhere near that page, so the search finds that one. Neither half is sufficient and neither is redundant. It also makes an adopt-by-title succeed *immediately* rather than on the silent sync-complete retry.

**And one thing no search can cover**, so it gets cheap insurance instead: a user who types the title on the second device before the first sync has brought the note down is asking about a note that is not there yet, and creating one is the right answer to the question as asked. A device that CREATED its note therefore looks once on each of the next three completed syncs, and if it ever sees two notes of that name it says so — once — and stops: *"another Cockpit settings note arrived from a different device — paste its id into the Settings note field to use that one instead"*. Three searches, armed only by a creation (an adopt has nothing to collide with), and it never acts on its own; which mailbox to keep is the user's decision.

**Pins.** Five more (458). A note the index has not caught up with is connected to rather than duplicated — zero POSTs, the field on the existing id, the one-time merge running once; the same for a non-canonical exact title, which now connects at once and raises no "no note titled" notice; a trashed note carrying the title is dropped by the scan just as the search half drops it, so a fresh note is created instead of the binned one being adopted; a device that created its own note reports a rival exactly once across five syncs and neither writes to it nor repoints itself; and a device that adopted issues no such searches at all. The harness gained a `titleSearchBlind` switch that models the stale index (the note is served by the listing and invisible to the search), and its bare `['notes']` stub became a real `updated_time`-ordered listing honouring `limit`, with `options.recentNotes` still overriding it for the suggestion checks. Two mutations, each caught by the check written for it: dropping the scan fails both stale-index checks, and never arming the rival watch fails the rival check.

**Release.** v2.6.0 ships with 467 harness checks, all passing, and 123 Playwright tests in 21 files (116 run, 7 opt-in showcase captures). The full suite was run locally as the release gate on the release commit: 116 passed, no retries, in 21 minutes 34 seconds. The targeted runs earlier in the day found two spec-only faults in the newly written files (a race against Cockpit's 3 s notebook poll in the picker spec, and a stale panel frame plus an unmet "All notebooks" precondition in the excluded-notebook case) and no plugin fault.

## 2026-09-13 — v2.6.1: both reference fields show the name AND the id

The owner's refinement, in his own words: *"whatever user type - name or ID - we will show ... So the user will see both name and ID"*, and *"I want Parent/Sub (ID) for notebooks as well."* Cockpit has two settings that hold a REFERENCE to something rather than a value — **Excluded notebooks** and **Settings note** — and both showed only the name. A name is not an identity: two notebooks called "Archive", two notes someone titled the same, and a field that is pointed at exactly one of them looks identical either way. They now read `Lab / Joplin (fdfd6c06), Archive (a1b2c3d4)` and `Joplin Cockpit Plugin Settings (310b413d)`.

**Why the id is SHORT, and why that is not a style choice.** A Joplin String setting renders as a single-line `<input>` at an inline 50% width (`SettingComponent.tsx`); there is no multiline subtype, and the element's DOM id is a React `useId()`, so no stylesheet can reach it to wrap or widen it. The field cannot wrap and cannot be resized, so the text has to be short enough to READ in a narrow box — and a full 32-character id beside every name is not. Eight characters are, and they are lengthened two at a time (8 → 10 → 12 … → 32) for as long as anything else on offer shares the prefix, so what is shown always names exactly one thing.

**Display and parse are exactly as wide as each other**, which is the rule the whole thing hangs on. `src/core/shortId.js` is a new pure, dependency-free leaf — the same UMD shape as `horizons.js`, `between.js` and `settingsNote.js`, required by the notebook side and bundled into the host, and require()d by the Node harness so the unit checks pin the code that runs. It writes a bracketed id only in a form it would read back (6 to 32 hex characters, six being the floor at which a bracketed word is an identifier rather than part of a name), and reads one back only in the form it writes. An id that is not hex — a fixture, something foreign — gets no brackets at all rather than brackets that would not survive the round trip.

**The notebook field still parses back**, because it is still a field the user types into. Each comma-separated entry keeps every spelling it had — a bare name, a `Parent/Sub` path, an id — and gains the display form. A trailing ` (hex)` is stripped ONLY when what is in the brackets is the start of an id the notebook map actually holds; otherwise the whole entry is the name, which is what keeps a notebook genuinely titled `Budget (deadbeef)` working (it is excluded by name, and gets its own real id added beside it). When the stripped prefix names exactly one notebook, **that id wins over the name in front of it**: the user may not have re-typed the setting since renaming the notebook in Joplin, and the id is the half that was still true, so the exclusion holds and the shown name catches up. A prefix several notebooks share settles nothing and the name is resolved as it always was. An entry that resolves to nothing is still kept verbatim — and unadorned, there being no id to show.

**The note needed a hidden id, for a reason the notebooks did not have.** A short prefix cannot be turned back into a note without scanning every note there is, so `settingsNoteResolvedId` (String, `public: false`) now holds the full 32-character id and is the source of truth for every read and write in `settingsSync.ts` — precisely the relationship `excludedNotebookIds` has with `excludedNotebooks`. The visible field is the user's input and the display. `parseSettingsNoteReference` gains a sixth spelling, `display`, and the rule is a fork: a short id that is the START of the stored one means UNCHANGED — no search, no repoint, no re-merge, and not one settings write — which is the path every startup of a connected device takes and the one place where re-arming `pendingAdoption` would fold this device's profiles into the note on every single launch; a short id that does NOT match means the user edited the box or pasted another device's text, and is resolved from scratch by the title in front of it, through the one `findNotesTitled` path, as a repoint like any other. The hidden id is always written BEFORE the visible text, because writing the visible text re-enters the settings onChange handler and the pass that follows can only recognise that text as "the note we already have" by comparing it against the stored id. Both writes are guarded by a value comparison — the loop pattern `resolveExcludedNotebooks` has always used.

**The read is where the field learns the note's name.** It already fetches `title` with the body (that is the guard that refuses to write Cockpit's payload over "Dear diary"), so it is the one place that knows what the note is called, and it is where the field becomes `<title> (<short id>)`. That single placement gives two things for free: a note the user renames is followed by the shown name, and an install made before any of this existed — whose field holds a bare 32-hex id — migrates on its first run. The migration is deliberately NOT a repoint: a bare id still parses as an id, so it fills the hidden setting without writing the visible field, and the field is then rewritten by the read, whose own write resolves as "unchanged" and settles. No re-merge, no extra PUT. A note that is not a settings note at all is the one case the field is left alone: someone who pasted the wrong id should go on seeing exactly what they pasted.

**The one interaction that could not be broken** is 2.6.0's data-loss rule: while a settings note is connected, an excluded-notebook id whose notebook is not in the map is KEPT, never dropped. A kept id has no entry in the map, so no `Path (id)` can be built for it — and the rule that an unresolvable entry is kept verbatim is exactly what makes that come out right: the entry arrives as text, is not regenerated, and is written back byte-identical. Pinned directly: with a note connected, one notebook missing from the map and the payload already in display form, both halves of the pair come through a resolve pass unchanged, each key is written exactly once (the apply itself, not a second time by the resolver the apply's own write runs) and nothing is published back.

**Pins.** Thirteen new checks, harness at 480, and eighteen existing ones taught the new text. New, on the pure side: the short id itself (eight by default, ten when eight is shared, twelve when ten is, the whole id when a rival differs only in the last character, lower-cased, and the refusals — anything not 6–32 hex gets no brackets); the split that reads one back, including the last-group rule that lets a name carry brackets of its own; the display form as the note reference's sixth spelling, with the five older spellings and a bracketed non-hex title untouched; and the two implementations of both functions compared case for case, because `settingsNote.js` is loaded in webviews and by the harness alone and therefore carries its own copy of them rather than requiring `shortId.js`. New, through the live bundle: a typed name coming back as `Name (id)` and a second resolve pass over Cockpit's own text writing nothing; a path entry keeping its path while twin ids lengthen to ten; the id winning over a stale name and the label refreshing; `Budget (deadbeef)` not misparsed; a typo kept bare; the note's migration from a bare id and its non-repointing; a field already in display form costing one read, no search and no re-merge; the shown name following a rename with the id untouched and nothing published; an edited display form repointing and merging properly; and the keep-rule check above. Four mutations, each caught by the check written for it: stripping any bracketed group whatever is in it (the split check and the reference check — on the notebook side the map test rescues it, which is the point of having both); a short id that never lengthens (the twin check and the unit check); the display form re-arming the merge (the steady-state check, which is the whole of that bug's shape from outside); and the name winning over the id (the rename check).

**Not driven in Playwright.** `e2e/whereabouts-commands.spec.ts` types a bare notebook name into Excluded notebooks and never reads the field back — it polls the panel for the to-do disappearing — and `e2e/settings-note.spec.ts` types the note's title and then reads the NOTE, not the field. `setCockpitTextSetting` polls the input's own value inside the Options visit, before the setting is saved and therefore before any rewrite, which is already what happens today when the Settings note field is rewritten from a title to an id. Both specs typecheck unchanged.

**What the review found.** Two must-fix defects, both reproduced against the built bundle, and both the same shape: the notebook side can ask its map whether a bracketed group is really an id, and the note side has nothing to ask.

*A pasted display form could create a SECOND mailbox.* `parseSettingsNoteReference` returns `display` for any text ending in ` (<6-32 hex>)`, and the resolver then searched the title half only — so a user who copies device 1's field text (which the README now prints verbatim) into device 2 before the note has synced down had the suffix stripped, the canonical title left standing, and the create branch fired: a second `Joplin Cockpit Plugin Settings`, two devices talking past each other in silence. That is precisely the outcome the typed-title guard was written to refuse, arriving by a door the guard did not cover. The create gesture is now gated on `reference.kind === 'title'`: a display form is text Cockpit itself wrote on some device, so it always means "this note exists somewhere", and it waits — the title is remembered, the toast says it was not found, and the next completed sync connects it. The same faith had a second cost: a note genuinely titled `Cockpit Settings (20240101)` could no longer be connected to by typing its own name, because digits are hex and a real part of the name was eaten (`(123456)`, `(decade)`, `(facade)`, `(abc123)` all do it). When the name half finds nothing, the whole field text is now tried once as the title it may well be.

*The new description promised something that did not work.* The Excluded notebooks copy says "Type a name, a Parent/Sub path, or a notebook id", and the README said the same — but `resolveTypedEntry` handed everything that was not a display form to `resolveEntry`, which has only ever known titles and paths, so a pasted 32-hex id resolved to nothing and was kept as a typo. Implemented rather than retracted, because the field now *prints* ids and a user who wants to be exact will paste one: a bare full id is matched against the map (as a 32-character prefix, which is exactness by another name, and so case-insensitively on both sides) and comes back rewritten as `Name (id)` like anything else. An unknown 32-hex string still matches nothing and is still kept verbatim.

**Pins for the review.** Three more checks (483). Pasting the canonical display form with the note absent creates nothing, points at nothing, leaves the field as pasted and says it was not found — and then the note arrives with a sync and it connects, folding this device's own profile in exactly once. A note titled `Cockpit Settings (20240101)` connects by its exact title, with nothing created. A full notebook id pasted into the Excluded notebooks field excludes that notebook and comes back as `Name (id)` (upper case included), while an unknown id stays a visible typo — and the same check reads the registered description and the README sentence back, so the copy cannot drift from the behaviour again. The cross-implementation check between `shortId.js` and the copy inside `settingsNote.js` stopped being a list of seventeen cases somebody thought of: it keeps those and adds three thousand generated ones from a seeded LCG (exact 32-bit arithmetic via `Math.imul`, so it is a large fixed set rather than a coin flip), over real-shaped ids, near misses, junk, surrounding whitespace and rivals deliberately built to share a prefix. Four more mutations, each caught by the check written for it: letting the create branch accept a display form; dropping the raw-text retry; dropping the pasted-id lookup; and — the one the old list could not have seen — `settingsNote.js`'s copy quietly ceasing to trim, which no hand-written case had whitespace to catch and the generated ones fail on the first few hundred.

**What the re-check found: the two searches were in the wrong order.** The fix above gave a display form a second lookup — search the name half, and if that finds nothing, try the whole field text as the title it may well be. The order was backwards, and with two notes in the vault it connected to the wrong one and wrote into it. Reproduced: with both `Cockpit Settings` and `Cockpit Settings (20240101)` present, a user who types the exact, MORE specific title `Cockpit Settings (20240101)` had the name half searched first, which matched the PLAIN note exactly; the fallback therefore never ran; the device connected to that note, rewrote the user's own typed text to `Cockpit Settings (11111111)`, ran a first-connection merge and PUT this device's profiles into a mailbox the user had never named. Typing the more specific name and getting the less specific note is the wrong answer to the clearest question a user can ask.

So the literal text the user typed is searched FIRST, and the guess that Cockpit wrote those brackets is only the fallback. A display-form repoint costs two lookups instead of one where the guess turns out to be right, which is the cheap half of the trade; the steady state — the field already naming the note the hidden id holds — still costs none at all, because it returns long before either search. The create branch stays gated on a typed title.

**And one hardening that was never a regression.** A notebook with a BLANK title produced the label `" (e1e1e1e1)"`, which the parser refuses outright — it wants a non-blank name in front of the brackets — so the id was dropped on the very next resolve pass and the exclusion silently lost. Main lost it too, by writing an empty label that simply vanished from the comma list, and writing the bare empty label here was measured and loses it in exactly the same way. Since there is no name to show, the entry IS the full id — the one string that names such a notebook and survives being read back, which the pasted-id lookup above had just made resolvable. Nothing that cannot be read back is written any more.

**Pins for the re-check.** Three more (486). With both notes present, typing the exact bracketed title connects to the BRACKETED note, leaves that name in the field, merges into that one and writes nothing at all to the other — pinned down to the single search query that was issued. With only the plain note present the name half still answers, as the second of exactly two queries, and still creates nothing. And a nameless notebook keeps its exclusion through a resolve pass over Cockpit's own text. Three mutations, each caught: putting the two searches back in the old order (both order checks); dropping the literal-text lookup altogether (those two plus the hex-title check); and writing the blank-titled notebook as `" (e1e1e1e1)"` (the blank-title check). The earlier five were re-run against the new tree and all still fail where they did.

**Release.** v2.6.1 ships with 486 harness checks, all passing, and the full Playwright suite run locally as the release gate on the release commit: 115 passed, 7 opt-in showcase captures skipped, in 22 minutes 6 seconds. One case (`search-commit` › "a re-render mid-selection keeps the dropdown filter text, its caret and the focus") stalled to its 240 s timeout once and passed on retry in 4.6 s; it touches nothing this release changed. The two specs that drive the changed settings fields, `settings-note` and `whereabouts-commands`, both passed unmodified, which is what the implementer's argument predicted: Joplin's config screen stages a String setting in its own state and only saves on OK, so a rewrite cannot land while the Options screen is open.

## 2026-09-13 — v2.6.2: the whole id in both fields, and the excluded text catches up at startup

The owner installed 2.6.1 and came back with two things, both real, both reproduced against the built bundle.

**The shortened id read as a different id, so it is gone.** His settings note is `310b413d415e40a0a80a883c65bda866`; the field said `Joplin Cockpit Plugin Settings (310b413d)`, and he asked why the id in the settings was a different one from the note's. It was not a different one — it was the first eight characters of it — but nothing in the field says so, and an identifier a reader cannot compare with the identifier it names is not doing the job the display exists to do. The reasoning 2.6.1 shipped (a Joplin String setting is a single-line `<input>` at an inline 50% width, it cannot wrap, so the text has to be readable in a narrow box) is still true about the box and was the wrong trade: **his call, and the one implemented here, is to print the whole 32 characters** and let the box scroll. Both fields now read `Joplin Cockpit Plugin Settings (310b413d415e40a0a80a883c65bda866)` and `Lab / Joplin (fdfd6c06e6f549df944a4fb442e1f318), Archive (…)`.

**Parse stays wider than display, which is the migration.** Every field 2.6.1 wrote holds eight characters in brackets, and that text has to go on naming the same thing. `splitDisplayID` still reads back 6 to 32 hex characters, `idsWithPrefix` still matches by PREFIX rather than equality (a full id is simply a 32-character prefix of itself), and the settings note's "is this still the note I am holding?" test is still `stored.indexOf(id) === 0`. So a 2.6.1 field resolves to exactly what it always named and is rewritten whole on the spot — and, on the note side, is still the UNCHANGED path: no title search, no repoint, no re-merge. Getting that one wrong would have folded every 2.6.1 user's local profiles back into their settings note on first launch, which is why it has a pin of its own.

With the display side no longer shortening anything, the collision-lengthening half of `src/core/shortId.js` was dead code, and a half-used helper is worse than none: the module is now `src/core/displayId.js`, holding `displayID` (the id as shown — the whole of it, lower-cased, and `""` for anything that is not 6–32 hex, which is still the one refusal) and `splitDisplayID` (unchanged). The dependency-free copy inside `settingsNote.js` was reduced the same way, and the cross-implementation check still compares the two copies case for case — the seventeen hand-written cases and the three thousand seeded-LCG ones, retargeted at what survives.

**The real bug: an existing install never upgraded its Excluded notebooks text.** His field still read `Archive`, with no id at all, after however many restarts. The visible text has exactly two rewrite sites and neither of them runs at startup. `resolveExcludedNotebooks` (src/core/settings.ts) is reached only from the settings `onChange` handler, so it needs the user to edit that very field. `reconcileExcludedNotebookText` (src/ui/panel/panel.ts) is reached only from the folder poll, and only when the folder signature actually CHANGES — the first poll of a session records the baseline and returns. So a stored value in an older form sat there until the user retyped the setting or created, renamed or deleted a notebook. The Settings note field looked like it had migrated itself only because its own startup read is what rewrites it; the notebooks have no such read.

`src/index.ts` now runs one refresh pass, and the placement is the whole of it: **after** the settings-note startup read, because that read can apply another device's exclusion pair and this pass must canonicalise the pair that won rather than the one it replaced (and because `setupSettingsSync` has to have run for `isSettingsNoteConnected()` to mean anything); **before** the first `refreshInterfaces()`, so the first paint already uses the reconciled exclusion and nothing is drawn twice. It is the SAME resolver the onChange handler runs, with the repaint suppressed, rather than a third rewrite site with rules of its own — 2.6.0's bare names, 2.6.1's short ids and the current form all land in the current form, and there is one place where that is decided. With the field empty and no ids stored the resolver returns before the notebook map is asked for, so an install that never turns the feature on pays nothing for it.

**The v2.6.0 keep-rule is the thing a startup refresh is most likely to break**, and it survives untouched: while a settings note is connected, an excluded id whose notebook is not in this device's map is KEPT, never dropped. At startup that matters more than anywhere else — a sync may not have brought the notebook in yet, and a pass that "tidied" it would delete the user's exclusion on every device. An entry the map cannot label keeps its existing text verbatim, its id stays in the hidden list, and where nothing else changed the pair is written back byte-identical, which is to say not written at all.

One consequence worth stating plainly: a user running 2.6.1 on one device and this build on another, with a settings note carrying an exclusion, will see the two rewrite the visible text at each other — one to eight characters, one to thirty-two — once per sync round until both devices are upgraded. The ids never change, so nothing is lost and nothing is at risk; it costs one note revision per device per round and stops of its own accord.

**Pins.** Eight new checks, harness 486 → 494, and about twenty existing ones taught the new text. The backbone of the new ones is the shape the 2.6.1 review lacked — **a startup where nothing else happens**: a 2.6.0 bare name gains the id with exactly one write of the visible half, no write of the hidden half and no PUT, and a second startup over what the first one left writes nothing at all; a 2.6.1 short id is rewritten whole on the same terms; a field already in the current form is not written at all; the feature OFF costs no exclusion write and no notebook-map request of its own (the TTL cache means a count alone cannot prove that, so the early return is read out of the source as well, and the comment says so); a short id is matched by prefix even when another notebook now carries the name the field still shows, so the exclusion stays where the user put it; the startup pass obeys the keep-rule with a notebook missing from the map (both halves byte-identical, no write, the armed write finds nothing to publish); the startup pass upgrades what it can label while keeping verbatim what it cannot, and what it then publishes carries both ids; and on the note side, a field 2.6.1 left holding a short id is recognised as the same note — no search, no repoint, no re-merge, no PUT — and rewritten whole.

**Mutations, each caught by the check written for it.** Removing the startup refresh: the three startup-format checks and the settings-note upgrade check. Letting the startup pass ignore the keep-rule: both new keep-rule checks, plus the three 2.6.0 ones that now run through it. Reintroducing truncation in `displayId.js`: the no-truncation check (which reads the three display-path sources for `slice(0,`, `substr`, `substring` and an ellipsis) and thirteen behavioural ones; doing it in `settingsNote.js`'s copy alone: the no-truncation check, the cross-implementation check and six note-side ones. Making the 2.6.1 short form count as a repoint (`stored === id` instead of `indexOf === 0`): exactly the check written for it, and nothing else — which is what it would have looked like in the wild, too. Dropping prefix matching from the parse path: the two short-id checks, the startup upgrade check and three 2.6.1 ones.

**e2e unchanged.** `e2e/whereabouts-commands.spec.ts` types a bare notebook name into Excluded notebooks and then polls the panel for the to-do disappearing; `e2e/settings-note.spec.ts` types the note's title and then reads the NOTE. Neither reads either field back, and `setCockpitTextSetting` polls the input's own value inside the Options visit — before Joplin saves the setting, and therefore before any rewrite. Neither spec restarts Joplin mid-run, so the new startup pass cannot land inside one either. Both typecheck unchanged; not run here.

**What the review found: the startup pass was resolving the TEXT, and a stale name deletes an exclusion.** The first cut of it simply called `resolveExcludedNotebooks` with the repaint turned off — the onChange function, which reads the visible text and writes the id list. That is the right direction when the user has just typed in the box and the wrong one when nobody has touched anything, because a name goes stale without anybody typing: another device renames the notebook and syncs, and the text in the field is now a name that matches nothing. Reproduced on exactly the owner's install state — `excludedNotebooks = "Archive"`, `excludedNotebookIds = b0b0b0b0…`, the notebook renamed to `Archived` from another device while Joplin was closed — the startup pass wrote the id list to `""`. The exclusion was gone, the to-do inside that notebook was in the very first paint, and with a settings note connected the empty pair went out to every device one debounce later. It could not even heal itself: `reconcileExcludedNotebookText` early-returns on an empty id list, so no folder poll would ever rebuild it. Two variants were as bad in different directions: if another notebook had TAKEN the freed name, the exclusion moved onto it; if the name had merely become AMBIGUOUS (a second notebook of that name created elsewhere), a notebook the user had never excluded was hidden everywhere and published. The v2.6.0 keep-rule covers none of this — it rescues an id whose notebook is ABSENT from the map, and here the notebook is present, under another name. This was a regression in the strict sense: on main nothing could run the resolver at startup at all, and the folder poll's reconcile rebuilds the text FROM the ids, which is why it survives a rename.

The rule now: **at startup, nothing the user did not do may add or remove an exclusion.** The pass is ID-AUTHORITATIVE — the stored ids are read and never written, and only the visible text is rebuilt around them, by a new pure helper `canonicalTextForStoredIds` in `exclusion.ts`. An id the map can label gets a label built fresh, which is both what upgrades an older display form and what makes the whole thing rename-proof; an id the map cannot label keeps the text that named it, verbatim, which is the keep-rule's half and is why that pair still comes through byte-identical; an entry standing for no stored id — the user's own typo — is kept verbatim too, unless a stored id with no text of its own needs the slot, which is precisely the stale name that id used to be written under. The association from an entry back to a stored id is narrower than `resolveTypedEntry` on purpose: the bracketed id first, by prefix (so any version's text reads, and so an id whose notebook is missing can still be recognised), then a bare id, then the name — and a notebook that merely HAPPENS to carry the name is not an answer, which is what stops the exclusion moving. `resolveExcludedNotebooks` is back to byte-identical with main: the onChange path was not touched.

**Pins for the review.** Five more (499), and every one of them models the world CHANGING under the text rather than a quiet startup, which is the blind spot two rounds in a row: a notebook renamed while Joplin was closed keeps its exclusion, the text follows it to the new name, the id list is never written and the to-do is absent from the first paint; the same with a settings note connected, where what is published carries the id and never an empty list; a notebook that took the freed name does not take the exclusion with it; a stale name that has become ambiguous adds nothing; and an entry standing for no stored id is left exactly as the user left it. The source-level no-truncation scan was widened at the same time to `settingsSync.ts` and `panel.ts` — every file that builds or writes one of the two fields — and now catches a first-n-characters regex and an ellipsis literal as well as `slice`/`substr`/`substring`, while deliberately not matching a `.slice` on an array or an ellipsis inside a real sentence. Mutations, each caught: reverting the startup pass to the onChange resolver (all five new checks plus three of the earlier ones); rebuilding the text from labelable ids only, which is the tempting reuse of `canonicalTextFromIds` (both startup keep-rule checks, the typo check and three 2.6.0 ones); letting the association match a notebook that merely carries the name (the ambiguous and taken-name checks); a first-n-characters regex in `settingsSync.ts` (the widened scan and 26 behavioural checks); a cut id plus an ellipsis in `panel.ts` (the widened scan and three more).

**What the re-check found: our own write was still being read back as a user edit.** Writing the visible field re-enters the settings `onChange` handler, and the resolver there reads the TEXT and writes the IDS. For the two writers that are user actions that is exactly right; for the startup pass it is not, because the text it writes was computed FROM the stored ids and has nothing left to say — while the resolver reading it back can ADD an exclusion. Reproduced: `excludedNotebooks = "Archive, Work"` with only `Archive`'s id stored, `Archive` renamed to `Archived` while Joplin was closed, and a notebook genuinely titled `Work` created elsewhere since. The pass did its job — relabelled the id, kept `Work` verbatim — wrote the text, and the re-entering resolver then excluded the new `Work` notebook, wrote its id and published it. None of the three preconditions is exotic: a leftover entry is a state the setting's own description promises (a typo stays visible so you can see it), and a text rewrite is guaranteed on the first 2.6.2 launch of every install still holding a 2.6.0 or 2.6.1 form. So the re-entry is suppressed outright: a module-local one-shot token holds the exact text the pass wrote and the `excludedNotebooks` branch of the handler consumes it — dropped whether or not it matches, and matching only while the field still holds precisely that text, so a real user edit is resolved normally whatever order the host delivers the change in. A token rather than a boolean around the `await`, because Joplin batches a settings save and fires `onChange` once, afterwards, by which time a flag would already be false. The guarantee is now the whole sentence: nothing the user did not do adds or removes an exclusion.

**And the backstop had stopped backing anything up.** Widening the no-truncation scan to `settingsSync.ts` and `panel.ts` came with a narrowing nobody noticed: the slice shape was rewritten to require an id-shaped receiver, and 2.6.1's own line is `var prefix = text.slice(0, length)` — fed the real shipped file, the scan found nothing at all. Any `slice`/`substr`/`substring` of anything is flagged again, with the receivers that are genuinely arrays named in a two-word allow-list instead of inferred from a name, alongside the first-n-characters regex and the ellipsis-literal shapes. The scan is now tested against itself: the exact 2.6.1 line, a regex truncation and a cut-plus-ellipsis must all be caught, and an array slice and an ellipsis inside a real sentence must not be. Verified by hand against `git show main:src/core/shortId.js`, where it flags `text.slice(0`, and against all five scanned files on this branch, where it is silent. **Pins:** three more (501). The re-entry reproduction — the notebook that has since taken the leftover name is NOT excluded, the ids are untouched and the write sequence carries no id write at all; a user edit after that startup still resolves to its notebook, and so does the one after it; and the scan's own self-test. Mutations: removing the suppression (both new checks), making it permanent instead of one-shot (the user-edit check), and putting the id-shaped receiver back into the scan (the self-test, which is the failure the review had to find by hand).

## 2026-09-29 — large collections: the Notes section reads the listing, not the search

**The report.** plutoBase (Windows, Joplin 3.6.16, Cockpit 2.6.2, eleven other plugins including Jarvis) installed Cockpit on a large collection: the first run hung Joplin for minutes, it stayed laggy afterwards, Settings › Plugins was too unresponsive to disable it, and they deleted the plugin folder by hand and called Cockpit "effectively malware" (forum thread 50655 #13, help topic 51104). Both replies pointed at Help › Toggle safe mode; this entry is the fix.

**The cause, read out of the 3.6.14 bundle.** The data API's search route answers every page by running `notesForQuery` over the WHOLE match set, projecting and sorting all of it, and only then slicing one page (limit at most 100). Paging M matches costs about M²/100 row loads, all in Joplin's main window. A fresh install's profile ("All todo and notes": `showNotes: true`, every completed period shown, no criteria) paged every note in the collection through that route on every refresh, drew a row for each, and the 60 s timer started it again. The plain `GET /notes` listing is a different animal: `paginatedResults` builds `SELECT … ORDER BY … LIMIT n OFFSET d`, so a page costs the page.

**Measured, 20,000 notes + 1,000 to-dos** (`e2e/perf-large-vault.spec.ts`, opt-in with `COCKPIT_PERF=1`; seeding keeps a template profile under `e2e/.profiles`). One `type:note` search page: ~1,000 ms. One `type:todo` page with 1,000 matches: 28 ms, the whole walk 333 ms. One listing page: 10–32 ms, all 211 pages 5.5 s in small non-blocking pieces. On launch, measured with a 100 ms heartbeat in the main window: without Cockpit no lag at all; with 2.6.2 the window was blocked 62 s of the ~80 s it was watched after the UI came up, 27 stalls over a second, and the panel had drawn nothing after three minutes; with this fix the panel paints 8.5 s after the UI is up, with about 1.8 s of lag over two and a half minutes and no stall over a second.

**The cap is 1,000, and measured.** The first cut capped the section at 200, and Slava's answer was the right one: his own collection is 881 notes, so his Notes section would have lost three quarters of itself, for no speed at all, since the speed comes from the listing, not from the cap. Measured on the same 21,000-item collection: with no cap the listing is fetched fast but 21,000 rows (84,000 DOM nodes) take 21.7 s to paint, 55 s of lag over 2.5 minutes with stalls up to 3.9 s, and the process tree reaches 3.2–3.5 GB. With a cap of 200: first paint 8.5 s, 1.2 s of lag, 1.9 GB. With a cap of 1,000 (2,000 rows with the to-dos): first paint 8.5 s, 1.8 s of lag, longest stall 0.55 s, 1.9 GB, which is the same as 200. So the cap only guards drawing tens of thousands of rows, and it sits where an ordinary collection never meets it.

**The fix** (`src/core/joplin.ts`). A query with nothing for the search engine to do — no profile criteria, nothing typed, not any:1 (`isUnfilteredQuery`) — no longer goes to the search for its notes. The Notes section reads the live listing newest first (`listRecentNotes`) and stops at a cap: 1,000 rows, with a footer that says so and a "show more" button adding 1,000 per click (`NOTES_BATCH` in panel.ts, per session). Filtered notes still go to the search, which is what understands tags and words, but read newest first and stop at the same cap, narrowing page by page so the cap counts rows that will be shown. The to-dos stay on the search, which is the cheap route while the set is small; an unfiltered to-do search that runs past ten pages (1,000 to-dos) moves to a full listing walk, narrowed with the same client-side terms the any:1 path already had, and stays there for the session. A filtered to-do search is never cut short. The listing asks for `deleted_time` and drops trashed rows itself whatever the route does with the trash, deduplicates by id (an update mid-walk can shift a row between pages), and for a notebook whose title holds a double quote — which cannot go into `notebook:"…"` — the notebook narrows the listing itself, so the cap is not spent on other notebooks.

**Compared with Inline Tag Navigator**, which Slava pointed at because it never hangs on large collections: it never pages the search either. It walks `GET /notes` fifty at a time with three small fields, keeps its own in-memory database, re-reads a body only when `updated_time` moved, and its periodic full rescan defaults to off — one scan at start, then per-note updates on change events. Cockpit's checkbox-count cache already follows the same stamp rule; the remaining difference is the 60 s full refresh, which after this fix costs one small to-do search and about three listing pages.

**Memory**, for the record, since Slava's own Joplin was holding ~3 GB. Per process at the end of a run: every plugin gets its own renderer at 150–190 MB, whatever the plugin does, so a dozen plugins is well over a gigabyte before any of them works. Cockpit's own share on top of its runner is about +180 MB in the main window's renderer (its panel iframe lives there), of which only +26 MB is JS heap. Loading Cockpit as a dev plugin also opens a DevTools window, which inflates the harness numbers.

**Pins.** Eight new harness checks (501 → 509): an unfiltered view reads the listing newest first and runs no `type:note` search; the section stops at 1,000 with the footer, reads the listing only as far as the cap needs, and "show more" brings the rest and drops the footer; a section under the cap has no footer; excluded and trashed notes are dropped before the cap counts; a filtered notes search is newest first and capped the same way; an unfiltered to-do search stops at its budget, moves to the listing and goes straight there on the next refresh; a filtered to-do search pages to the end; a quoted notebook narrows the listing itself. Two existing checks were retargeted, both because the listing is live where the search is not: the stale-index-row check now proves the ex-to-do shows as the note it has become in an unfiltered view, and the search-path drop under a notebook filter; the any:1 cache-key source pin reads the new key. The harness serves the listing from the same fixtures as the two searches, told apart from the two older listing callers by asking for `todo_due`, and `todoSearchPages` models a to-do set too big for one page.

**Not addressed here.** A filtered search that matches tens of thousands of to-dos still pages the search to the end (it is the one route that understands the query, and cutting it would hide rows the user asked for). A profile that shows thousands of to-dos still draws them all. The 60 s tick still rebuilds the view rather than following change events the way Tag Navigator does.

## 2026-09-30 — 2.7 phase 1: the change feed, probed

**Why the feed is the foundation.** 2.7 gives Cockpit a local mirror of every note's metadata (`docs/BRIEF-2.7-local-mirror.md`). The mirror is built once from the `GET /notes` listing and then kept exact by Joplin's change feed, `joplin.data.get(['events'], { cursor })`. A refresh that today costs about 12 data calls on Slava's collection, and about 22 at 21,000 notes, becomes one empty poll, and an edited or synced note shows at once instead of after the search index's own 10 s timer. Everything the mirror promises rests on that feed. If a plugin cannot reach it, if a sync-applied change never lands in it, or if a cursor can step over a row, the mirror drifts and nothing notices. Phase 0 read the route out of the 3.6.14 bundle; this phase ran it, before any product code exists.

**How it was probed: a throwaway plugin, not Cockpit.** `e2e/fixtures/events-probe/` is a manifest and one plain `index.js`. There is no build step, because Joplin loads a dev plugin straight from a directory holding those two files. The spec points `plugins.devPluginPaths` at it on a profile where Cockpit is not loaded at all. The probe registers one command, `eventsProbe.call`, which takes a plain object and answers `{ ok, result }` or `{ ok: false, error }`. Its operations are one raw events call carrying exactly the query keys given (and no `cursor` key at all when there is none, because the route tests `'cursor' in query`), a note read by id, a sync, the version, and two operations of its own: the plugin's own `put` followed by a poll in the same call, and a poll armed to run the moment `onSyncComplete` fires. Every `joplin.*` chain in the probe is one read-and-call expression. The harness's audit only walks `src/`, so it was run on the probe separately: 17 chains, no offenders. The spec, `e2e/events-probe.spec.ts`, is serial and opt-in with `COCKPIT_PROBE=1`, like the perf spec. It changes notes from outside over the REST data API and reads the feed from inside the sandbox, which is where Cockpit will read it. It launches Joplin five times: one instance shared by scenarios 1 to 4 and the pruning snapshot, each of which takes its own cursors so none can see another's rows, and four for the sync scenario (A, B, A, B). Checks are collected and asserted at the end of each test, so a wrong expectation cannot hide the observations after it, and every observation is written to `e2e/.profiles/events-probe-findings.json`.

**Why `executePluginCommand` now returns the result.** A spec can reach a plugin command with arguments only through the app's own `CommandService`, which `--env dev` publishes as `window.joplin.commandService`. The helper awaited the command and threw its answer away. The host does hand a plugin command's answer back: the plugin window posts it on `mainWindowCallbackId`, and the host resolves the command's promise with it. So the helper was split in two. `callPluginCommand` runs the command and resolves to its answer, with no settle. `executePluginCommand` is that plus the 1.5 s settle; it now returns the answer too, which the two specs that already call it (settings-note and whereabouts-commands) simply ignore. In case the return path failed, the probe also wrote each answer into a note the spec could read over REST. That fallback was never needed: 149 of 149 answers came back as return values. The spec switched the note writes off as soon as the first answer came back that way, so they added no rows of their own to anything a scenario polled.

**What the run showed.** 6 of 6 passed in 1.8 minutes on Joplin 3.6.14, and from a plugin the route answers exactly as the source reads. Without a cursor it answers `{ items: [], has_more: false, cursor: "3" }`. The cursor is a string in every answer; a numeric cursor is accepted, reads the same rows, and is answered with a string. `fields` narrows the rows to exactly the keys asked for. `limit` is ignored: `limit: 5` with seven rows pending returned all seven. `'abc'` is refused with `Invalid cursor: abc`, and a cursor a million past the end is answered with an empty page and the same cursor echoed back. 150 creates paged as 100 rows (`has_more: true`, cursor `"119"`, the last row's id) and then 50 (`has_more: false`).

One note was taken through its life over REST. The create was type 1. A title change, a move, an `is_todo` flip, the trash (`DELETE`) and a restore (`PUT { deleted_time: 0 }`, which the route accepts) were each type 2. A permanent delete was type 3, after which the note answered 404. Three title updates since cursor `"11"` came back as one row whose id moved from 12 to 14. By the end of the run the table held 160 rows for 210 ids; the difference is rows replaced by later changes. Attaching a tag wrote no row and moved neither `updated_time` nor `user_updated_time`. Creating and renaming a folder wrote nothing.

**The row lands after the save, measured.** The first series was 20 REST PUTs, each followed by a plugin poll that came back 7–23 ms after the PUT answered: all 20 polls held the row. The second was 20 of the plugin's own `joplin.data.put` calls, each followed by a poll in the same call 0–3 ms later: only 12 held it. All 40 rows were there 500 ms later. The difference is the time between the write and the poll, not which route made the write. The REST poll had an HTTP answer and two IPC hops to cross before it reached the route, and Cockpit's own writes are exactly the case where the next poll comes that soon.

**Sync, two profiles, one filesystem sync target.** Profile A, with no plugin, created three notes and synced. Profile B, the probe, took its cursor before syncing and then synced: three rows, all type 1. A then edited one note, trashed one and deleted one for good, and synced. B took a fresh cursor and synced. It read the edit as 2, the trash as 2 with the very `deleted_time` A wrote, and the delete as 3, with the note gone. Each sync of the three notes took about 0.4 s.

In both rounds the poll armed on `onSyncComplete` ran as soon as the handler did and already held all three rows; the last of them had been written 55 ms and 25 ms earlier. That is two observations, not a guarantee, since the row is still written without being awaited, and it is one more reason for the follow-up poll below.

**Pruning, a snapshot.** About 50 s into the session the processed-change markers stood at resource 207, search 210 and revision 16. The 8 rows at or below 16 were all still there, because pruning also needs a row to be 90 days old. The revision service trails the other two by a long way, which only holds pruning back further. A 90-day prune cannot be staged in a run; the source rule is what says a row made in a session cannot be pruned in that session.

**What it settles for the design** (now in section 5 of the brief). **Cockpit's own writes update the store in the same code path** rather than waiting for the feed: an immediate poll after its own put missed 8 times in 20. The row that arrives later is then applied as an ordinary upsert. **Every triggered poll is followed by one more short poll.**

**Create and update are one upsert.** A note created and then written since the cursor shows up as a single type-2 row; the probe's own result note was exactly that, one row at id 3. So a 1 does not mean "new to the store", and a 2 does not mean "already in it". A trash is a 2 with `deleted_time` set, and it removes the note. A delete of an id the store never had is a no-op.

**The feed is note-only.** The notebook map therefore stays on its 3 s poll, and tags stay on the search: attaching a tag leaves neither a row nor a moved stamp for the mirror to see.

**The cursor lives for one session.** A stale or foreign cursor is never refused, only silently empty; the run's cursor a million past the end came back as an empty page and itself. So each launch takes its cursor before its listing walk and trusts no cursor it did not take itself. That keeps the brief's recommendation to rebuild the store at every launch rather than persist it.

**What remains.** Mobile. The harness cannot reach it, so nothing here speaks for it. The plan is to guard it: a single call wrapped in try/catch at startup, falling back to the 2.6.3 paths if the route is missing or throws. It is guarded, not proven, until a Pixel round runs a build that uses it. Tag detach was not exercised; the source says it writes no row either. No product code changed, and the harness stays at 509 checks.

## 2026-09-30 — v2.7.0: the local note mirror

**Why a mirror.** 2.6.3 fixed the freeze a forum user hit on a large collection: the Notes section stopped paging Joplin's search, which answers every page by re-running the whole search, and read the live listing instead, capped at 1,000 notes. But Cockpit still re-read Joplin for everything it drew: on every 60 s tick, after every change, on every profile switch. The 60 s refresh alone still cost a to-do search and a few listing pages, and an edit reached the panel only when Joplin's own search index caught up with it, which is what most of the optimistic layer and the reconcile ladder existed to hide. Slava pointed at Inline Tag Navigator, which never hangs on large collections, and its model is the other half of the fix: walk the note listing once, keep a database of its own, and after that follow changes instead of rescanning. 2.6.3 had borrowed its source, the listing; 2.7 adopts the model. Cockpit now keeps a local mirror of every note's metadata, built once and kept exact by Joplin's change feed, and every view that needs no Joplin search syntax is drawn from it with no data call at all.

**The change feed, read before it was used.** `joplin.data.get(['events'], { cursor })` is the data API's change log, and everything the mirror promises rests on it, so it was read in the 3.6.14 bundle (phase 0) and then run from inside a plugin (phase 1) before any product code existed. The feed is note-only: `Note.save` and `Note.batchDelete` are its only writers, so tags and folders never leave a row. It keeps one row per note, the latest: a note created and then edited since the cursor comes back as a single update, one created and then deleted as a delete of an id the mirror never had, so create and update are one upsert and a delete of an unknown id is nothing. The cursor is a string, passed back verbatim. A stale or foreign cursor is never refused, only silently empty, so a mirror can trust no cursor it did not take itself in the same session. The row is written after the save returns, without being awaited: an immediate poll after the plugin's own put missed it 8 times in 20, while every row was there 500 ms later. Changes that arrive by sync carry the same types as local ones: a synced create, an edit, a trash (an update with `deleted_time` set), a permanent delete. A trash and a restore are both updates.

**How the feed was probed.** `e2e/events-probe.spec.ts`, opt-in with `COCKPIT_PROBE=1`, loads a throwaway probe plugin without Cockpit and reads the feed from inside the sandbox while the spec changes notes over REST, and through a filesystem sync target shared by two profiles. 6 of 6 passed in 1.8 minutes. To get the probe's answers back, `executePluginCommand` now returns the command's result, and `callPluginCommand` is the same without the settle.

**The store.** `src/core/noteStoreModel.js` is the pure model, required by the harness as is: one record per note with the listing's fields, a revision that moves only when the contents do, and a drain plan that turns feed rows into fetches and removals. `src/core/noteStore.ts` is the driver. It builds shortly after the first paint and is never awaited, so the first paint keeps 2.6.3's timing. The build takes the feed's cursor first, then walks the listing by id, then replays the feed from that cursor, so whatever changed during the walk is applied on top of it. Runs are single-flight: a poll asked for while one is running becomes one more run after it, never a second one beside it. The cursor lives for the session, so every launch rebuilds; persisting the mirror was left for later, since a stale cursor cannot be told from a quiet one. A drain whose fetches would pass 200 notes rebuilds instead, and three failed builds in a row switch the store off for the session.

**The lost-note rule.** The listing is paged by offset. A note that leaves it after its page was read (trashed, deleted) shifts every later page left by one, and the walk can step over the note that sat at the next page boundary, a note with no feed row of its own to bring it back. So a build whose replay removes a note the walk had already read is not trusted: it ends not ready, and the next trigger walks again. Cockpit's own trash during a build counts too, because the removal it applies at once would otherwise hide the evidence from the replay.

**What triggers a poll.** A completed sync polls once. A burst of note changes is one poll after a 250 ms debounce. Cockpit's own writes update the record in the same code path instead of waiting for the feed. Every poll tied to a save is followed by one more half a second later, which brings the row that landed after the save. The tick polls without that follow-up: it is tied to no save, and an idle tick has to cost exactly one call.

**The availability guard.** The build's first call is a feed call without a cursor. If it throws, the route is not in this app, the store is off for the session with one warning, and every read keeps its 2.6.3 path. That is the whole mobile plan: the phone is guarded, not forked. The Pixel round then showed the feed answering on Android too, with no warning in the log.

**The reads.** Once the store is ready, a view with no profile criteria, nothing typed and no `any:1` is computed from the mirror: no search, no listing, no read by id. The notebook filter counts as local, because `formats.ts` hands the store the criteria before its `notebook:` clause together with the notebook's id set, sub-notebooks included. The order was read from the bundle rather than guessed. To-dos sort by due date, then title, then id: the search's own `todo_due` ordering is no order to copy, since its comparator in 3.6.14 never answers "greater". Notes sort by `user_updated_time`, newest first, then by id descending, which is the listing's own SQL order, so the 1,000-note cap and its "show more" footer keep exactly the notes 2.6.3 kept, ties included. Store answers go into the same result caches as search answers, under a key that names the store's revision; entries of an older revision are dropped, and every cached result is dropped when readiness drops, so an answer from before the store took over is never served again. Before the store is ready, and for the whole session when it is off, every read is 2.6.3's.

**Truth renders drain first.** Joplin's `onNoteChange` fires for the selected note only, so a REST client, another plugin or MCP can change a note without the plugin ever hearing about it. The renders that have to show such writes - a profile switch's truth refresh, a notebook-filter change, each rung of the reconcile ladder - drain the feed once (one events call) before they read.

**One predicate for the triggers.** `allConsumersStoreServed` in `timer.ts` asks whether the store answers every view Cockpit draws: the panel's current view (the calendar formats included) and each overview note's profile. It is built on the same function the reads ask, on the same criteria string, so a trigger and a read cannot disagree about a view. When it holds, a note change is one debounced drain and one render, with no per-note read and no reconcile ladder; a completed sync is the sync button's fast render, the settings note's read, one drain and one render. One view that still needs the search puts every trigger back on its 2.6.3 path.

**The tick draws only when something moved.** With every view drawn from the store, recomputing the panel every minute would redo work whose answer is already on screen. So each complete drawing records a stamp of everything it was drawn from that can change without Cockpit drawing again, and the tick draws only when the stamp no longer holds: the store's revision, the local date and time zone, for the month calendar the number of to-dos past due (a dot turns overdue the moment its due time passes), the notebook map's and the tag list's generations (neither writes a feed row), the profiles, whether the optimistic layer was empty through the drawing, and whether the per-refresh body cap left rings unread. The day turned out to be local midnight, not the day-start setting: the horizons, the completed buckets and the calendars' today all use midnight, and the day-start time only places a dropped to-do. An idle minute is now one events call, the notebook map's and the tag list's pages once their 20 s caches lapse, and no render at all.

**Not during a sync.** The store's own poll and the tick's both wait for a sync to end, and the completed sync catches up in one drain. A change to the open note mid-sync therefore takes the reconcile ladder, whose rungs drain the store, so it shows at the 1 s rung. The first review found that this case had been dropped; it is pinned.

**The store's render.** A drain that changed the mirror schedules one render per burst: a fast paint, then a fill of the changed rings only - a ring read before whose note has moved, and the ring of every note the drain fetched. The startup build's own render fills nothing, leaving the backlog to the ticks: filling 600 never-read rings at once right after the build was the one new stall the perf run found, a 644 ms probe. The second review caught two regressions of that fill and both are pinned. A note new to the mirror got no ring until the next tick, because its ring had never been read; a to-do created mid-session with three checkboxes, one ticked, now shows 1/3 on its drain's render. And after a sync of more than 200 notes the changed rings waited for the tick, because the rebuild inside a ready store's poll was reported as the build; a rebuild's render now takes the plain fill, at most 300 rings per list.

**The panel's own actions.** When every view reads the store and no sync runs - one gate, `storeServesAction`, built on the triggers' predicate - Cockpit's own writes go to Joplin as before, update the store in the write path, and show from the store in the action's own render: no completion override, no overlay entry, no reconcile ladder. That covers the checkbox tick, type flips single and batch, creates, the data-API moves, trashes, duplicates, drags to a day and between rows, drops on a heading, the alarm set and cleared, tags and the notebook actions. The feed's row, fetched by the follow-up, replaces the local write whole, so a type flip's reset due date and completion show as Joplin has them. A drain while the gate holds lets go of the overrides and entries of every note it fetched or removed, and a build or rebuild lets go of the whole layer; that closes the case of a to-do ticked in Cockpit, hidden by its view, then converted to a note and back or trashed and restored elsewhere, which used to come back ticked until the override's own timeout. If the store goes stale while an action runs, the action falls back to the optimistic path with no stale paint in between. Off the gate, and on every view that still reads the search, every action behaves byte for byte as before.

**A fetch that crosses an own write.** A drain's fetch by id can be answered before one of Cockpit's own writes and arrive after it: the note read just before the panel trashed it. Applying it would put the trashed row back for half a second. A per-note write count, moved by every own write, lets a drain drop such an answer; the note goes on a refetch list the next drain fetches whatever its rows say, because the write's own feed row may already sit in the page the dropped fetch came from. No clock is involved, only the order of the two events.

**Joplin's own "Move to notebook" keeps its ladder.** Cockpit never learns the target notebook - the command asks for it and moves the notes - so there is nothing it could write into the store itself. In 3.6.14 the command awaits its folder prompt and every move before it returns, so a drain right after it shows the move in the action's own render. But 2.9.17 and 3.0.15 ran the moves from the prompt's `onClose`, after the command had already returned, and Cockpit supports 2.9. So that one action keeps the reconcile ladder, whose rungs drain the store and render from it without a search.

**The one visible difference.** In a view that hides completed to-dos, a ticked row now leaves the list at once. On 2.6.3's search path it stayed, ticked, until the index caught up.

**The e2e side.** Beside the probe, `e2e/store-freshness.spec.ts` pins the promise with the tick at 1 s: a note not open in the editor, renamed, trashed or created over REST, shows within one interval (rename 1,016 ms, trash 959 ms, create 965 ms), and the open to-do's REST type flip shows through the note-change path in 363 ms. Along the way the e2e launcher had to keep the throwaway Joplin out of the developer's OS keyring. A fresh profile's first launch probes the keychain through Electron's `safeStorage`, and Chromium routes that to gnome-keyring over the session bus whenever the environment names such a desktop. With the keyring locked, a password prompt opened on the real screen and every launch hung behind it: seven specs, zero tests run. Joplin's flag parser rejects `--password-store=basic`, so the launcher isolates the child by environment instead - no desktop named, no reachable session bus - and Chromium falls back to its plain-text store. With the same prompt still open, plugin-loads passed 7 of 7 in 14 s.

**Measured at 20,000 notes and 1,000 to-dos** (`e2e/perf-large-vault.spec.ts`, two runs at the release gate on main, against the 2.6.3 record, with the record's 150 s window). First paint 8.46 s and 8.50 s after the UI is up, against 8.5 s. Main-window lag 1.32 s and 1.71 s over 150 s, against 1.8 s. No stall over 1 s; the longest gaps 0.45 s and 0.52 s. Process-tree RSS peaked at 2,048 MB and 2,054 MB, against the 2.6.3 record's 1.9 GB, with the main window's JS heap at 190 MB; both runs load Cockpit as a dev plugin, whose DevTools window inflates RSS. The idle tick, which in 2.6.3 was the full refresh (a to-do search and about three listing pages, plus the rings), is one events call, the notebook map's and the tag list's pages once their caches lapse, and no render; within the 150 s window the ticks were still filling the startup backlog of rings, 600 bodies each. The build's walk is invisible in the main-window probes. The store's memory, read from the plugin renderer's own heap (`process.memoryUsage().heapUsed`; Chromium's page-side `performance.memory` answered the same quantised 53,500,000 bytes before and after the build), is 10.5 MB for 21,000 records: 48.3 MB before the build, 59.3 MB after its replay. On Slava's own collection (881 notes, 169 to-dos) none of this is visible except profile switches that no longer wait for a search and edited or synced items that appear at once.

**Pins.** 97 harness checks across the five phases (509 to 606), each phase ending with the harness green, a reviewer pass and the e2e subset it touched: 41 of 41 for phases 3 and 4, and 69 of 69 across eleven specs for phase 5; the release adds one more, for the store's memory reading (607). Search-served views keep their pins untouched; a check was retargeted only where the store was the sole reason, and each retarget is recorded in the brief.

**What remains.** Drawing thousands of rows is still what hangs a large collection once the data is cheap, so the 1,000-note cap stays until a virtualised list, proposed as 2.8. A typed search still goes to Joplin's search, which is the engine that understands it, and one matching tens of thousands of to-dos still pages it to the end. Mobile ran this build on the Pixel 7 Pro with no warning in Joplin's log, so the change feed answers there too and the store runs on the phone; the guard stays for apps without the route. And two items are left for a next pass: a write-through cache for the current profile id, so the actions' gate costs no host read, and a version gate for the native move's ladder, once the Joplin release that made the command await its prompt is known.

## 2026-10-01 — v2.7.1: a drawing cap for to-dos

**Why.** 2.7 made the data side cheap, which left drawing as the last way a large collection can hang Joplin. The perf run from 2.6.3 had measured it: 21,000 rows drawn took 21.7 s to paint with 55 s of main-window lag over two and a half minutes, while 2,000 rows painted in 8.5 s with under 2 s of lag. The Notes section has been capped at 1,000 rows since 2.6.3, but the to-do side had no cap at all: every format drew every to-do the fetch returned, so a profile showing thousands of to-dos drew them all. The survey for 2.8 proposed a virtualised list (`docs/BRIEF-2.8-virtualised-list.md`). Slava shelved it for this small release: a virtualised list rewrites every row interaction the panel has (the drag and its between-row drop, selection, the touch adapter, reveal, the markup pins), while a cap and a panel-wide budget bound drawing with a fraction of that change, and first paint on tens of thousands of items turned out to be bound by the data calls rather than by drawing.

**What the cap does.** Every group of to-do rows stops at 1,000 (`TODO_SECTION_BATCH` in `formats.ts`) and keeps its first rows in its own order: the interval horizons, the date groups, basic's single list, the undated sections under the month and the week, and the month's selected day. A capped group ends with the Notes section's footer, same classes, nothing new styled: "Showing the first N of M to-dos in this group." with a "show more" button; both footers now write their numbers as "1,000". The button posts `showMoreTodos` with the group's key. The keys stay the same from one render to the next and differ between groups: the horizon's name, a day's YYYY-MM-DD, `all` for basic, `undated` for every undated group. A heading's `data-todo-ids` lists the drawn rows only, so its context menu acts on what is on screen. The gap below a capped group's last drawn row takes no between-row drop, on either drag, because the rows the cap left out follow it. The ring fill skips what the drawing leaves out: such a row's body is neither read nor owed, and its viewport index counts only drawn rows. Without that, a capped group above the viewport would push `priorityStart` onto rows nobody sees, and the ticks would spend their 600 bodies a minute (two renders of 300) on hidden rows until every one had been read. The fill and the drawing share one grouping pass per render (the date format's headings alone cost about 340 ms per 10,000 to-dos).

**The budget, from run C.** The cap bounds each group, not their sum. The perf spec with the new seed option ran 20,000 notes and 10,000 to-dos on the interval view (run C, template `perf-template-20000-t10000`). With the cap alone it drew Overdue, This Month, This Year and No Due Date at 1,000 each plus 1,000 notes, 5,112 rows. It missed every target: first paint 27.4 s, 9.65 s of main-window lag over 150 s, two stalls with a 1.27 s gap. A scratch build at 250 rows per group drew 2,112 rows: first paint 23.8 s, 3.85 s of lag, no stall, the longest gap 0.53 s. So one render now has a budget of 2,000 to-do rows (`TODO_DRAW_BUDGET`), in two shapes, because groups come in two kinds:
- **A handful of horizons, each worth a share.** Up to 20 non-empty groups (the interval view's eight at most, the month's selected day and its undated section), when the groups would draw more than the budget between them, each draws floor(2,000 / groups) — at least 100 — never more than its own limit, and says so in its own footer.
- **A chronological run of days, which reads best cut at a point.** Past 20 groups (the date view over months of to-dos), the groups are drawn in order, whole up to their own limits, until the next one would take the count past the budget. Every group from there on is left out under one trailing footer, "N more to-dos in M later groups.", whose "show more" raises the panel's budget by 2,000 for the session.

So until the user clicks "show more", the to-do rows of one render never pass 2,000, in every format: the groups of the interval, date and basic lists, the month's selected day and the calendars' undated sections. The week planner's seven day columns are cards bounded by their day, drawn whole and outside the budget. The Notes section keeps its own cap of 1,000 beside it.

**"Show more" on a group.** The host keeps, for the session, what each widened group draws (`todoSectionLimits` in `panel.ts`): what it showed at the first click plus 1,000, then 1,000 more per click. Like the notes limit, these are shared by every profile and format. A widened group draws that whatever the budget says, since the user asked for it. Against the budget, every group counts at one batch — the smaller of its size and 1,000, its own limit before any "show more" — widened or not. So a click moves neither the sum, nor whether the budget binds, nor the share, nor where the order shape cuts, and every other group draws exactly what it drew before. Three groups of 1,000 draw 666 each, and a click on the first draws 1,000 / 666 / 666. 1,000 / 900 / 400 draw 666 / 666 / 400, and a click on the first draws 1,000 / 666 / 400. It took two wrong rules to get here, both caught in review:
- The first left the widened group out of the sum. For three groups of 1,000 that dropped the sum to 2,000, so the budget stopped binding and the other two grew to 1,000 each: 3,000 rows in all.
- The second counted the widened group at what it drew before (666). That can still drop the sum under the budget: for 1,000 / 900 / 400 a click on the first let the 900 grow back.

**The time switch.** Most of the first paint left at 2,112 rows is data, not drawing. Before the note store is ready, an unfiltered to-do view pages Joplin's search, and the route re-runs the whole search for every page: 28 ms a page at 1,000 to-dos, about a second at 10,000. The 2.6.3 fallback switched to the listing walk after ten pages, whatever they cost. 2.7.1 asks time instead, which is what the user waits on. The search pages on while each page takes under 200 ms (`todoSearchPageSlowMs`) and the pages so far under 2 s in all (`todoSearchTotalSlowMs`). At the first slow page, or once the total passes 2 s, with more pages to come, it stops and stays on the listing for the session; the listing costs the same whatever matches. A 200-page ceiling stays as a safety, which no search of fast pages reaches before 2 s. A slow last page switches nothing, because the search is already done. A filtered search is never cut short. The trade-off is the old page budget's: when Joplin is busy at startup, a small to-do set's page can be slow too, and the view then walks the listing until the store serves it — once, with the store available, as the next paragraphs explain.

**Run C with the budget and the time switch (C2):** 2,712 rows (Overdue 400, This Week 112, This Month 400, This Year 400, No Due Date 400, Notes 1,000). First paint 19.2 s, 3.58 s of lag over 150 s, no stall, the longest gap 0.71 s, process-tree RSS peaking at 2,130 MB. The time switch fired on the first search page (one search call instead of ten) and took 8.2 s off first paint. The rest of the wait is the data walk over 30,000 items, with the main-window probes fast throughout: 713 listing pages, the fallback's walk for the first paint and then the note store's build walk two seconds later.

**One walk, not two.** The fallback's walk and the store's build walk are the same walk over the whole listing. So when the fallback decides to walk (on a slow page, or a slow search), the store is available and it is not ready yet, the render builds the store instead (`ensureBuilt` in `noteStore.ts`). The build is the ordinary one through the single-flight gate: the cursor first, the walk, the replay, the lost-note rule, the availability guard; a build already running is joined. The render waits for that one run, not the burst around it: a poll a trigger queues while the build lasts goes on in the background. The render then reads the store, exactly as once the startup build had made it ready. The startup timeout, two seconds later, finds the store ready and does nothing. With the store off, or a build that fails, the fallback walk runs as before. A filtered view never builds early.

**Run C with one walk (C3):** 2,712 rows, as in C2. First paint 16.8 s, 2.09 s of lag over 150 s, no stall, the longest gap 0.65 s, process-tree RSS peaking at 2,343 MB. One search call, and 301 listing pages against C2's 713: the store's build is the only walk.

**The better story is at 1,000 to-dos (B3).** At exactly 1,000 to-dos the to-do search fills its tenth page, which answers "more", so the ten-page budget walked the listing. 2.7.0's measured runs were therefore walking the listing twice too: the fallback's walk for the first paint, then the store's build. B3, the 20,000-note collection with 1,000 to-dos on this build, walks once: 211 listing pages against 443. Lag was 1.02 s against 2.7.0's 1.32 to 1.71 s, and RSS peaked at 1,945 MB against about 2,050. Its first paint, about 8.5 s, was still that boundary's: the budget in time removes it. At 28 ms a page the search now runs to its end in about 0.3 s, and the first paint walks nothing at all.

**First paint on tens of thousands of items is data-bound, and the walk was the cost.** On 30,000 items it was one walk of 301 listing pages. Joplin pages every listing with `ORDER BY id COLLATE NOCASE` (3.6.14's `requestPaginationOrder` marks every order case-insensitive), which its index cannot serve. So each page of the bare listing is a full scan and sort of the whole notes table, 25 ms at 20,000 notes, in Joplin's main window, 211 times over.

**The walk goes notebook by notebook.** `GET /folders/:id/notes` pages through the same helper — the same fields, `order_by`, `limit` and `page` — but applies `parent_id = ?` before the sort, so each page sorts one notebook's rows (read in the 3.6.14 bundle). The store's build now walks every notebook in the folder map that way (`walkNotebooks` in `noteStore.ts`), with the cursor still first and the replay still after.
- **Which notebooks.** The map is read afresh after the cursor is taken, so every notebook that existed then is walked. A notebook created later can only hold notes created in it or moved into it since, and each of those writes a feed row the replay fetches. A notebook deleted before its turn answers Not Found and is passed over: its notes went to the trash with it, which writes their rows too.
- **What the route serves.** It leaves out trashed notes like the bare listing. Unlike it, it lists conflict copies, which keep their own notebook; the mirror drops them as it always has. The conflict folder and the trash are not real notebooks, and `GET /folders` lists neither.
- **The lost-note rule, per notebook.** A note that leaves a notebook — moved out, trashed or deleted — after its page was read shifts that notebook's later pages left by one. So the build is untrusted when a read note has left the notebook it was read in, and was read on a page before that notebook's last. A note moved between notebooks mid-walk is otherwise kept once, where it ended up. Cockpit's own moves count as such a change, as its own trash already did.

**The completeness rule.** A note whose notebook does not exist is in no notebook's list. So after the replay the build counts the bare listing with one page — two at an exact multiple of 100 — against the mirror's count. A non-empty last page means every page before it is full, which pins the count. When the two differ, the same build walks the whole collection and replays it from the same cursor. It stays with the whole-collection walk for the session only if the mirror then really holds a note in no notebook; a count that differed because a note changed in that moment costs one whole walk and nothing more. Every per-notebook page and the count's page are counted as `listing`, so the perf spec's numbers compare. One false pass is known, like the lost-note rule's: a note in no notebook, and a trash landing in the window from the replay's last events page to the count, cancel out. The mirror lacks the one and still holds the other, so the build ends ready without the note in no notebook until the next rebuild, the next launch at the latest.

**When the walk goes per notebook.** It costs at least one call for every notebook, an empty one included, where the bare walk costs one for every 100 notes. So a collection of many small notebooks would pay more for it: 500 notebooks holding 5,000 notes are 500 calls and more, against 50 (`perNotebookPays`). The build walks per notebook only while the notebooks number at most the notes over 100. It weighs them against the mirror's size once a build has run this session. Before the first build, one page of the bare listing answers instead: page n, for n notebooks, is full exactly when the notes reach 100 for each. With one notebook, or none, both walks cost the same calls, and nothing is read.

**Run B and C with the budget in time and the per-notebook walk (B4, C4):**
- **B4,** 20,000 notes and 1,000 to-dos: first paint 2.55 s, against about 8.5 s. Lag 1.27 s over 150 s, the longest gap 0.47 s, no stall. Eleven search calls and no walk before the store's build: the to-do search ran to its end. 263 listing pages in all. The store's memory read 14.3 MB for 21,000 records.
- **C4,** 20,000 notes and 10,000 to-dos: 2,712 rows, first paint 6.70 s against C3's 16.8 s, meeting the target. Lag 2.26 s over 150 s, the longest gap 0.67 s, no stall. One search call, and 322 listing pages.

The lag that remains at 30,000 items sits on the data side, not in drawing: each tick's ring fill of 600 bodies, two renders of 300, against a bigger notes table.

**The store's memory figure moved.** The instrument reads the heap just before the store's first build and just after its replay. On a large collection that build now runs inside the first paint, so the "before" reading is taken mid-render, and the difference is no longer comparable with 2.7.0's 10.5 MB for 21,000 records: B3 read 4 MB, C3 9.1 MB. The instrument is unchanged; read the figure as a bound, not a measurement.

**What it does not do.** It caps drawing only. The fetch still returns every to-do, and a filtered to-do search still pages to its end. The overview notes are not capped, because a note is not drawn. Typed and filtered views are capped exactly like the others, because drawing is drawing whichever route read the rows.

**The current profile id, cached.** The actions' gate (`storeServesAction`) is asked two to four times per action, and every ask began with a host read of `currentProfileID`. The setting is private, so its only writer is `setCurrentProfileID`, which the settings-note sync reaches through `getCurrentProfileID`'s fallback. `settings.ts` now keeps the id in memory, write-through. A write updates it; the settings change handler hearing of the key and a wholesale replace of the profiles (`onProfilesReplaced`) forget it, and a host read that was out while either happened is not kept. With the id known the gate reads nothing from the host. In the app the change handler for Cockpit's own switch fires after the write and forgets the id, so the first ask after a switch costs one read. That read can never return a stale value.

**The native move's version gate.** 2.7 kept the reconcile ladder for Joplin's own `moveToFolder` because 2.9.17 and 3.0.15 ran the moves from the prompt's `onClose`, after the command had returned. Read on GitHub: Joplin's commit d94d057f1d (2025-11-29) moved the prompt into `showFolderPicker`, which awaits the window's `showPrompt` (resolved when the prompt closes), and the command then awaits every `Note.moveToFolder`. 3.5.9 is the first release with it, and 3.5.7 the last without (there is no 3.5.8 tag). From 3.5.9 the move arms no ladder on the store path: the drain after the command already has it. The version is read once per session (`appVersionAtLeast` in `platform.ts`), and a version that cannot be read keeps the ladder.

**The perf seed.** `PERF_TODOS=<n>` seeds n to-dos instead of 5% of the notes, into a template of its own, `perf-template-<N>-t<n>`. The default template name, and so the seeded 20k template, is unchanged. The mix is unchanged too. The report now carries the drawn rows per heading, whether a heading's group drew its own cap footer, and the trailing footer's text when the budget left whole groups out.

**Dead code, with proof.** Four webview functions had no caller: `onSortFieldClicked`, which posted `sortFieldClicked`, a message the host has no handler for, and `onCreateProfileClicked`, `onEditProfileClicked` and `onDeleteProfileClicked`. The profile menu posts those three messages through `onDropdownItemClicked` and `onDropdownActionClicked`. A repo-wide search found each name only at its own definition, in every tracked and untracked file outside `node_modules`: the harness, the e2e, the CSS, the HTML strings in `src/`, case-insensitive, and inside the build output only as its copy of the same file. No harness pin read any of the four; `handlerBody` slices one function at a time, so neighbouring pins were unaffected. All four were removed, and a pin now says so.

**The note store persists, on desktop.** 2.7.0 rebuilt the mirror at every launch on purpose: the change feed never refuses a stale or foreign cursor, it only answers nothing after it, so a saved cursor cannot tell on itself, and the 2.7 brief left persistence as its first open question. With the walk now the whole of a warm start's cost on a large collection, Slava asked for it, desktop only, behind the guards that make a saved cursor safe to use. `src/core/noteStoreFile.ts` knows where the file is and how it is read and written; `noteStore.ts` decides when it is written and whether it is trusted.
- **The file.** `<dataDir>/noteStore.v1.json`, dataDir being `joplin.plugins.dataDir()`, which Joplin keeps per profile: `<profile>/plugin-data/io.github.pmslava.cockpit/` in 3.6.14. It holds `{ format: 1, pluginVersion, appVersion, clientId, savedAt, head, cursor, notes }`, the notes being the mirror's records with their eight fields: 4.1 MB for 21,000 of them in the harness, 4,767,490 bytes for the 20,000 notes and 1,000 to-dos of the perf collection, 6,923,890 bytes with 10,000 to-dos. `head` is diagnostic only: the restore compares the LIVE head with the saved cursor. It is written to `noteStore.v1.json.tmp` and renamed over the file, so a crash or a full disk in the middle of a write leaves the previous file whole.
- **When it is written.** At once after a build or a rebuild that ends ready, and after a restore. After a drain or an own write that moved the revision, through a 5 s debounce that the first of a burst arms and the rest find armed, so a burst is one write, at most 5 s after it began. Never while a build is in flight: a save that comes due then is not made, and the build's own end saves. Never while a fetch that one of Cockpit's own writes crossed is owed (2.7's refetch list): the cursor is already past that note's row, so a file written then would never see the note again; the drain that fetches it arms the save again. The copy of the records and the JSON are synchronous, the write asynchronous and awaited by no run and no render. A failed save is logged once a session; the store goes on, and the last good file stands.
- **What a restore costs.** At startup, before the first paint, the file is read, and when it has the shape the store restores it as one run on the single-flight pump: the guard's no-cursor call, which also answers the head; the two guards on the head and the age; the records through the build's staging, so its dedupe and its trashed and conflict drops apply; the feed drained from the saved cursor by the ordinary replay; and the completeness count. Then the store is ready, saves, and the first paint is drawn from it - no search, no walk. On a large collection that is one file read and parse, one events call, a replay of what changed while Cockpit was closed, and one page of the bare listing (two at an exact multiple of 100), against a walk of hundreds of pages. The startup's build timeout then finds the store ready, and `ensureBuilt` would join the restore as it joins a build. With no file to read - every launch on mobile, the first on desktop, the first after an update of Cockpit or of Joplin, a file another client wrote - the startup is exactly what it was, with no store call before the first paint.
- **The guards, and the feed facts they rest on.**
  - *The shape:* format 1, this plugin version, a cursor of digits, an array of notes. Otherwise the file is not read, and an unparsable one is removed. The version check makes the first launch after every update a cold one: the record's normalisation is the code's, and a file from other code is a doubt.
  - *The client:* Joplin's `clientId`, read through `joplin.settings.globalValue` (in 3.6.14 a bare `Setting.value` with no allow-list). It is a private setting kept in the profile's database.sqlite and generated only when that database has none, so a database copied in from another machine or profile brings its own. A file another client wrote is not read: its cursor belongs to another feed.
  - *The app version:* `versionInfo().version`, from the read the startup already makes for the platform (`appVersionText` in `platform.ts`, no call of its own). A file written under another Joplin version is not read: one rebuild per Joplin update is cheap insurance against a migration that rewrites note fields without writing feed rows.
  - *The head below the saved cursor:* `item_changes.id` is AUTOINCREMENT, so in one database a new row always lands above every cursor taken before it, and the head (the largest id left) falls back below a saved cursor only when pruning has taken every row from the cursor up - a collection with no change for 90 days, which then rebuilds once (below). Otherwise a head below the cursor is another database, or this one restored from a backup, where the saved cursor would be silently empty for ever (phase 0: a stale or foreign cursor is never refused).
  - *A cursor confirmed more than 60 days ago:* Joplin prunes a row once it is older than 90 days AND the resource, search and revision services have processed it, so the rows after an old cursor can be gone without a trace. savedAt is the moment the feed last confirmed the cursor (when the drain that set it asked for its last page), so every row after the cursor is younger than savedAt, and 60 days leaves a month of margin. A savedAt in the future, a clock that moved, is discarded too.
  - *The replay is the ordinary drain:* past 200 fetches the file is discarded and the collection walked, which is what a long absence with many changes should cost - the one discard that is not exotic. A drain that fails discards the file too.
  - *The count:* one page of the bare listing against the mirror's size, after the replay. A count that differs means the file and Joplin disagree.

  Each discard falls through to the ordinary build in the same run: from the head the guard took when nothing has been read since it, so a file refused on its head or its age costs no call over a cold start, and from a fresh head after a replay. The file's records are emptied out first, so a walk that then fails leaves none of them behind. The lost-note rule does not apply, since nothing is walked; Cockpit's own writes during the replay are handled as during a build's replay.
- **Mobile.** The phone gives plugins no file system, so nothing is read, written or armed there. The store asks once per session: `isMobile` first (answered at startup, so it costs no call), then fs-extra, then the data directory. The harness's mobile run never asks for the data directory, asks for no module it did not ask for before, leaves a file a desktop launch left in its directory untouched, and makes every store call the desktop makes without a file.
- **What is not a gap: "Delete local data and re-download".** That is `clearLocalDataForRedownload` (read in the 3.6.14 bundle), which deletes `item_changes` with the other tables in one transaction. `item_changes.id` is AUTOINCREMENT, so `sqlite_sequence` survives it, and every re-created note's row lands above the old maximum. At the next launch either the head is 0 and the file is refused ("feed behind the cursor"), or, if the sync ran first, every live note has a row above the cursor and is fetched, or the replay passes the threshold and the collection is walked; anything not re-downloaded the count catches.
- **The gap that remains.** This profile's own older backup of database.sqlite put back on its own, then used by Joplin without Cockpit until its feed has passed the saved cursor by at most 200 distinct notes: the notes edited in that window whose rows sit below the cursor keep the file's records until a rebuild or a count that differs. The clientId guard closes the foreign-database version of it; a backup of the same database carries the same clientId.
- **A collection with no change for 90 days** has every row pruned once processed, so its head is 0 and the file is refused - once: the rebuild saves cursor "0", and the next launch restores it.
- **A note a build missed.** 2.7.0's two known misses - a note trashed and restored inside one walk, and listingHolds' cancelling pair - ended at "the next launch rebuilds anyway". The next launch now restores instead, and it is the restore's completeness count that finds the mirror one note short of the listing and walks.
- **The instrument.** `CockpitInstrument.snapshot()` keeps its keys and gains `storeRestore: { attempted, restored, reason, notes, replayRows, ms }` and `storeSave: { count, lastMs, lastBytes }`. The store's heap figure (`storeHeap`) stays null on a restored launch, which builds nothing.
- **Measured in the harness,** 21,000 records: a 4.1 MB file; the restore took 34 to 67 ms over the runs (the read, the JSON, the staging, the head, an empty replay, the count); the save held the plugin's thread 8 to 9 ms, and the copy and the JSON alone took 8 to 15 ms over five runs. Far under 100 ms, so the save is not chunked.
- **Measured on a warm start in the app** (`COCKPIT_PERF=1 PERF_WARM=1 PERF_NOTES=20000`, with `PERF_TODOS=10000` for run C's collection; the same profile copy launched cold, then warm):
  - 20,000 notes and 1,000 to-dos: first paint 2.335 s warm against 2.50 s cold; lag 1.31 s over the window; the restore 101 ms; the file 4,767,490 bytes; each save 10 to 13 ms.
  - 20,000 notes and 10,000 to-dos: first paint 2.54 s warm against 6.52 s cold; lag 3.04 s against 2.33 s cold; the restore 155 ms; the file 6,923,890 bytes; each save 20 to 24 ms. The release gate measured it again on main: cold 6.72 s and 2.20 s, warm 2.94 s and 3.32 s with the restore at 175 ms, so the warm start's lag over the 150 s window sits about a second above the cold one on both runs. The work is the same, it only starts earlier: with the panel drawn at three seconds instead of seven, more of the window holds the ring fill of 2,712 rows and the ticks' 600 bodies on a 30,000-item table, and that is where a later pass should look (a smaller fill per render on large collections). Neither run had a stall over 1 s.
  - The gate's 20,000-note run: cold 2.58 s and 1.79 s, warm 2.53 s and 1.37 s, restore 106 ms; the full suite 122 passed in 23.6 min, three launches retried by the launcher.
  - The warm window made no search, two listing pages (the count, at an exact multiple of 100) and no read by id.
  - The e2e gate's run A passed 21 of 21; `store-persist` restored with 2 replayed rows and 1 listing page.
- **The e2e side.** `e2e/store-persist.spec.ts` launches one profile three times: the first builds and saves the store, a note made over REST reaches the file through the drain a GUI-made note triggers, and with the file on disk that note is renamed and a to-do created over REST, and Joplin killed; the second must restore (`storeRestore.restored`), show both changes, and read no listing page beyond the count; the third finds the file corrupted, does not restore it ("unparsable file") and builds as before. `PERF_WARM=1` in the perf spec measures a warm launch after the cold one, on the same profile copy, once the cold launch's first save is on disk.

**Pins.** 24 new harness checks (607 to 631) in a new section, "to-do cap", beside the large-collection checks, and in "note store walk". They cover:
- the cap and its footer, 999 and 1,000 uncapped, two groups keeping their own limits, and the cap in each of the six places;
- the markdown uncapped, `data-todo-ids`, the ring fill, a typed search, one grouping pass per render, and the inert gap on both drags;
- the budget's equal share: ten groups at 200 each, 1,200 after a "show more", the Notes cap apart; three groups of 600 untouched and of 700 held to 666; a click on the first of 1,000 / 1,000 / 1,000, 1,000 / 900 / 400 and 1,000 / 667 / 667 drawing it whole and changing no other group;
- the budget's order shape: 180 days of 44 drawn as 45 whole days and a trailing footer for the other 135, 90 days after its "show more", 25 groups of 101 drawn as 19, and eight interval horizons still sharing;
- a slow filtered search never cut short; the render that builds the store waiting for that one run while a queued poll goes on behind it;
- the per-notebook walk: one page sequence per notebook after a fresh read of the map, one count page and no other bare listing page, everything counted as listing; a move between notebooks kept once, and the lost-note rule firing for a moved note and for a deleted conflict copy; a note in no notebook making the build, and the session, walk the whole collection; a count that differed for a moment costing one whole walk; the choice of walk on both sides - 40 notebooks over 20,000 notes per notebook, 500 over 5,000 the bare listing - and a rebuild weighing against the mirror;
- the id cache (two checks); the version gate on both sides; the seed option; the dead code.

Eighteen existing checks were retargeted, each because of this release and nothing else, and each keeps every other observation:
- Two had held or failed the gate's host read; they now have the change handler forget the id first.
- Two used the native move only to arm the reconcile lane; they now run as a 3.5.7 app.
- One pinned the ladder for the move at 3.7.0; it now pins the ladder's absence, with the older side in the version gate's check.
- Two read the Notes footer's "1000", now "1,000".
- The to-do search's page-budget check now covers both triggers of time (pages of 150 ms past 2 s in all, and a slow first page), each with the store available (it builds once, and no fallback walk runs) and with the store off (the fallback walk, for good), and a fast search and a slow last page running to their end; fifty fast pages now run to their end, and the 200-page ceiling is pinned.
- Seven note store checks pinned the build's call sequence, and now pin the per-notebook walk and its count page in it. They cover the build, the large drain and the drain past the threshold on page 3, the failed events call and the failed fetch, single flight, and the whole store-served session. The chain audit now counts six `joplin.data.get` sites, not four. The store section's call classifiers name the notebook pages and the count page for all of them. The harness serves `GET /folders/:id/notes` from the listing's own fixtures and paging, and its listing follows the route's rule on trashed notes and conflict copies by default in the store's fixture mode.
- Two note store checks whose precondition was "the drain rebuilt" now accept either walk, since their small collections over four notebooks walk the bare listing.

Forty-two mutations of the new code, each run as its part landed, fail at least one check. They cover:
- the drawing: the ring skip, the cap, the heading ids, the markdown exemption, the per-key limits;
- the id cache and both of its forgets;
- the version gate, its boundary, its cache and its unreadable fallback;
- the budget: its sum, both of its shapes, the widening base, the widened group's count under all three rules it went through, the trailing "show more";
- the shared grouping pass, the time switch, its last-page and filtered-search rules, the early build, the one run it waits for, and the startup build standing down;
- the inert gap, and its limit to a group's own footer;
- the per-notebook walk, the fresh map, the lost-note rule per notebook (missing, and too eager on a last page), deletions of copies the mirror never held, the count, its stickiness, the budget's total time, and its ceiling;
- the choice of walk: always per notebook, never, a rebuild reading the deciding page, and one notebook reading it.

**Pins for persistence.** 17 harness checks (632 to 648) in a new section, "note store persistence", after the walk's:
- the first save after a build: the file's shape and counts, its app version and clientId, the write through a temporary name renamed over the file (the file operations logged), one save in the instrument, no debounce armed after it;
- the debounce: a drain that moves the revision saves once 5 s on, with savedAt the moment the drain asked for its last page, even when the plugin's clock jumps ten minutes before the write; a burst of three drains is one save, armed by the first and never moved; an own write arms it too; an idle drain arms nothing; a save that comes due during a rebuild is not made, and the rebuild's own save is the one;
- no save while a crossed fetch is owed, and the drain that fetches it saving it;
- the relaunch: the head, one replay page, a fetch per changed note and one count page, all before the first paint and nothing else; the first paint drawn from the store with no search and no listing beyond the count; the store render the restore's news armed taken back; the startup timeout calling nothing; the restore's own save;
- one check per guard, each with its exact call sequence: the head below the cursor (the ordinary build from that head); 61 days, and a savedAt in the future, discarded the same way, and 59 days restored; another format and another plugin version not read, and the build after the first paint as before; another client (a copied database) and another Joplin version not read the same way, and the next launch on that client or version restoring the file the build saved, the version costing no read of its own; an unparsable file removed; a failed replay and a count that differs (the ordinary build from a fresh head, and a walk that then fails leaving the mirror empty); a replay past the threshold discarding the file and walking, and a walk that then fails leaving the mirror empty;
- mobile: no data directory, no clientId read, no module beyond those asked before 2.7.1, a file a desktop launch left untouched, no save ever armed, and every store call the desktop's without a file;
- a failed save logged once, the last good file standing, the store going on;
- the measurement at 21,000 records.

One existing check was retargeted, for this change alone: the instrument snapshot's keys, the counters and `storeHeap`, are now the counters, `storeHeap`, `storeRestore` and `storeSave`; its other observations stand. The harness gained `lastChangeId`, so a relaunch's feed goes on from the last run's; `dataDirCalls`; a `settings.globalValue` that answers `clientId` (the run's `clientId`, or one fixed id) and records every key asked; and `onListingPage` and `onNoteGet` as options, in place from the start for what a run does before its first paint.

Thirty-two mutations of the persistence code each fail at least one check: each guard (the head, the 60 days, the future, the format, the plugin version, the client, the app version, the count); the clientId never read; the app version read again rather than taken from the startup's read; the threshold's walk run without emptying the file's records first; the unparsable file kept; the fall-through dropped; its head, reused when nothing was read since and fresh after a replay, each the other way round; the discarded records kept; a failed replay trusted; a threshold rebuild counted as a restore; the restore's, the build's and the pump's saves and the own write's arm, each removed; a save made while building, or while a crossed fetch is owed; a debounce that moves with the burst; a write without the temporary name; every failure warned; savedAt taken at the write, at the drain's end, or a second ahead; the mobile gate; and the store render left armed beside the first paint.

## 2026-10-14 — v2.8.0: calling Jot from the panel

**Why.** xiaofeng asked in the Cockpit forum thread (post 19) for "an option not to open the task note after creation": New note and New to-do create an empty note and open it, so the note being read is gone, and Back lands at its top. Slava works the same way: capture, then carry on. On 2026-10-11 he decided that quick capture is a plugin of its own, Jot (`joplin-plugin-jot`; the reasoning is in that repo's `docs/BRIEF-1.0-jot.md`). The need has nothing to do with a panel; the shortcut and the typed `++` trigger live in the editor, where Cockpit has no business; and on Android a plugin dialog draws behind a plugin panel, so a form inside Cockpit would have had to be one more in-panel overlay. So Cockpit only calls Jot, through its `jot.open` command, and only on desktop (`docs/BRIEF-2.8-jot-integration.md`).

**What shipped.** Two per-device settings, "New note and New to-do: click" (default "Create and open in the editor", the behaviour so far) and "New note and New to-do: right-click" (default "Jot"), each offering the editor, "Create and open in a new window" and Jot. Neither travels in the settings note, and the Settings note field's description now names them among what stays per device. The desktop buttons take a right-click (`oncontextmenu`, the native menu cancelled) that posts `newNoteRightClicked` / `newTodoRightClicked`, and the host's `runCreateButton` routes either trigger by its setting. Each desktop button's tooltip has the rows' own three-line shape (formats.ts: "Left click to show / Right click to options / Double click to new window"): the name, then one line per gesture in the settings' words ("New note / Left click to create and open in the editor / Right click to open Jot's form"; one line when both agree), redrawn when either setting changes, since a button that does two things cannot be explained by its name; the accessible name stays "New note" / "New to-do", which is what the specs locate. Slava asked for the tooltip at his first look at the build, and for the rows' shape at his second: the first cut had put it all on one line. The new-window route is the ordinary create followed by Joplin's `openNoteInNewWindow`, called directly rather than through `runAppCommand`, so an app without the command gets the editor in silence instead of an "is not available here" box about a note that already exists; the title-or-body focus step is skipped there, since the editor did not move. The Jot route calls `jot.open` with `mode: 'new'`, the button's type and the filtered notebook, re-checked as the ordinary create checks it. Under "All notebooks" there is no `notebookId` key at all, so Jot's own default applies, and the picker is never asked. Quick edit… is second in the row menu (`noteMenu.js`), single-only, so a multi-selection greys it as it greys Open, and calls `jot.open` with `mode: 'edit'` and the row's id. Jot writes the note, so no Jot call is an own write: no `startOwnWrite` bracket, no `applyLocalCreate`. An answer with an id drains the change feed at once and arms its follow-up half a second on (`pollStoreAfterAppWrite`), and the row comes in through the feed like any outside edit; Cancel does nothing. Without Jot, one message box per session says so ("Cockpit: this needs the Jot plugin, which is not installed. Install "Jot" from Settings › Plugins, or change the "New note and New to-do" settings."), a create falls back to the ordinary create on every press, and Quick edit… does nothing more; any other error is only logged. Mobile is untouched, and pinned so: the create buttons' markup and the mobile row menu, with and without its "Move to date…", are byte-identical to 2.7.1, a tap never reads the click setting, and the right-click messages and `quickEdit` do nothing there.

**Absence, read narrowly.** `callJot` takes an error for Jot's absence only when it carries Joplin's own wording for a command nobody registered, "Command not found" or "No such command". A data-API "Not Found" thrown out of Jot's own save (a note deleted while its edit form was open) is Jot's failure, not Jot's absence: it is logged, with no box, no fallback create and no drain.

**Pins.** The harness stub gained `appCommands` (the app's and other plugins' commands, consulted before the plugin's own), `absentCommands` (names whose execute throws as Joplin's CommandService does for an unregistered command), `globalValues` (Joplin's own settings, such as the `newTodoFocus` / `newNoteFocus` the focus step reads), `commandCalls` (every `commands.execute`, in order) and `dialogOpens` (every dialog opened, so "never asks with the picker" is counted rather than inferred from markup). 25 new checks (649 to 673), in a section of their own after the persistence checks:
- settings: two public per-device enums offering the editor, a new window and Jot in that order, defaulting to the editor and to Jot; neither travels (not in the synced list, a payload or the note a device writes, and a change arms no write); a stored value outside the three falls back to the setting's own default;
- markup and webview: the right-click on each desktop button beside its unchanged click; the mobile buttons byte-identical to 2.7.1; the handlers cancelling the native menu and posting the two messages;
- row menu: Quick edit… second, right after Open, with `data-action="quickEdit"`; greyed like Open with three rows selected;
- the click by default: today's create (one POST into the filtered notebook, `openNote` with its id, the focus command Joplin's setting asks for, no `jot.open`); the picker under All notebooks, and a cancelled picker creating nothing;
- the right-click by default: `jot.open` with the type and the filtered notebook and nothing else (no picker, no POST, no write, nothing opened); `notebookId` absent under All notebooks, not null and not ""; after `{ id, opened }` the drain and its follow-up with Jot's row arriving through the feed, and after null nothing beyond the one execute;
- the routes: the click on Jot and the right-click on the editor; the new window from either trigger (a POST, then `openNoteInNewWindow` with the new id, no `openNote`, no focus command, no box); the picker under All notebooks on that route; an app without the command getting the editor in silence, with one console warning and no box;
- absence: one box per session across two create right-clicks and a Quick edit…, each create falling back; Quick edit… finding it first, telling and doing nothing more, and a create after it falling back without a second box, picker and all under All notebooks; any other error, a data-API "Not Found" out of Jot's save included, logged and nothing else;
- Quick edit…: `mode: 'edit'` with the row's id, a saved edit drained and its changed row drawn, a cancel the one execute; a multi-selection never calling it;
- source: no own-write call and no data call in `callJot` or `createWithJot`, and the new-window open not going through `runAppCommand`;
- mobile: a tap is today's create with the click setting on Jot, the setting never read and `jot.open` never called; the right-click messages and Quick edit… doing nothing.

Three note-menu checks were retargeted, each for this change alone. The two single-note pins now build the mobile menu (`{ mobile: true }`), which is the menu still byte-identical to the one before 2.8: the desktop single-note menu gained Quick edit… and has its own pin. The "Move to date…" pin also compares the whole mobile menu byte for byte. The multi-select pin counts two greyed items, Open and Quick edit…, where it counted one. Eight mutations of the new rules each fail at least one check: a drain after a cancel; `notebookId: ''` under All notebooks; the box on every press; the focus step on the new-window route; the setting read before the mobile check; Quick edit… not gated on mobile; other errors falling back; absence not falling back.

**The e2e side.** `e2e/jot-integration.spec.ts` installs Jot's released .jpl into the throwaway profile beside Cockpit (`launchJoplin({ extraPlugins })` copies it into the profile's `plugins` folder, and `scripts/setup-e2e.sh` fetches it from Jot's GitHub release, `JOT_E2E_VERSION`, default 0.2.2, as it fetches the Joplin AppImage), so the two plugins meet as they do in a user's Joplin. Four cases, one launch: under "All notebooks" a right-click on New to-do opens Jot's form on Joplin's own notebook, with no picker open beside it, and a title and Enter create the to-do without changing the note open in the editor; filtered to another notebook, a right-click on New note opens the form on that notebook, which only Cockpit's `notebookId` can explain, and the note is listed; Quick edit… is second in the row menu and renames a row without opening the note; and a click with the click setting on "Create and open in a new window" opens the new, untitled note in a second Joplin window while the main window keeps its note. The rows came in under a second after the form closed in every case (the new to-do and the renamed row within about 950 ms, the note row within 60 ms), well inside the idle poll. The spec waits for Jot's "Jot…" menu item before its first right-click: a press that beat Jot's startup would hit the "not installed" box, a native modal that hangs a run rather than failing it.

**The gate, on d8c2bdc.** Harness 673, all passing. The full suite: 125 passed, 1 failed, 15 opt-in skipped, in 25.8 minutes, run while the review's mutation runs of the harness were loading the same machine. The failure was `search-commit` › "Ctrl+click marks several suggestions and Enter inserts them all" on both attempts: the second notebook the spec creates had not reached the suggestion list, which the folder poll feeds, inside the 20 s expect. The spec touches nothing this release changed, and it has stalled under load once before (the 2.6.1 gate). Re-run alone with the Jot spec on an idle machine: 14 passed in 1.7 minutes. The review found no must-fix item; its two should-fix items (a README sentence, and the version in the cached Jot archive's file name, so a bumped `JOT_E2E_VERSION` fetches its own) are in the commit after the gate. The tooltips came after that: harness 674 with one new check (the tooltip for each value, one phrase when both agree, the redraw on a change) and the existing stage pin and markup pin retargeted to the aria-label and the default tooltip; the four specs that locate the buttons, re-pointed at the aria-label, 19 passed in 2.7 minutes.

**Release.** Slava's go on 2026-10-14 after his two looks at the installed build. main pushed at fe2be9d; the Tests workflow green on that SHA (harness and the real-app suite, the Jot spec included, with Jot's .jpl fetched by setup-e2e.sh on the runner); `gh release create v2.8.0` with the .jpl built from fe2be9d; the Publish to npm run green, `+ joplin-plugin-cockpit@2.8.0` at 09:55 UTC, visible on the registry's read side four minutes later (`npm view` answered 2.7.1 until then). The main Joplin note carries the Jot contract, the absence rule, the e2e plugin install route and the load gotcha. The thread post with Jot's is Slava's.

## 2026-10-19 — v2.9.0: a new profile opens on the current view, and the picker marks a view that has left its profile

**Why.** Slava: "I am constantly switching projects, but do not create new profiles, because I can set up the current view (notebook, tags in search, etc.) but when I press New profile the window has everything set to default and I must find and remember it." He asked that the create form take the current view, so a view is saved by giving it a name. Once that was in, the second half followed: the picker kept naming a profile whose view was no longer the one on screen. He chose an asterisk after the name over a "Custom" label, because the profile still governs everything the header does not (format, completed switches, notes), its edit and delete buttons act on it, and picking its row again is the way back.

**What shipped, the create form.** One seed builder in panel.ts, `profileSeedFromCurrentView`: the current profile copied, with the header's live state on top (the notebook filter, the committed search, the sort field and direction, which the header controls override for the session without writing back), the id dropped, the name "New Profile", the overview-note id cleared (markdown.ts rewrites each profile's note, so two profiles naming one note would fight over it), the sort order kept so the copy lands beside its source. Both platforms open on it: the desktop dialog through the same base64 `<<PROFILE_DATA>>` route an edit uses, under the Create/Cancel buttons, with the name field focused and its text selected (`<<EDITOR_MODE>>` in the markup tells editorWebview.js which mode it is; an edit focuses nothing); the mobile overlay through the `getEditorInitial` round-trip, which create mode now makes too, posting its reload descriptor only after the prefill (the old create path posted the template defaults at once, because those were the intended values; they no longer are). On mobile nothing is focused on open, by the keyboard rule every overlay follows; the untouched default name is selected on its first tap, and a form rebuilt after a reload never selects a half-typed name. A late reply fills only the form that asked: `overlayContext` identity is captured before the round-trip, since `overlayOpen` alone says that some overlay is open. Create selects the new profile, through the dropdown's own steps extracted into `switchToProfile` (scroll reset, `setCurrentProfileID`, calendar reset, reveal cleared, header applied, optimistic fast paint and fill, store drain, one truth refresh), and schedules the overview pass for the new profile alone; Cancel creates nothing and repaints nothing. `openEditor` returns the id the dialog saved (Create's new one, or Save's edited one) and null for Cancel and Delete.

Two Joplin facts the review read in the 3.6.x dialog sources (`UserWebview.tsx`, `UserWebviewIndex.js`): the `onReady` effect focuses the frame before the HTML and script effects run, and `addScript` scripts load after the HTML, so a dialog script's `focus()` and `select()` are the focus that stays; and Enter in a text input submits through the host's own keydown listener, with Chromium firing `change` before the form-data round-trip, so the hidden field was already current and the new `input` listener on the name is a safety net. Proven on 3.6.14 by the spec: typed text lands in the pre-selected name field.

**What shipped, the asterisk.** `applyProfileHeaderState` records what it just applied as `headerBaseline` (the RESOLVED notebook, the trimmed search, the sort field and direction), and `headerDiffersFromProfile` compares the four live values against it, never against the stored profile: a saved notebook since deleted or excluded resolves to "All notebooks" on switch and must not mark the profile the moment it is picked. It is a comparison, not a flag: putting a field back by hand clears it, calendar navigation never sets it, and `cockpit.filterByNotebook`, `cockpit.revealNote` and the automatic return to "All notebooks" do, because the view did change. The mark is a `.dropdown-toggle-mark` span beside the label, so a name cut off with an ellipsis keeps it (`dropdownHTML` took optional mark and title parameters; every other dropdown renders byte-identically), with a tooltip in the rows' `&#10;` shape whose last line is "Pick it again to drop the changes", not "return to its saved view", since after an exclusion the saved notebook cannot come back. The list rows keep the plain names. Two snap-backs the mark would have exposed went with it: deleting a profile that is not current, and cancelling a desktop edit of the current one, re-applied the current profile's header over the live view (`applyHeaderIfCurrentProfileChanged` re-applies only when the current id changed; `editProfileClicked` re-applies only on a returned id that is current). The edit dialog's Delete of the current profile now applies the next profile's header, which it never had.

**Pins.** Harness 674 → 701 PASS lines (659 → 686 `await test(` sites). The create form: the seed's contents against a stored profile and a live header deliberately set to differ, so a field read from the wrong source shows; Cancel writing nothing; Create storing the form, selecting the copy, keeping the header, resetting the calendar; an edit unchanged; both mobile round-trips; each create path scheduling the overview for the created id alone (one 10 s timer, the copy's note read and written, the source's never read); source pins on both webviews (descriptor after prefill, the asking-context guard, select without focus; the desktop focus in create mode only). The asterisk: each of the four header changes marks and a re-pick clears; a field put back clears; "  milk  " stored and "milk" committed stays plain; a switch clears and a switch back finds the saved view; a vanished stored notebook does not mark at switch or at startup; Save of the current profile clears and Save of another keeps, on both platforms; Cancel keeps; delete of another keeps and delete of the current one switches and clears, on both platforms and from the edit dialog; Create from a marked view selects the copy unmarked; `filterByNotebook` and `revealNote` mark; the exclusion, the folder poll losing the notebook and the panel's own notebook delete mark; calendar navigation never; the settings-note replace clears; the harness `setButtons` stub records the buttons. Mutations tried against the built bundle and caught: the seed keeping the overview id or the stored search; a plain repaint instead of the switch; the baseline from the stored notebook; no trim; any Save re-applying the current profile; the baseline refreshed inside `dropUnshowableNotebookFilter` or the reveal; `scheduleOverview()` unscoped; the unconditional re-apply on delete and Cancel.

**The e2e side.** Two new tests in `e2e/profiles.spec.ts`: filtered to a notebook with a committed search and a changed sort, "+ New profile…" opens with those four fields set, `#nameInput` focused with selection 0..11, typing replaces the name, and after Create the new name is listed and selected with the list still filtered; then a filter marks the toggle "All todo and notes*" with no row ending in "*", and picking the profile again brings the plain name, "All notebooks" and both to-dos back. `createProfile` in helpers.ts polls `selectedProfileName` for the new name, since Create now runs a full switch; `selectedProfileName` returns the label as shown, mark included, and `selectedProfileIsModified` reads the mark alone. The implementer's full run of the other specs on the first commit: 46 passed, 1 flaky (whereabouts › the excluded-notebook toast, 20 s poll, under another suite's load; 4/4 alone), 7 showcase skipped without `SHOWCASE=1`.

**Review.** Two Opus reviews, no must-fix. The first's should-fixes: the restore path arming select-on-focus (a reload mid-typing, then a tap, would wipe the name) and the stale-reply guard; the second's: the untested Save-of-another branch and the two "do mark" paths outside the panel, both closed, and the tooltip's last line.

**The gate, on aa64549.** Harness 701, all passing, the version pin included. The full suite: 127 passed, 1 flaky, 15 opt-in skipped, in 24.8 minutes, run while the tutee-page Playwright suite loaded the machine with two workers. The flake was `notebook-picker` › "notebook picked in the dialog", failed on its first attempt and passed on the retry; the spec touches nothing this release changed. Three launches logged "Joplin failed to start (attempt 1/3): connectOverCDP socket hang up" and succeeded on the retry, the launcher's known first-attempt failure. A re-run of the spec alone was refused by the auto-mode classifier, so CI's run was its second look: the Tests workflow on aa64549 (run 39330789194) passed both jobs, the harness and the real-app suite.

**Release.** Slava's "go ahead" on 2026-10-19 after his look at the installed build; the version bump to 2.9.0 in the four fields and the harness pin as aa64549. Two steps the auto-mode classifier refused, `git push` ("Production Deploy") and `gh release create` ("Create Public Surface"), went through only after Slava wrote "Push and commit yourself" and "Create release yourself"; the procedure memory now says to plan for that. main pushed at aa64549; `gh release create v2.9.0` with the .jpl built from aa64549 (455,680 bytes) at 22:39 UTC, the tag on aa64549. The Publish to npm run (39336491623) went green at 22:42 UTC, `+ joplin-plugin-cockpit@2.9.0`; `npm view` answered 2.8.0 for the first minute and 2.9.0 from 22:44. The DEVLOG record is the commit after. Still owed: a Pixel round for the mobile create overlay and the mark, and a "Save view into <profile>" entry, proposed and not asked for.

## 2026-10-20 — v2.9.1: "Save view into <name>"

**Why.** The third way out of a marked view, proposed with the asterisk and left out until Slava asked for it the next day: "Pick it again" drops the changes and "+ New profile…" keeps them as a profile of their own, but there was no one-press way to write the view into the profile it came from, since Edit profile opens the stored values.

**What shipped.** While `headerDiffersFromProfile()` holds, `getProfileDropdownHTML` adds a `data-save-view` row right above "+ New profile…", "Save view into <name>", posting `saveViewIntoProfileClicked` on both platforms (the webview needs no special-casing; only `createProfileClicked` is diverted to an overlay on mobile). The host's `saveViewIntoCurrentProfile` writes exactly the four header fields into the current profile through `updateProfile` - the notebook filter, the committed search trimmed as the comparison reads it, the sort field and direction - and leaves the name, the overview note, the search criteria, the sort order and every display setting as stored; then it applies the header again from what was saved, which resets `headerBaseline` and clears the asterisk, and repaints fast. No overview pass, because the overview note is drawn from the search criteria and the display settings; no reconcile, because no note changed; the settings note hears of the save through the profile store's listener. A notebook the automatic return to "All notebooks" took away is saved as "", the view the user chose to keep. A press from a stale menu, answered after the view stopped being marked, writes nothing. The toggle's tooltip ends "or save the view into it".

**Pins.** Harness 701 → 707: the entry offered only while marked, after the separator and right above "+ New profile…", the name escaped ("R&D <lab>"), on desktop and mobile; exactly the four fields written and the search trimmed, with name, noteID, searchCriteria, sortOrder and displayFormat pinned unchanged and the other profile untouched; the mark and the entry cleared with the header still showing the saved view; no reconcile or overview timer armed and no note written; the stale press leaving `profileData` unwritten; a switch away and back finding the saved view; the exclusion case storing `notebook: ""`; the settings note arming exactly one write whose payload carries the saved sorting. Mutations caught: copying the whole seed over the profile; dropping the re-apply after the save. E2E: one new `profiles.spec.ts` test (absent while unmarked; present after a filter; a click clears the name and keeps the notebook and the Alpha row; a switch to "Beta only" and back keeps the notebook) and two helpers, `saveViewEntryLabel` and `saveViewIntoCurrentProfile`. README: the asterisk bullet names the third way out. The host diff was reviewed by the manager alone, a 50-line change in one place with the four-field write pinned.

**The gate and the release, on 696f380.** Harness 707, all passing, the version pin included. The full suite: 129 passed, 0 flaky, 15 opt-in skipped, in 20.6 minutes, with the launcher's three known first-attempt retries ("connectOverCDP: socket hang up", each recovered on attempt 2). Slava's "Push and release 2.9.1" on 2026-10-20 after his look at the installed build; the bump as 696f380; main pushed; the Tests workflow on 696f380 (run 39341838555) green on both jobs; `gh release create v2.9.1` with the .jpl built from 696f380 (456,192 bytes) at 23:55 UTC on the 19th, the tag on 696f380; the Publish to npm run (39344486754) green at 23:57 UTC; `npm view` answered 2.9.0 for four minutes and 2.9.1 from 23:59. Both the push and the release went through as bare commands this time, with Slava's instruction standing from the 2.9.0 round. Still owed: the Pixel round for the three profile changes on mobile.

## 2026-10-28 — v2.10.0: quick filters in the header

**Why.** wkrass asked in [issue 6](https://github.com/pmslava/joplin-plugin-cockpit/issues/6) for a profile that shows only the notes with checkboxes inside, to work through them. Slava added that the header's sort block (the "Title" picker and the direction arrow) is never used from the header, and proposed giving its place to four one-press filters: completed to-dos, and items with open checkboxes, with all checkboxes done, and without checkboxes, each also a profile setting. The design is `docs/BRIEF-2.10-quick-filters.md`.

**What shipped.** The second header row is now the notebook picker, a segmented group of four square buttons (`#quickFilters`, `aria-pressed` carrying each state, a two-line tooltip in the rows' shape) and the sync button. The three checkbox buttons partition every item by the ring's own categories - open (at least one unticked), done (checkboxes, all ticked), none - so with all three pressed nothing is filtered and nothing is read; the completed button is derived from the profile's four period switches (pressed when any is on; released, all four are off for the view; pressed on a profile with none on, all four are on). Three new profile fields, `showOpenCheckboxes` / `showDoneCheckboxes` / `showNoCheckboxes`, default true, so every stored and synced profile behaves as it did; a "Checkboxes inside" fieldset in both editors; the header state applied from the profile like the notebook and the search, marked by the asterisk, written by "Save view into" (the three fields and the four effective completed switches) and seeded into "+ New profile…". Sorting is set in the profile editor alone; the host still answers `sortFieldSelected` / `sortDirectionClicked`, which the harness and two e2e specs post as a benign re-render, but no control posts them. The icons are four new glyphs in the panel's own language - a circle for the to-do (a filled disc with the tick knocked out), rounded squares for the checkboxes inside a note (empty, ticked, crossed) - and the released state is a dim glyph in an inset well, because in the Light preset and in Match Joplin on a light theme the row is dark and a faded colour would vanish, and in Solarized Dark the picker face equals the row; after the real-panel screenshots showed that in Match Joplin on Joplin's dark theme the picker face is within a few levels of the row, a pressed button also carries a 2px accent line along its bottom edge in the link colour, so all four pressed read as one marked group and a released one breaks the line and dims.

**Cost.** With the three checkbox buttons pressed the render path is byte-for-byte the one before: the same body reads for the rings of drawn rows, the same drawing-cap skip, the 300-per-refresh cap, nothing scheduled - pinned by exact body counts on a 1,000-row fixture (600, 300, 100, 0, 0 across startup and refreshes, 0 on a tick) and on 1,500 undated to-dos under the cap. With a checkbox filter released the counts of every candidate row are needed before the list can be drawn: a row counted before is judged by its counts (stale or not; a stale one is re-read in the same pass), a row never counted is left out and counted as unread, and the host reads the rest in passes it schedules itself on a zero timer, each a fill render over the list the last one fetched, with a status line above the list ("Reading the checkboxes inside 19,000 notes…"). The passes carry the render's generation and are dropped by any newer render, so the scan follows the view and never outlives it; bodies are read once per note version (the ring cache, id → stamp and two numbers; no body is retained), so a second toggle, a tick, a switch away and back read nothing. The overview notes are never checkbox-filtered (they read no bodies); the outside-filters peeks neither.

**Review.** Opus review of the first cut found one must-fix: the pass timer was armed before `await setHtml`, so in Joplin it fired during that IPC, before the follow-up render claimed its generation, and both read the same batch - measured at 5,940 body GETs for 3,100 unique on a switch to a filtered profile, and 1,140 bodies read after a switch issued mid-batch. Fixed with `asOneRender` (renders in flight counted from entry, a pass owed while any is in flight and re-armed by the last one out; the fast-then-fill, startup, store-change, own-write and profile-switch sequences each run as one) and a `scanIsCurrent` check between chunks under scan only; the probe then reads 3,100 for 3,100 and 0 after the switch. Should-fixes taken: all three checkbox buttons released drew nothing but still scanned everything (now reads nothing); a search cut by its bound with no passing note lost its "show more" (now a footer-only section, not counted empty for the peek); the toggle painted only after the first batch (now fast-then-fill, so the pressed state and the status line paint at once); an external change was judged on stale counts (a moved stamp now counts as unknown); the Notes cache key carries the filter bits; `revealNote` reads the one body first under a filter; the unused `sort` / `arrowUp` / `arrowDown` icons went. Left as before 2.10: a failed body GET is cached as 0/0 for the note's version (retrying every pass would loop).

**Pins.** Harness 707 → 743 (692 → 728 `await test(` sites). The 2.10 section pins the header markup and tooltips in both states, the three fields through `normalizeProfile`, both editors, the settings-note payload, each toggle hiding exactly its category, the completed toggle over every switch pattern, the three released together, the overview and the peek ignoring the filters, the asterisk / save / seed, the zero-cost numbers above, the scan (every candidate read once across the passes, the status line until the last, a second toggle and a tick reading zero, an edited note re-read once, the mobile fast paint reading none and its fill scanning), the race and the owed path (zero timers fired from inside `setHtml` and `panels.visible`, as a real clock would), the generation guard, a stale row never hidden, month and week calendars under a filter, the unknown-counts cases of the reconcile and the type flip, the filter before the Notes limit and the search bound. Mutations tried against the built bundle and caught: the generation guard dropped, stale rows hidden, the fast paint not scheduling, no in-flight check, no re-arm, no chunk stop, and each should-fix switched off.

**The e2e side.** `e2e/quick-filters.spec.ts` (new, seven cases on real notes: a note with an open checkbox, one with only ticked ones, a plain one, a completed to-do; each button hides exactly its category and brings it back, the status line never left standing; notes added or edited through the data API while a filter is released are read and judged by their bodies, an unticked box moving a note from done to open); `profiles.spec.ts` releases a filter where it set the sort; `perf-large-vault.spec.ts` gained `PERF_FILTER=1` (four presses timed, with bodies, renders, paints, status lines, rows, heap and tree RSS), `PERF_RERENDER=1` (a plain re-render as the yardstick) and `PERF_PLUGIN_DIST` (another build on the same template), and dismisses the template's Backup-plugin modal after the measured window, which had blocked every click. Runs on the fixed build: quick-filters 7/7, profiles 9/9, search-commit passing with its two known flakes (`Ctrl+click marks several suggestions` and the mid-selection re-render, both on record since the 2.6.1 and 2.8 gates, both passing on retry).

**Perf, 20k template (20,000 notes, 1,000 to-dos), on a heavily loaded machine (6.5 GB of swap in use, Slava's own Joplin and browsers running).** First paint with the filters pressed 8.3-11.2 s, against 11.7 s for a 2.9.1 build measured the same way the same hour (the 2.6 s record of 2.7.1 was taken on an idle machine); the same data calls as 2.9.1 (11 searches, 264 listing pages), so no first-paint regression. Releasing a checkbox filter on the cold vault, first cut: 19,000 bodies read once each, 20 passes, 20 renders and paints, settled in 41-48 s, plugin heap 16 → 71 MB during the scan and back to 29-47 MB after, process-tree RSS +270 MB during and settled after. The time was the renders, not the reads: each 1,000-body pass also re-rendered and repainted the 20k-row panel, about 1.5-2 s at that size (a plain re-render on this build 1.5-2.6 s, on 2.9.1 2.1-2.3 s). So the pass is sized by TIME rather than by count: `checkboxScanPassMs` = 2 s of reads per render (shared by the to-do and Notes sections, started at the render's first chunk, no count ceiling; the harness pins drive it with a faked `Date.now` advanced per body read), and the retuned build on the same template settled in 6.1 s with 4 renders and 4 paints, 19,000 bodies still read once each, three status lines ("19,000…" to "720…"), the plugin heap flat at 15-16 MB through the scan and the process tree +100 MB; the toggle's own paint 0.64 s, first paint 4.5 s. That run was on a quieter machine (an ordinary re-render 0.66-0.88 s against 1.5-2.6 s in the loaded run), so against the in-run yardstick the scan went from about 20-30 re-renders' worth of time to about 7-9. Later toggles read 0 bodies and cost one ordinary re-render (1.9-2.3 s at 20k, the same as any view change on 2.9.1).

**Not in this change.** Persisting the counts with the saved note store, which would make a released filter instant across desktop restarts (today the scan runs once per session). The hero screenshot still shows the sort block (a re-shoot through the showcase spec). Mobile: the Pixel round, with the one owed from 2.9.

**The gate and the release, on 36e5a4d.** Slava's "Release 2.10.0" on 2026-10-28 after the build (893ed9f, installed) and the two real-panel screenshots; the bump to 2.10.0 in the four fields and the harness pin as 36e5a4d. Harness 743, all passing. The full suite on the bumped build: 136 passed, 0 failed, 0 flaky, 16 opt-in skipped, in 22.2 minutes, with the launcher's three known first-attempt retries ("connectOverCDP: socket hang up", each recovered on attempt 2). main pushed at 36e5a4d before the local suite finished (pushing never publishes), so the Tests workflow (run 40682912703) ran beside it: green on both jobs. Both `git push` and `gh release create` went through as bare commands under Slava's instruction, as on 2.9.1. `npm run dist` was run again after the final commit, and it emptied `publish/`: the release-notes file written there earlier was gone, which the `ls` guard in front of `gh release create` caught - the notes file is now written right before the command, never before a build. `gh release create v2.10.0` with the .jpl built from 36e5a4d (470,528 bytes, md5 efaf103a) at 12:17 UTC, the tag on 36e5a4d, the body naming `#6`; the Publish to npm run (40686664518) green at 12:20:57 UTC, `+ joplin-plugin-cockpit@2.10.0`; `npm view` answered 2.9.1 at 12:21 and 2.10.0 from 12:22. The issue 6 comment carries the release URL as its first line and the issue is closed as completed. The DEVLOG record is the commit after.


## 2026-11-11 — v2.11.0: notes on their days, a selectable day, pins, and the first drag

**Why.** Three to-dos of Slava's, with screenshots: show regular notes on the day they were created and the day they were last updated instead of in one Notes group; let a day be picked in every view and have New to-do born due on it, with a right-click on a day opening Jot with that date; a Pin in the row menu with a Pinned section above Overdue that every profile shows, or the Note Tabs plugin's pin, or both; and a drag into the gap between two rows that "almost never works from the first attempt, only on the second". The design is `docs/BRIEF-2.11-dates-pins-drag.md`; four Opus agents built the four items in their own worktrees, one more added Jot's side, one reviewed the merged head.

**Notes on their days.** Two profile switches, `notesOnCreated` and `notesOnUpdated`, off by default (an older profile reads false through `normalizeProfile`), in both editors under "Show regular notes…". With either on, the Notes section's own set - the same fetch, split out as `fetchSectionNotes` and read once per render - is handed to the formatter, and each note is drawn where a to-do due at that instant would be: under its horizon in Interval (the past is Overdue), under its day's heading in Date (a notes-only day keeps its heading and its drop target), as a card in its day of the week planner (`renderWeekNoteCard`: the note row's handlers in the card's two zones, never draggable), as a hollow `-note` dot in the month under the same cap and in the picked day's list. "Before/After todos" now orders notes inside each group; both switches on with two different days draw the note twice. The rules are the pure `src/core/noteSlots.js` (slots, the merge of note groups into to-do groups, the placement). Basic keeps the Notes section; with both switches off the old path runs and one fixture's Notes section is pinned to a literal captured from the 2.10 build. The candidates are the Notes section's newest-updated 1,000, except in the week planner and the month on a store-served view: there `fetchSectionNotes` hands `getNotes` the drawn days (`drawnRange` in noteSlots.js, built from calendar parts) and `readStoreNotes` keeps every mirrored note created or last updated in them, uncapped and with no footer, under a cache key that carries the range; a search-served view keeps the capped set.

**A selectable day and the New to-do due.** The per-device setting "New to-do: due on the selected day", off by default. On, every heading that names a day in the Interval, Date and Week views takes a click that posts the month's own `calendarDaySelected` (the same toggle, the same `calendarViewState.selectedDate`), the picked heading or week-day section carries `-selected` (an outline in the link colour, distinct from `-today`), and New to-do creates its to-do due on that day - today when none is picked - at the day start time, through every route: the POST of the create (`todo_due` only for a to-do and only when meant), the mobile overlay create, and Jot's new `due` preset. Off, the headings carry no click and no class, byte for byte as before. The heading right-click (mobile: long press) is now a small menu from `headingMenuHtml` in noteMenu.js: "New to-do due <Thu, Nov 13>…" whenever the heading names a day (a spanning heading names its first day, as a drop on it would), on desktop Jot's form with the date and, without Jot, the ordinary create with the date; on mobile the ordinary create, the notebook overlay first under All notebooks; and "Move N to-dos to a date…", yesterday's action. Month day cells carry the same menu. Jot 0.5.0 (f697ffe in its repo, local) takes `due` as a finite number above 0 and prefills its Due row; an older Jot opens without the date.

**Pin.** Per-device settings `pinTarget` ("Pinning a note": Cockpit's Pinned section, the Note Tabs plugin, Both) and the private `pinnedNoteIds` (a JSON array in pin order). The row menu gains Pin right after Quick edit… - "Pin" / "Unpin", "Pin 3 notes" / "Unpin 3 notes", "Pin in Note Tabs" (never Unpin there; Note Tabs unpins in its own panel); the webview reads the state from `data-pinned="1"` on every copy of a pinned note's row and the target from `data-pin-target` on the list. `src/core/pinned.ts` draws `<section class="pinned-section" data-group="pinned">` first in the list in every format, from the note store or one GET per pin, pruning a trashed or missing note from the setting, hiding a pin in an excluded notebook, never narrowed by the profile, the notebook filter, the search or the quick filters, never in the overview markdown, never a between-drop target, never counted by the empty-view peek. Note Tabs is called with an array of ids; absence is Joplin's command-service wording only, told once per session by a panel toast; mobile never calls it. The pin writes run through one promise chain, since the prune and a Pin are both read-modify-write.

**The first drag.** Reproduced with a real `page.mouse` drag in `e2e/first-drag.spec.ts`: pressing a row moves keyboard focus from Joplin's main window into the panel's iframe, which fires `blur` on the parent window, and that `blur` was wired straight to `endForeignSelectionDrag`, which clears `panelPointerIsDown`. So the first held move after the press looked like a text selection crossing in from the editor, the iframe went `pointer-events: none`, and no `dragstart` ever fired; the second drag worked because focus was already inside. The parent `blur` now goes through `onParentWindowBlur`, which ends only an engaged passthrough. A drag after clicking back into the note list failed the same way and passes now.

**Review (one Opus pass over the merged head).** Two must-fixes, both interactions between the new pieces: the mobile touch drag's row index held to-do rows only, so a finger over a group's notes resolved to the last to-do of the group above and a drop wrote its due there (now every row of the list is indexed, a note row as 'no-info'); and a Shift range took the first DOM copy of a twice-drawn row (a pinned row, a note on two days), sweeping the Pinned section into the selection (rowSelection.js now measures by occurrence, the old id-only behaviour kept when none is given). Five should-fixes taken: the heading-attributes comment, the gesture-trace zone word for `[data-day]`, the old-path check made a real pin, the pin write chain, a missing banner. The writes were found sound: `todo_due` only for a to-do on every route, local DST-safe day-start arithmetic, the own-write bracket unchanged around the POST and absent around Jot and Note Tabs, every new `joplin.*` call one expression.

**Pins and specs.** Harness 743 → 810: 21 notes-on-dates checks after the Horizons block, eight for the week and month range read beside them, 23 pin checks after the NoteMenu block, 11 selected-day checks after the Between block, one for the blur, four for the review fixes, the rest updated pins. New specs `notes-on-dates` (6, the sixth the range read after Previous), `pin` (3), `selected-day` (4), `first-drag` (2). The union on the merged head, run alone under the lock: 48 passed in 8.7 min (the four new, with multi-drag, calendar, selection-crossing, jot-integration, multi-context-menu, profiles); after the review fixes mobile-drag, mixed-selection, multi-drag, pin, first-drag and selection-crossing, 37 passed. Jot's harness 164 → 166; the Jot integration spec now installs Jot 0.5.0 (`JOT_E2E_VERSION`).

**Not in this change.** The e2e for Jot's `due` route (it needs Jot 0.5.0 released and `JOT_E2E_VERSION` bumped); a touch drag over note rows and a Shift-click across the Pinned section are harness-covered only; nothing tried by hand on the desktop or the Pixel yet. With the setting on and no day picked, a New to-do made after the day start time is born overdue - by the brief, and worth a second look once it has been lived with.

**The gate and the release, on 379aad4.** Slava's "I have checked. Works. After that task you can publish" on 2026-11-11 after trying the cdfdbf3 build; the week and month range read (f6567b6) and the Jot 0.5.0 e2e pin followed on main, the release head 379aad4. Harness 810, all passing. The full suite on that head: 150 passed, 16 opt-in skipped, 1 failed - overview-note "a new to-do reaches the overview note as well", on both attempts, in a 48.8-minute run on a loaded machine (6+ GB of swap in use); alone it passed 4/4 in 1.8 minutes, the case itself in 20 s, so it counts as the load flake its own comment predicts. main pushed at 379aad4 as a bare git push (allowed this time in both repositories); the Tests workflow (run 43030212809) green on both jobs. The auto-mode classifier denied gh release create ("Create Public Surface") for Jot and for Cockpit alike, so Slava ran both commands himself, each with its notes file written right before it (publish/release-notes-0.5.0.md, publish/release-notes-2.11.0.md). Jot first: Tests run 43014907948 green on f697ffe, release v0.5.0, Publish run 43016113215 green, npm view 0.5.0 from about 12:02 UTC. Then Cockpit: release v2.11.0 on 379aad4 at 14:42 UTC with the .jpl built from that commit (497,152 bytes, md5 702c15a1); Publish to npm run 43041085257 green at 14:44:36 UTC, "+ joplin-plugin-cockpit@2.11.0" at 14:44:32; npm view answered 2.10.0 for two and a half minutes more and 2.11.0 from about 14:47 UTC. The five Cockpit worktrees and the Jot one, and every wip branch, were deleted the same hour. Owed: the Pixel round, the forum reply to eirikbern (drafted), an e2e for the Jot due route.

## 2026-11-11 — v2.11.1: cockpit.pinNotes for Jot

**Why.** Slava, right after 2.11.0: "We forgot to support from the Jot side the pinning. Now Jot allows to pin the new created note or todo, but only in the Note Tabs. It should be possible to select option to pin it in Cockpit or in both." Cockpit's pins are its own private per-device setting, so another plugin can only reach them through a command (docs/BRIEF-2.11-dates-pins-drag.md section 8).

**What shipped.** `cockpit.pinNotes`, the third entry of the cross-plugin contract beside `cockpit.filterByNotebook` and `cockpit.revealNote`, registered on both platforms with the label "Cockpit: pin notes" and no menu or toolbar item. It takes an array of note ids (a bare string is one id) and pins them in Cockpit's own Pinned section only, whatever `pinTarget` says, since the caller decides where it pins: `pinInCockpit` in core/pinned.ts runs the row menu's own write (`changeCockpitPins`, in the `serialisePins` queue), so an id already pinned keeps its place and an unchanged list costs no write and no render. It does not look the note up: an id whose note is not there is pinned all the same and the section's pruning drops it on the next render. An empty or malformed argument (anything but a string or an array of non-empty strings) warns and resolves nothing; otherwise it resolves `{ pinned }`, the list as it now stands, after one refresh when the list changed. README: the third row of "Commands for other plugins" and a sentence in "Works with Jot".

**Pins.** Harness 810 → 817, all passing: seven `cockpit.pinNotes` checks after the Whereabouts registration check (name and label on desktop and mobile, an array pinned in order with the resolve and the repaint above Overdue, a bare string, an id already pinned left in place with no write and no repaint, eleven empty or malformed arguments, `noteTabs` and `both` still pinning here with no `tabs*` call, an id with no note pinned and then pruned, mobile), the registration set and the version pin updated. Before the change seven of them and the registration set failed. `e2e/whereabouts-commands.spec.ts` gains a case that calls the command through `callPluginCommand` with a new overdue to-do's id and finds the "Pinned" heading above "Overdue" with that row.

**Not verified.** Nothing tried by hand on the desktop or the Pixel; the Jot 0.6.0 side (its `pinTarget` setting and its e2e with this build installed beside it) is a separate change in the Jot repository.

**The gate and the release, on ca85135.** Harness 817; whereabouts-commands (with the new case), pin and jot-integration 12 passed alone; the full suite on the same commit 150 passed, 2 flaky (the settings-note create and the light-theme colour pairs, both green on retry), 16 opt-in skipped, in 59.6 minutes on a loaded machine. main pushed by Slava (the classifier denied the session's push after a denied compound command, and the release create as always). The Tests workflow (run 43057490457) failed twice in the runner's apt step - Ubuntu's security mirror unreachable while Playwright installed its system dependencies, before any test ran; Jot's run of the hour failed the same way - and went green on the third attempt at about 17:30 UTC. Release v2.11.1 created by Slava at 2026-11-11T17:54:17Z with the .jpl built from ca85135 (497,664 bytes, md5 4652d257); Publish to npm run 43072620251 green at 17:56:55 UTC; npm view 2.11.1 from about 18:02 UTC. Jot 0.6.0, the other half, follows in its own repository once its CI has this release to install.

## 2026-11-30 — 2.12 in progress: inline tags, the lines in the list and the header button

**Why.** Slava's to-do "Tag Navigator in Cockpit" (docs/BRIEF-2.12-inline-tags.md), the part he looks at: "One more button in the buttons row to show or not show inline tags ... State of this button should be part of profile settings", lines shown "only if filters for inline tags were typed in Cockpit search field. Or if //duedate - show the name of note/todo in this day and this line under it", "Especially I want to see overdue inline tags with their notes/todos in the OVERDUE part of the list", sorted alphabetically, a click that leads "to the note and exact string", and a box that ticks the line in the note. The four pieces before it (the rules module, the index, the editor side, the search) are merged on the `inline-tags` branch; this is the fifth.

**Two rules, one file.** `src/core/inlineLines.js` (UMD, required by the harness, bundled by webpack as noteSlots.js is) holds the two decisions everything else asks. `occurrencesOf(lines, view)` is "which lines this view draws, on which days": a typed filter draws every line `matchLine` accepts, on each of its dates (inside `from:`/`to:`) or on no day; the button alone draws the lines with a date, a box-less one only for today and later (decision 5); a ticked line follows the completed switch of its day's bucket unless `box:` is typed (decision 6). `placeLines` is "under which row": a row of the note in the day's group hosts its lines, otherwise a carrier is added there; an undated line goes under the note's first row, or to the Notes section; under a filter a row that hosts nothing is not drawn. formats.ts's `inlineLinesMatching` - the search round's narrowing predicate - now asks the first rule, so "a row stays" and "a row has lines" are the same question, and the store read's cache key carries the button, the four switches and the day beside the filter and the index generation.

**Carriers.** `placeInline` runs in `fetchTodos` after the narrowing and before any grouping, so the cap, the footers, the calendars' dots and the empty-view decision count what is drawn. A carrier is a 2.11 slot with the day's last millisecond as its pseudo-due (Overdue for a past day, Today for today), so the merge into the groups, the Month's `-note` dot and the week's note card place it with nothing new; it is drawn with the note row's markup plus `-carrier`, a to-do's with `data-is-todo="1"`, which `onNoteContextMenu` reads so its menu is the to-do's. Its label is the title alone where a to-do would show its time (the 23:59 nobody wrote), the date or weekday where the section spans days. Candidates by decision 7: the to-dos the view shows, and the notes read by `fetchInlineNotes` - the Notes section's own fetch by the ids of the notes with lines, so "Show regular notes" and the newest-1,000 cut do not hide them while the notebook filter, the exclusions, the rest of the search and the checkbox filters do.

**Markup.** A block `div.inline-lines[data-line-note]` follows its host row as a sibling, one `div.inline-line[data-line]` per line, the box an `input.inline-line-box` only when the line has one; no `.todo` class and no row id anywhere in it, so selection, the long press, the touch index, `markPinnedRows` and the reveal flash never see it. The two drags needed one change each: `capFooterFollows` steps over a block, and a drop over a block resolves as "after the row above" (`inlineLinesTargetAt`, beside `betweenTargetAt` so the band pins stay as they were). At most 50 lines under a row ("…and N more lines") and 1,500 in a render, one footer at the end; lines are no rows to the draw budget. CSS: the block starts at the title's left edge, wraps to three lines, a step dimmer than a title; the box is a 12 px rounded square in `--cockpit-inline-box-color` (the link colour, emitted by `buildThemeCss` with the chips' stylesheet from `cssFor`, only while the setting is on), 16 px with a wider hit area on mobile.

**The button.** `#inlineLines`, its own pill after the quick-filter group (the group stays four), drawn only while Inline tags is on, a hash-sign icon of four 2-unit bars. Header state exactly as a quick filter: applied from `showInlineLines`, compared for the asterisk (only while the setting is on, its baseline in `inlineLinesBaseline` beside `headerBaseline` so the 2.9 pin on that line holds), written by Save view into, seeded into a new profile, carried in the view state as `inlineDated`. Both editors carry it in an "Inline tags" fieldset after "Checkboxes inside", so an editor Save keeps it. `panelViewUsesInlineData` (the index's render probe and the "Reading inline tags" line) is true for the pressed button too.

**Click and tick.** `inlineLineClicked` calls the editor piece's `openInlineLine`. `inlineLineChecked` calls `setInlineLineChecked` and acts on the answer: through the editor an immediate fast repaint from the patched index; through the data API `showOwnWrite` on the store path, a fast paint and fill otherwise; a changed line or a failed write repaints and says so in the panel's toast. Two ticks on one note are chained (`inlineTickChains`), so the second reads what the first wrote.

**Checks.** Harness 872 → 896, all passing: 24 `inline tag lines` checks after the notes-on-dates block (the rule tables, placement, sorting, the rendered Interval, Basic and week views, the markup on desktop and mobile, both caps, the empty view, the status line, off, the header and its profile chain, both editors, the click, the tick, the failed tick, the serialisation - proven by removing the chain, which fails it - the webview's drop, cap-footer, box-click and carrier-menu paths, pins), and the search round's on/off markup check widened by the button and the stylesheet. New `e2e/inline-tags.spec.ts` (data API port 41251), 10 cases, 10 passed alone in 51.7 s on the fifth run: the button there and released with the ordinary list; pressed, Overdue holding the to-do's carrier with its open line of yesterday, Today the to-do's row with its two lines and the note's carrier, the same note on tomorrow, no box-less past line, the ticked line gone with the completed button; released again; `@Slava` typed with the button released; a tick in the list read back from the note through the API, untick too; a click putting the editor's active line on the text; a profile with notes hidden still drawing the note's line; Save view into across a profile switch; a to-do dragged onto a lines block landing between the row above (12:00) and the next to-do (20:00); and the box (blue, square) and the button's two states in the Light, Dark and Match Joplin themes. The four runs before it failed on the spec's own mistakes (a sorted expectation with a matcher in it, a released view with no box to measure, the hover's full-strength glyph, a poll that passed on the old due), not on the code. Then, one after another under the RAM rule: quick-filters 7 passed (1 opt-in skipped), notes-on-dates 6, profiles 9, multi-drag 5, mobile-drag 20, search-commit 10, inline-tags-search 6.

**Not verified.** Mobile on the Pixel (harness only); a touch drag over a lines block (harness reasoning: the row index gives the block's band to the row above, as the desktop now does); the perf of the carriers' read on a large vault; the Light preset's box by eye on a real panel (the screenshots of the theme case show the link blue #155BDA on the dark sidebar, readable but low in contrast - worth a look); the other e2e specs (not run).

**Review fixes.** The review found that a tick acted on whatever line sat at its number in the index NOW: a line typed above it in the editor and re-read before the list repainted made the list tick the newcomer. Every drawn line now carries what it was drawn from - `data-text` (the text as the index held it, an attribute, so the webview hands back the very string) and `data-rank` / `data-count`, its twins (`twinOf` in inlineLines.js: the note's lines with the same text and the same "has a box" state, and its place among them in line order) - and both messages carry them: `['inlineLineChecked', id, n, checked, text, rank, count]`, `['inlineLineClicked', id, n, text, rank, count]`. The host checks the message (`inlineLineFromMessage`: strings, non-negative integers, text at most 400 characters, rank below count; anything else does nothing) and hands text and twins on to `setInlineLineChecked` and `openInlineLine`. A tick now patches the index at once when its line is still the drawn one, so a repaint between two quick ticks of one note no longer flickers the second box, and a tick that wrote nothing puts the patch back and clears `lastRenderedHtml`, so the repaint reaches the webview even when its markup equals the last one (the box would otherwise keep the user's click). Under a typed inline filter there is no "Results outside current filters" peek at all (it searched the rest alone and offered notes without a matching line). Both editors draw the "Inline tags" fieldset only while the setting is on, and carry the field either way. A note unread in both the carriers' read and the Notes section is counted once in the checkbox scan's line (`reportUnread` takes ids, once per render). `e2e/inline-tags.spec.ts` gained an opt-in last case, `INLINE_SHOTS=<dir>`, that captures the docked panel in Joplin's dark theme for the owner. A third pass: a line with twins also carries their line numbers as drawn (`data-twins="4,8"`, `twinOf`'s `lines`, the last element of both messages, checked on the host: `count` whole numbers rising with this line's at its rank, or this line's alone), so the editor's lookup can refuse twins that moved rather than guess by rank; the twins are counted on the very read of the note the placement used, carried with the plan, never on a later read the same render may see after an await; and a failed tick undoes its early patch only while the index still holds the very line object the patch made, so a re-read whose box is in that state for its own reasons is left alone.

**The whole feature, as it stands on the `inline-tags` branch (not merged, not released).** Five pieces by five implementers against one brief: the rules module `src/core/inlineTags.js` (parser, skip rules, query terms, matcher, index model, the write-side lookup), the background index `src/core/inlineTagIndex.ts` (candidates from the note store's stamps, bodies 20 at a time, one read per note version shared with the ring cache, saved on desktop as `inlineTags.v1.json`), the two content scripts with `src/core/inlineLineActions.ts` (chips in the editor and the viewer, open at the line, the tick through the editor or the data API), the owned search terms with their dropdown, and the list described above. Three review passes by one reviewer. The first found four serious faults: a tick could land on a twin line or on a copy inside a code block (`locate` compared every line of the body), two quick ticks could lose one (no ordering per note, a read far from its write), a user pattern could hang the plugin and Joplin's window past `isRegexSafe` (now a stricter text rule, a timed probe at compile and a 5,000-character scan cap), and a keystroke parsed the search island with the feature off. The second found that the tick used the line number the index held NOW, which the list's drawn text and twin position replaced. The third was clean of serious findings; its narrow ones (twins deleted or rotated since the draw, the editor asking for its pattern before the index had compiled it, twins counted on a later read than the lines) are fixed too. Checks on 3b00730: harness 926, all passed (817 before the feature); the three inline-tag specs 25 passed; the whole suite 177 passed, 17 opt-in skipped, none failed or flaky, in 26.9 min on 662265b, two small commits earlier. Known and left: twins that swap with blocks of equal length keep their line numbers, so a tick inside the one or two seconds before the list repaints can still take the other twin (closing it needs the note's stamp from draw time); a tick's early patch can be saved to the index file under the old stamp if Joplin quits within the save debounce of a failed tick; the viewer judges a borderline custom pattern on its own; an escaped `\#tag` is painted in the viewer and not indexed; in the viewer-only layout the jump places the cursor without scrolling the viewer. Not verified: anything on the Pixel; the 20,000-note perf run with the setting on; a really encrypted note; a note in its own window. About 4.0M agent tokens, 0.98M of them the three scouts.

**The owner's first try.** Two changes in the panel from Slava, on screenshots of his own Joplin. The header: "Better to combine these buttons in one row, like it done with first 4 buttons. And the same size for all 5 buttons." - the `#` toggle is now the fifth button of `#quickFilters`, in the group's own `.quick-filter` markup (same width, glyph, hairline, pressed and released look), its state still its own; the separate `#inlineLines` pill is gone, and with the setting off the group is its four buttons byte for byte. The lines: "All 4 different inline tag lines as one text, without separation." - a line without a box now starts with a small dim dot in the box's column (decoration, no handler), so every line starts with a marker on its first row and its wrapped rows hang under its text, and `.inline-lines` puts a 4 px gap between lines, more than the spacing of the rows inside one; mobile the same at its 16 px column.

**Slava's first check, the same day.** Four findings on the installed build. (1) "Better to combine these buttons in one row, like it done with first 4 buttons. And the same size for all 5 buttons": the `#` toggle is now the fifth button inside `#quickFilters` while the setting is on (four, byte for byte, while it is off), its state still its own; brief section 8 follows. (2) "All 4 different inline tag lines as one text, without separation": a line without a box starts with a small dim dot in the box's column, wrapped rows hang under the text, and lines under one row stand 4 px apart. (3) "Harper destroys CSS of the inline tag": CodeMirror nests overlapping marks by the precedence of their source, the lower one outside, so whether Harper's underline split the chip depended on the order the plugins registered in; the chips now come from a `Prec.lowest` source and are always the outer element, with CSS that closes the seam if a mark of the same precedence still splits one. Proven in the spec with Harper's own package loaded. (4) "All note jumps up and down very fast" after a click on a line: NOT reproduced, in four attempts that ended with his real note (a local copy, deleted afterwards), all his plugins, his Joplin 3.7.21 (a copy of his AppImage, run through the new opt-in `COCKPIT_E2E_JOPLIN_DIR`), his editor settings, his 110 % zoom, his userchrome.css and the very build he ran: every run showed one or two scrolls inside the first 1.2 s and then a still editor for ten seconds. Not matched: the panel docked at the left at his width, his screen, the rest of his profile. The jump was rebuilt all the same so that one click can scroll once: a request id per click, the script acting once per id and answering by return value and by a posted `lineShown` message, the host repeating only while no answer has come, no second scroll on a timer, no dispatch to clear the flash (it fades by CSS), one bounded re-scroll only if Joplin's own scroll restore hides the line. Read in both versions' sources along the way: "Received command, but editor is gone" (one per click in his log) is the window's command handler answering undefined while no editor is mounted, in 3.6.14 as in 3.7.21, and `editor.execCommand` returns the command's value in both; Tag Navigator's "What's new" message box blocks Joplin's main process under Xvfb, which is what froze the test profile, not its rendering. Harness 934, all passed, on 0345f8c.

**The recording.** Slava then recorded the jump (second build) and added that it happens "only on the half screen" and that after sending the recording he could not get it again. What the frames show: Joplin's window on the left 45 % of the screen (about 1,043 CSS px wide at his 110 % zoom, the panel docked left at 329, an editor of 650 to 700 px), the cursor at the start of the clicked line, and the editor flipping between two scroll positions exactly two text rows apart, several times a second, for more than twenty seconds; it stops while he makes the window full-screen and resumes at half width without a new click. So it is a self-sustaining loop tied to the editor's width, not a repeated command of ours (the host stops asking after six seconds at most, the script acts once per request). A fifth attempt at exactly that geometry (his `ui.layout` preset in the profile, 26 window widths in 8 px steps at three heights, the line centred and two rows lower, his note, plugins, 3.7.21, zoom and stylesheet; 156 cases, scrollTop, scrollHeight and the viewport sampled every 50 ms) showed no flip. An earlier fact corrected on the way: the zoom-110 probes had run with dev-mode DevTools docked in the window, so their editors were not as wide as reported; this sweep closed DevTools first. Nothing was changed on a guess. Known from the code: what Cockpit adds to the editor is mark decorations for the chips (0 2px padding, as Tag Navigator's own default has), one line decoration for the flash (a background animation, no box change), and one bounded re-scroll within 1.5 s of a jump. If it shows again: untick "Inline tags" in Cockpit's settings while it jumps (the chips leave the open editor at once); a jump that goes on without them is not Cockpit's.

**A to-do's carrier circle.** Slava, on a to-do's carrier row in Tomorrow: "It is impossible now to press left or right in the todo circle. It works now as \"hand\" not \"finger\"." The brief had a carrier drawn with the note row's markup, its circle a note's dead progress ring. A to-do's carrier (list row and week card) now draws the to-do's own tick circle - the same `input.todo-checkbox` its own row draws, with its ring, checked state, pointer and tooltip - and a completed to-do's carrier the completed look. The row stays a note row (selectable, never draggable, inert in the touch index, never a between neighbour). In the webview `onNoteRowClicked` leaves a click on the circle to the tick, `onNoteContextMenu` sends a right click or long press on it to `onCarrierCircleContextMenu`, the to-do circle's own branch (the row joins the selection, the due-date picker opens for the selection's to-dos, the carrier's to-do counted as listed), and `onTodoChecked` now ticks every circle of that to-do on screen at once (`paintTodoCheckedCopies`) before the host's repaint.

**The gate and the release, on 544f1ff.** After the second test build Slava found one more fault: a to-do drawn on a day only for its dated line (a carrier) had a dead circle, the brief's own mistake; its circle is now the to-do's tick circle (left click, right click, cursor, tooltip), the row still not draggable. Version 2.12.0. Harness 937; the full suite on the same commit 177 passed, 3 flaky and green on retry (the themes case of inline-tags, the settings-note create, and search-commit's "Ctrl+click marks several suggestions"), 17 opt-in skipped, in 35.5 minutes; rerun alone without retries the first two passed and the third failed once more with its known signature (the second notebook never reaching the suggestion list inside 20 s), then passed three runs of ten alone. `inline-tags` fast-forwarded into main, 27 commits; main pushed on Slava's word; the Tests workflow (run 46499169120) green on 544f1ff, both jobs. Release v2.12.0 created at 2026-11-30T20:22:32Z with the .jpl built from 544f1ff (623,104 bytes, md5 4b15a6e4); Publish to npm run 46505420693 succeeded, `+ joplin-plugin-cockpit@2.12.0` at 20:25:33Z; the registry's `latest` reads 2.12.0 (a plain `npm view` answered 2.11.1 from its cache for a minute; `--prefer-online` or the registry URL tells the truth). Both the push and the release command went through as bare commands. Owed: the Pixel round, the 20,000-note run with the setting on, the forum post if Slava wants one, and the jumping note if it shows again. About 4.4M agent tokens over the day.
