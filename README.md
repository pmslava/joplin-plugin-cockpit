# Cockpit — a Joplin plugin

One panel for your to-dos, notes and the checkboxes inside them, grouped by when they are due.

Cockpit is a [Joplin](https://joplinapp.org) panel built to replace the notes and notebooks sidebars. Every to-do and note sits in one list grouped by due date, so it is your plan and your archive at once. View it as a rundown (Overdue, Today, This Week…), a list with a heading per day, a plain list, a month calendar or a week planner. Profiles save whole views, and dragging a to-do onto a day reschedules it. The same plugin runs on desktop and Android.

![The Cockpit panel on desktop](docs/images/hero-panel.png)

*Every to-do and note grouped by due date, with a ring on each row counting the checkboxes inside it.*

[Views](#views) · [Due dates](#due-dates) · [Search and filtering](#search-and-filtering) · [Inline tags](#inline-tags) · [Selecting rows](#selecting-rows-and-the-row-menu) · [Profiles](#profiles) · [Sync your settings](#sync-your-settings-between-devices) · [Appearance](#appearance) · [Settings](#settings) · [On Android](#on-android)

## Install

In Joplin, open Settings (Configuration on Android) → Plugins, search for "Cockpit" and click Install. To install by hand, download `io.github.pmslava.cockpit.jpl` from the [releases page](https://github.com/pmslava/joplin-plugin-cockpit/releases) and use Plugins → Install from file. One file serves desktop and Android.

Cockpit needs Joplin 2.9 or newer on desktop and 3.3 or newer on mobile.

## Views

- **Interval**, the default, sorts items into Overdue, Today, Tomorrow, This Week, This Month, This Year, Future and No Due Date, and labels each row with only as much date as its group needs. A period already covered by the groups above it gives way to the next one: on a Saturday you see **Next Week**.
- **Date** gives one heading per day. **Basic** is one ungrouped list.
- **Month** is a calendar with a dot per to-do (done, due or overdue) and a "+N" overflow. Click a day to list its to-dos under the grid.
- **Week** gives one section per day, each to-do a card with its time and notebook.

![The month calendar view](docs/images/month-calendar.png)

![The week planner view](docs/images/week-planner.png)

The calendar views keep undated to-dos in a "No Due Date" section underneath. Arrows step a month or a week; clicking the title returns to today.

Regular notes go in their own "Notes" group, before or after the to-dos. A profile can instead place each note among the to-dos on the day it was created, last updated, or both.

On a large collection each group shows its first 1,000 rows, and a "show more" button adds the next. Dates follow your locale, and each profile picks the date, weekday and 12- or 24-hour formats.

## Due dates

**Drag** a to-do onto a day, a calendar cell or a group heading to reschedule it. Dropped on a period such as This Week, it gets the period's first day; on No Due Date, its date is cleared. Dropped between two rows, it lands midway between them. Hold the pointer near the top or bottom edge to scroll while dragging. A to-do dropped on a bare day gets the day start time, 09:00 by default.

**The date picker** has date and time fields, a month grid with hour and minute columns, and quick buttons: Today, Tomorrow, Weekends, Next Monday, and +hour, +day, +week, +month(day), +month(date), which add up as you press them. For several to-dos at once, choose "Keep each to-do's own schedule" or "Same date & time for all". Clear alarm removes the due date.

![The date picker with three to-dos selected](docs/images/alarm-picker.png)

Right-click a to-do's circle (long-press on touch) to open the picker for it, or for the whole selection. Right-click a group heading for **Move N to-dos to a date…** and, on a heading that names a day, **New to-do due <day>…**.

With the setting **New to-do: due on the selected day** on, clicking a day heading selects that day, and New to-do creates its to-do due on it (today when none is selected).

On desktop, Cockpit's picker can also replace Joplin's own when you click the alarm bell in the note title bar. See [Settings](#settings).

## The circle on every row

A to-do's circle doubles as a ring showing how many checkboxes inside the note are ticked; hover it for "3/7 checkboxes done". Click the circle to complete the to-do. The ring and the completion are independent: ticking every box does not complete the to-do. Notes with checkboxes carry the ring too. The circle is 16 to 36 px, set in the settings.

## Search and filtering

The search field takes anything Joplin's search does (words, `tag:`, `notebook:`, `title:`, negations) on top of the profile's own criteria. Press Enter to apply. Start with `any:1` to match any term instead of all.

Typing `tag:`, `notebook:` or `title:` opens a list of values to pick from. Ctrl/Cmd+click marks several (press and hold on touch), and the apply button inserts them together.

![The tag: autocomplete list open in the search field](docs/images/search-autocomplete.png)

When nothing matches inside the current filters, Cockpit shows up to fifteen matches from outside them, then from excluded notebooks, before it says there are none.

**Quick filters.** Four buttons beside the notebook dropdown show or hide completed to-dos, and items by the checkboxes inside them: some still open, all ticked, or none at all. Like the notebook and the search, they change the view, not the saved profile.

**Notebooks.** The notebook dropdown lists every notebook by its full path, with a filter box. Each row carries its notebook as a pill: click it to filter to that notebook, right-click it to move the note.

**Excluded notebooks** (a setting) are hidden everywhere in Cockpit, sub-notebooks included. Enter a name, a Parent/Sub path or a full id. Cockpit shows each entry as `Name (id)` and tracks it by id, so renaming or moving the notebook keeps it excluded.

Items that share a due time, and the Notes group, are sorted per profile: by title, updated or created date, ascending or descending.

## Inline tags

Cockpit can read tags written inside note lines, the way the [Inline Tag Navigator](https://github.com/alondmnt/joplin-plugin-tag-navigator) plugin does. In `- [ ] +AB //2026-11-30 @Anna #Project Task description` the tags are `+AB`, `@Anna` and `#Project`, plus a date and an open box. Switch on **Inline tags** in the settings (off by default, per device) and Cockpit makes these lines searchable, draws them under their notes in the list, and highlights the tags in the editor.

![Dated inline tag lines in the panel, and the same lines in the Markdown editor](docs/images/inline-tags.png)

Search terms for inline tags are answered by Cockpit itself:

- `@Anna`, `+AB`, `#Project`: lines carrying the tag (`#Project` also matches `#Project/Sub`). `-@Anna` leaves them out.
- `from:2026-12-01`, `to:2026-12-31`: lines dated in that range. `today`, `tomorrow` and `day+7` work too.
- `box:0`, `box:1`: lines with an open or a ticked box.

Typing `@`, `+` or `#` lists the names Cockpit has found.

![The list narrowed to the lines carrying @Anna](docs/images/inline-tags-search.png)

While the setting is on, a **#** button joins the quick filters. Pressed, it shows every dated line on its day under its note, overdue ones under Overdue.

Click a line to open its note; on desktop, in the Markdown editor, the cursor lands on that line. Click a line's box to tick it in the note.

Cockpit covers only the basics. For tag navigation, saved queries and more, use Inline Tag Navigator; the two run side by side (turn off one plugin's tag highlighting). Turning **Inline tags** on or off applies to the panel at once and to the editor after a restart.

## Selecting rows, and the row menu

On desktop, Ctrl+click adds a row and Shift+click selects a range; a selection can mix to-dos and notes. Right-click a row for Cockpit's menu: Open, Quick edit…, Pin, Switch between note and to-do, Tags…, Move to notebook…, Duplicate, Copy Markdown link, Copy note ID and Delete. With several rows selected, each entry says how many items it acts on, such as "Delete 3 notes". Date changes apply only to the to-dos in a selection.

![Cockpit's row menu over a three-row selection](docs/images/row-menu-multi.png)

**Pin** keeps an item in a **Pinned** section at the top of every view until you unpin it. Pins are kept per device. The **Pinning a note** setting can send pins to the [Note Tabs](https://joplinapp.org/plugins/plugin/joplin.plugin.note.tabs/) plugin instead, or to both.

Click a row to open the note; on desktop, double-click its title to open it in a new window. The note open in the editor is highlighted in the panel.

## Profiles

A profile saves a whole view: format, search criteria, notebook, quick filters, which completed to-dos and notes show, sorting and date formats. Switching profiles switches all of it at once.

- Four switches show or hide completed to-dos due in the past, today, in the future, or with no date.
- **+ New profile…** starts from the view on screen, so saving the current view is just typing a name.
- An asterisk on the picker ("Work*") means the view has changed since the profile was picked. Pick the profile again to go back, or choose **Save view into Work** to keep the changes.
- A profile also sets the first day of the week and how many dots a calendar day shows before "+N".

## Notebooks and notes

Each row of the notebook dropdown has rename, move and delete buttons, and **+ New notebook…** sits at the bottom. Deleting moves the notebook to the trash.

**New note** and **New to-do** create the note in the notebook the panel is filtered to (asking first under "All notebooks") and open it in the editor. Two settings choose what a click and a right-click do: open in the editor, open in a new window, or open [Jot](#works-with-jot)'s quick form.

The notebook picker, used for creating and moving, has a filter box: type any part of a path, then use the arrow keys and Enter.

## Works with Whereabouts

[Whereabouts](https://github.com/pmslava/joplin-plugin-whereabouts) shows a notebook chip under the note title. With Cockpit installed, clicking the chip filters the panel to that notebook, and double-clicking it reveals the note in the panel. Neither plugin needs the other.

## Works with Jot

[Jot](https://github.com/pmslava/joplin-plugin-jot) is a quick-capture form for a title, text, notebook, tags and due date that saves without opening the note. With Jot installed, Cockpit uses it on desktop:

- A right-click on New note or New to-do opens Jot's form with the panel's notebook.
- **New to-do due <day>…** on a day heading opens it with that date (Jot 0.5.0 or later).
- **Quick edit…** in the row menu changes a note's title, type, notebook, tags and due date without opening it.
- Jot 0.6.0 or later can pin the notes it creates in Cockpit's Pinned section.

Without Jot, Cockpit says so once and creates notes the usual way. On mobile Cockpit does not call Jot.

## Overview notes

Give a profile a note's id and Cockpit keeps that note filled with the profile's list as Markdown, a heading per group and each to-do a linked checkbox, so the plan is readable in any Joplin client. The note is rewritten only when the list changes.

## Sync, and keeping up

The sync button in the header starts or cancels a sync; its tooltip (a long press on mobile) shows when the last one finished. Changes made anywhere in Joplin, and items a sync brings in, appear in the panel right away.

## Sync your settings between devices

Joplin syncs notes but not plugin settings, so Cockpit can keep its settings in a note. This is off by default.

To turn it on, open **Settings › Plugins › Cockpit** and type `Joplin Cockpit Plugin Settings` into **Settings note**:

- On the first device, Cockpit creates the note.
- On each other device, sync first, then type the same title. Cockpit connects to the note and adds any profile that device has which the note lacks.

Typed before the note has synced in, the title makes a second note; Cockpit warns you when it finds two. Pasting the field's full text from the first device, the name with the id, avoids that.

What syncs: profiles, the theme and colours, custom CSS, the completed-to-do style, the day start time, excluded notebooks, and the inline-tag patterns and colours. Everything else stays per device.

The last device to write wins, deletions included. Cockpit never writes the note while it is open in the editor. The note holds JSON, so do not edit it by hand. To stop syncing, empty the setting.

## Appearance

The panel follows Joplin's theme by default. It can also be set to Light, Dark, Solarized Light, Solarized Dark, Nord, Aritim Dark or OLED Dark, or to Custom with six colour fields.

![The same list under two themes](docs/images/themes.png)

*Match Joplin on the left, Nord on the right.*

A completed to-do can be greyed out, struck through, both or neither. The font size follows Joplin's unless you set one. On desktop, **Tools › Cockpit › Set Panel CSS** adds your own CSS.

## Settings

All in **Settings › Plugins › Cockpit**:

- **Panel refresh interval**: 60 seconds by default on desktop, longer on mobile.
- **Day start time**: the time a to-do gets when dropped on a day; 09:00 by default.
- **Excluded notebooks**: see [Search and filtering](#search-and-filtering).
- **Settings note**: see [Sync your settings](#sync-your-settings-between-devices).
- **Theme, completed-to-do style, font size, circle size and custom colours**: see [Appearance](#appearance).
- **Show the Cockpit button in the note toolbar**: the panel can also be toggled from Tools › Cockpit or with **Ctrl+Shift+H**. Applies after a restart.
- **Hide the due date next to the bell in the note title bar**: shows it on hover instead, leaving room for the title. Desktop; applies after a restart.
- **Open Cockpit's date picker when the alarm bell is clicked**: desktop and the Markdown editor; applies after a restart.
- **New note and New to-do: click** and **right-click**: the editor, a new window or Jot. Desktop.
- **New to-do: due on the selected day**: see [Due dates](#due-dates).
- **Inline tags**, with its patterns and colours: see [Inline tags](#inline-tags).
- **Pinning a note**: Cockpit's Pinned section, Note Tabs, or both.

## On Android

On Android Cockpit is a tab in Joplin's plugin panel. Its pickers and the profile editor open inside the panel as touch overlays. A half-second press on a row, a heading or a circle opens the menu a right-click opens on desktop. Keep holding and move up or down to drag the row to another day or position.

Desktop only: multi-select and batch actions, opening in a new window, the create buttons' right-click and Quick edit…, custom panel CSS, the toolbar button and its shortcut, and the jump to an inline tag's line.

## Commands for other plugins

Cockpit registers three commands for other plugins or the command palette. None of them throws, and an id that no longer exists is ignored.

| Command | Argument | What it does |
| --- | --- | --- |
| `cockpit.filterByNotebook` | a notebook id, or `""` to clear | Filters the panel to that notebook, as the dropdown does. Desktop and mobile. |
| `cockpit.revealNote` | a note id | Shows the panel and scrolls to the note, switching notebook or adding it as a "Revealed" row when the profile cannot list it. Desktop only. |
| `cockpit.pinNotes` | an array of note ids, or one id | Pins the notes in Cockpit's Pinned section and returns `{ pinned }`. Desktop and mobile. |

## Build from source

```
npm install
npm run dist
```

The build writes `publish/io.github.pmslava.cockpit.jpl`.

## Upgrading from earlier versions

On desktop, profiles and custom CSS from earlier versions, including those from when Cockpit was published as Agenda, are imported once into the plugin settings. The originals are left untouched.

## Support

If this plugin is useful to you, support the work: [GitHub Sponsors](https://github.com/sponsors/pmslava) for monthly or one-time sponsorship, or [Ko-fi](https://ko-fi.com/pmslava) for a one-off tip by PayPal or card without an account. All options: [pmslava.com/support](https://pmslava.com/support/).

## Credits

Cockpit began as a fork of [Agenda](https://github.com/TheScriptingGuy/Joplin-Agenda-Plugin) by BeatLink and TheScriptingGuy (MIT); the profile system and overview notes trace back to their work. The idea of one live view of all your scattered work came from the [Inline Tag Navigator](https://github.com/alondmnt/joplin-plugin-tag-navigator) plugin by alondmnt. Cockpit's inline tag support takes its syntax, default patterns and colours, and the rule for which indented lines are code from Inline Tag Navigator by Alon Diament (MIT); the code ported from it carries its copyright notice.

## License

MIT. See [LICENSE](LICENSE).
