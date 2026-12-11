# Screenshot capture notes

How each README picture was staged, so it can be re-shot the same way. The pictures are captured by `e2e/showcase.spec.ts` (`SHOWCASE=1`, and `SHOWCASE_INLINE_TAGS=1` for the inline-tag ones).

## hero-panel.png

the whole Joplin window at 1360x1080 - NOT the full 1920 the other shots are staged in. GitHub scales a README image to about 890px wide, so a 1920px window renders the panel around 290px and its row text turns to mush; at 1360 the panel is 46% of the frame and the open note still shows its title, toolbar and whole checklist. Not narrower than 1360: the note title bar carries the due date, language chip, alarm and three icons on the same line, and below about 1300 Joplin ellipsises the title itself. Joplin's Dark theme, Cockpit's theme left on "Match Joplin theme". Joplin's own notebook sidebar and note list hidden (Cockpit replaces them), Cockpit docked on the left, a to-do open in the editor. The panel shows the interval view with Overdue / Today / Tomorrow / This Week / This Month / This Year / Future / No Due Date / Notes groups, the three header rows (profile picker + New note/New to-do, notebook filter + the four quick-filter buttons, all pressed + sync, search field), notebook pills on rows, one greyed completed to-do, and partly-filled progress rings including on the row whose note is open in the editor — with that note's checkboxes visible beside it so the ring and the ticks match. Completed to-dos setting: "Grayed out". Capture midweek, early in the month and not in December: a period whose remaining days are already covered by the groups above it is replaced by the next one, and the headings then read Next Week / Next Month / Next Year - and in December the year slot is ALWAYS Next Year, whose slice runs to the next December 31st, so nothing is left over for a Future group at all.

## month-calendar.png

the panel iframe under a "Month" profile, Joplin Dark + Match Joplin. Monday-first grid for the current month, dots on at least eight days including one muted grey "done" dot and red dots on past days, one day carrying a "+N" overflow, today's cell outlined, and a day selected so the "calendar-selected" section lists that day's to-dos as tickable rows beneath the grid, with a "No Due Date" section under them. The three header rows must be in frame with the profile picker reading "Month". Note: a day whose to-dos are all completed draws a MUTED dot, not a green one — panel.css paints .calendar-dot.-done with --cockpit-color-faded.

## week-planner.png

the panel iframe under a "Week" profile, Joplin Dark + Match Joplin. At least five of the seven day sections populated, today's section outlined, each card showing the due time and the notebook pill on its head line with the title below, at least one "Nothing due" day for contrast, and the "No Due Date" section visible at the foot. One row may carry the editor-tracking highlight (the note open in the editor); no multi-row selection.

## alarm-picker.png

the desktop dialog opened by right-clicking the circle of a row inside a three-row selection, so the title reads "Set alarm for 3 to-dos". Must show: the ISO date and HH:MM fields; BOTH quick rows above the calendar (Today / Tomorrow / Weekends / Next Monday, then +hour / +day / +week / +month(day) / +month(date)); the Monday-first month grid with the hour and minute columns pinned flush to its bottom edge; the two mode radios ("Keep each to-do's own schedule" selected, "Same date & time for all"); the explanation line under them; and Joplin's own OK / Clear alarm / Cancel footer. Clip from the window's left edge so the panel is visible behind the dialog with the selected rows still lit. Joplin Dark.

## search-autocomplete.png

the panel iframe with "tag:" typed in the search field and the suggestion list open below it — the sticky "Filter tags..." box at the top with the apply button beside it, about fifteen tag rows with the last one sliced by the list's scroll height and a scrollbar beside it, two rows carrying the -marked style (lighter fill plus a left accent bar) so the apply button is shown, and the muted "Ctrl+click - select several" hint pinned at the foot. Panel rows must be visible below the list and the header rows above it, so it plainly sits inside the panel. Joplin Dark + Match Joplin.

## inline-tags.png

the whole window, Joplin Dark + Match Joplin, Cockpit docked left with the hash-sign button pressed: Overdue, Today and Tomorrow with tagged lines under their notes and to-dos (open blue boxes, one ticked line, box-less lines with their dot, chips of all four kinds), "Prepare the offer" on Tomorrow only for its dated line; beside it "Website relaunch" open in the Markdown editor with the same lines' tags drawn as chips. Made by the SHOWCASE_INLINE_TAGS run of e2e/showcase.spec.ts.

## inline-tags-search.png

the same window as inline-tags.png with "@Anna" committed in the search field and the hash-sign button released; the list holds only rows with an @Anna line, each with its lines under it.

## row-menu-multi.png

the panel iframe with three rows selected by Ctrl+click, at least one of them from the Notes group, and Cockpit's own #noteContextMenu open over the upper half of the panel so nothing is clipped. The menu must legibly read: Open (greyed), Quick edit… (greyed), "Switch type of 3 items", "Tags for 3 notes...", "Move 3 to notebook...", "Duplicate 3 notes", "Copy 3 Markdown links", "Copy 3 note IDs", "Delete 3 notes" (in red). The three selected rows must be visibly highlighted behind it. Joplin Dark + Match Joplin.

## themes.png

TWO real panel-iframe captures of the SAME staged list, side by side in the same order as the caption, made by changing only Settings › Plugins › Cockpit › "Cockpit panel theme" between them: Match Joplin theme, then Preset — Nord. Joplin itself stays on its Dark theme throughout, which is the point — the panel changes and the app does not. TWO, not three: the montage is 636px per panel, GitHub scales a README image to about 890px, and a third panel drops each to ~290px where the row text stops being readable. Nord is the right partner for Match Joplin and a light preset is NOT available: the panel takes its background from Joplin's backgroundColor2 — the SIDEBAR colour, since Cockpit replaces the sidebar — and all seven presets are dark there (light #313640, solarizedLight #002b36, nord #434c5e, solarizedDark #073642, dark/oledDark #181A1D, aritimDark #141a21). "Preset — Solarized Light" therefore draws a dark teal panel. Nord's #434c5e is the furthest any preset gets from Joplin's own dark. A genuinely light panel needs Custom mode. Each capture must include the three header rows and at least one greyed completed to-do so the completed-to-do style reads, identical content row for row and identical heights, scrolled to the top. Composed with a thin neutral gutter and no added labels, borders or shadows. Do NOT reuse the old settings-pane screenshot: it showed no panel and leaked an unrelated plugin list.
