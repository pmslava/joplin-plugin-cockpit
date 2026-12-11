/** README ******************************************************************************************************************************************
 *  This file contains the base format abstract class that forms the basis of the customizable formatting system. All custom formats must implement *
 *  this class                                                                                                                                      *
 ***************************************************************************************************************************************************/

/** Imports ****************************************************************************************************************************************/
import joplin from "api";
import { checkboxCategoryShown, getTodos, getNotes, getExcludedNotebookIdSet, getNotebookMap, knownCheckboxCounts, notebookWithDescendants, searchOutsideFilters, searchExcludedNotebooks, viewCriteria } from "./joplin";
import { viewKeyFor } from "./optimistic";
import { countGroupingPass } from "./instrument";
import { inlineIndex, inlineIndexGeneration, inlineSyntax } from "./inlineTagIndex";
import { escapeHtml, dropTargetAttributes, headingContextAttributes, isDayKey, daySelectAttribute } from "./html";
import {
    CalendarViewState,
    addDays,
    addMonths,
    buildMonthGrid,
    buildWeek,
    dayState,
    fromISODate,
    groupTodosByDate,
    renderNavigation,
    renderUndated,
    toISODate,
    weekdayLabels,
} from "./calendar";
// The pure interval-horizon math (window.CockpitHorizons is unused in this bundle; the require pulls the same UMD file
// the Node harness unit-tests, so the panel's grouping and the tests share one implementation). Webpack bundles it in.
const { horizonPlan, horizonOf, kindOf, dropDateFor, dropEndDateFor } = require("./horizons");
// The pure rules of the notes on dates (2.11): which days a note is drawn on and how a list's groups take them in. Bundled the same way, from the
// same UMD file the harness unit-tests.
const { noteSlots, slotsByDay, mergeGroups, placeRows } = require("./noteSlots");
// The inline-tag rules (2.12): whether a stored line answers the typed filter (matchLine), and the filter's cache-key spelling (filterKey).
const InlineTagRules = require("./inlineTags");
// The inline-tag lines of the list (2.12): which lines the view draws, on which days, under which row. Bundled from the same UMD file the harness
// unit-tests, as noteSlots.js is.
const InlineLines = require("./inlineLines");

export { escapeHtml } from "./html";

/** TODO_SECTION_BATCH (2.7.1) **********************************************************************************************************************
 * How many to-do rows one group of the panel draws before its "show more" footer, and how many more each click on that footer adds. Drawing is the *
 * last thing a large collection can hang Joplin with once the data is cheap (2.7's note store): measured on 20,000 notes + 1,000 to-dos in         *
 * e2e/perf-large-vault.spec.ts, 21,000 rows drawn took 21.7 s to paint with 55 s of main-window lag over two and a half minutes, while 2,000 rows  *
 * painted in 8.5 s with under 2 s of lag. The Notes section has been capped at 1,000 rows since 2.6.3 (NOTES_BATCH in panel.ts); the to-do side    *
 * had no cap at all, so a profile showing thousands of to-dos drew every one of them. 2.7.1 caps it at the same size, per group, instead of the    *
 * virtualised list (docs/BRIEF-2.8-virtualised-list.md, shelved by the owner's decision).                                                              *
 *                                                                                                                                                  *
 * A DRAWING cap only. The fetch still returns every to-do (the store answers the whole set cheaply, and a filtered to-do search still pages to its *
 * end, since the search is the one route that understands the query); the cap applies where the rows are drawn, per group, keeping each group's    *
 * first rows in its own order. The overview notes (outputFormat 'markdown') are never capped: a note is not drawn. The host keeps a per-session    *
 * limit per group key (todoSectionLimits in panel.ts); a group with no entry draws this many.                                                      *
 ***************************************************************************************************************************************************/
export const TODO_SECTION_BATCH = 1000

/** TODO_DRAW_BUDGET (2.7.1) ************************************************************************************************************************
 * How many to-do rows one render draws in all, beneath the per-group cap. The cap alone bounds each group, not their sum: the perf run with 20,000 *
 * notes and 10,000 to-dos on the interval view (perf-template-20000-t10000) drew Overdue, This Month, This Year and No Due Date at 1,000 each plus *
 * 1,000 notes, 5,112 rows, and missed every target - first paint 27.4 s, 9.65 s of main-window lag over 150 s, two stalls with a 1.27 s gap. A     *
 * scratch build at 250 per group drew 2,112 rows: first paint 23.8 s, 3.85 s of lag, no stall, the longest gap 0.53 s. With this budget the rerun  *
 * drew 2,712 rows (400 in each of Overdue, This Month, This Year and No Due Date, 112 in This Week, 1,000 notes): first paint 19.2 s, 3.58 s of    *
 * lag, no stall.                                                                                                                                   *
 *                                                                                                                                                  *
 * TWO SHAPES, because groups come in two kinds. A handful of horizons (the interval view's eight at most, the month's selected day and its undated *
 * section) each deserve a share: up to TODO_DRAW_BUDGET / TODO_DRAW_FLOOR (20) non-empty groups, when the groups would draw more than the budget   *
 * between them, each draws floor(budget / groups) - never under TODO_DRAW_FLOOR, since there are at most 20 - never over its own limit, and says   *
 * so in its own footer. A long chronological run of days (the date view over a year of to-dos) reads best cut at a point: past 20 groups, the      *
 * groups are drawn in order, whole up to their own limits, until the next one would take the count past the budget, and every group from there on  *
 * is left out under one trailing footer, "N more to-dos in M later groups.", whose "show more" raises the panel's budget by one budget for the     *
 * session. So without a "show more", the rows of one render's to-do groups never pass the budget, in every format: every group of the list         *
 * formats, the month's selected day and the calendars' undated sections; the week planner's seven day columns are cards bounded by their day and   *
 * drawn whole, outside it.                                                                                                                         *
 *                                                                                                                                                  *
 * A group the user widened with "show more" draws what they asked for. Against the budget it counts at one batch, as every group does whether      *
 * widened or not, so a click moves neither the sum nor the share nor the order shape's cut, and widening one group never shrinks or grows another. *
 * The Notes section has its own cap and plays no part in this.                                                                                     *
 ***************************************************************************************************************************************************/
export const TODO_DRAW_BUDGET = 2000
// The smallest share a group is given; with it, the most groups the equal share is for (TODO_DRAW_BUDGET / TODO_DRAW_FLOOR, 20).
const TODO_DRAW_FLOOR = 100

/** sameItems ***************************************************************************************************************************************
 * Whether two lists hold the very same items in the same order - the test memoLayout keeps its layouts by, so one render groups its list once.     *
 ***************************************************************************************************************************************************/
function sameItems(first, second){
    if (!first || !second || first.length !== second.length) return false
    for (var index = 0; index < first.length; index++){
        if (first[index] !== second[index]) return false
    }
    return true
}

/** formatCount *************************************************************************************************************************************
 * 1000 as "1,000". Written out rather than left to toLocaleString, so the footer reads the same on every device whatever its locale.               *
 ***************************************************************************************************************************************************/
function formatCount(value){
    return String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ",")
}

/** Quick filters (2.10) ****************************************************************************************************************************
 * The header's four one-press filters (panel.ts holds them, applied from the profile), as the view state carries them: { completedTodos,           *
 * openCheckboxes, doneCheckboxes, noCheckboxes }, each true while its button is pressed. The overview notes carry none (null): they are drawn from *
 * the profile alone.                                                                                                                               *
 *                                                                                                                                                  *
 * completedSwitches is the ONE place the completed-to-do narrowing reads its four period switches from - fetchTodos, narrowTodos and the           *
 * optimistic layer's noteMatchesView in panel.ts - never the raw profile. With the completed button released all four are off; pressed, they are   *
 * the profile's own, or all four on when the profile has none on (the button is drawn pressed when any is, so pressing it on such a profile means  *
 * "show them"). Without quick filters (the overview notes) they are the profile's own.                                                             *
 *                                                                                                                                                  *
 * checkboxFilterActive says whether any of the three checkbox buttons is released. Every item is in exactly one of the three categories, so with   *
 * all three pressed nothing is filtered, no body is read for the filter, and the render takes exactly the path it took before 2.10.                *
 ***************************************************************************************************************************************************/
export function completedSwitches(profile, quickFilters?){
    var own = { past: !!profile.showCompletedPast, today: !!profile.showCompletedToday, future: !!profile.showCompletedFuture, nodue: !!profile.showCompletedNoDue }
    if (!quickFilters) return own
    if (!quickFilters.completedTodos) return { past: false, today: false, future: false, nodue: false }
    if (own.past || own.today || own.future || own.nodue) return own
    return { past: true, today: true, future: true, nodue: true }
}

export function checkboxFilterActive(quickFilters){
    return !!quickFilters && !(quickFilters.openCheckboxes && quickFilters.doneCheckboxes && quickFilters.noCheckboxes)
}

/** checkboxFilterShowsNothing / scanOptions (2.10) *************************************************************************************************
 * checkboxFilterShowsNothing: all three checkbox buttons released. No item is in none of the three categories, so the view is empty whatever the   *
 * bodies say, and nothing is read for it: the sections still run their query (the overlay's two merges must see both lists, see finalizeOverlay in *
 * optimistic.ts), but as an ordinary render rather than a scan, with every row skipped, and they draw nothing and leave nothing unread.            *
 *                                                                                                                                                  *
 * scanOptions: what a section hands getTodos / getNotes about the scan - whether this render runs one (a checkbox filter released that can show    *
 * something), the check that stops its reads between chunks once a newer render has superseded it (scanIsCurrent in panel.ts, in the view state),  *
 * and the render's pass (scanPass, likewise), whose one time budget both sections read under (checkboxScanPassMs in joplin.ts). Without a checkbox *
 * filter all three are off and the reads are the ones they were before 2.10.                                                                       *
 ***************************************************************************************************************************************************/
export function checkboxFilterShowsNothing(quickFilters){
    return !!quickFilters && !quickFilters.openCheckboxes && !quickFilters.doneCheckboxes && !quickFilters.noCheckboxes
}

function scanOptions(viewState, quickFilters){
    var scan = checkboxFilterActive(quickFilters) && !checkboxFilterShowsNothing(quickFilters)
    return {
        scan: scan,
        scanIsCurrent: scan && viewState && typeof viewState.scanIsCurrent === "function" ? viewState.scanIsCurrent : null,
        scanPass: scan && viewState && viewState.scanPass ? viewState.scanPass : null,
    }
}

// The skip list of a render that can show nothing: every row.
function everyRowId(items){
    return new Set(items.map(item => item.id))
}

/** judgeCheckboxRows (2.10) ************************************************************************************************************************
 * The checkbox filter itself, applied to a narrowed list once its counts are attached and before any drawing cap: the rows whose category is       *
 * shown, and how many rows are UNREAD - never counted, so they cannot be judged. An unread row is left out of the paint and counted, and the scan  *
 * reads it (see continueCheckboxScan in panel.ts). The counts are taken from the ring cache rather than from the row, so a row served from a       *
 * result cached before its body was read is judged - and its ring drawn - by what is known now.                                                    *
 ***************************************************************************************************************************************************/
function judgeCheckboxRows(items, quickFilters){
    var shown = []
    var unread = 0
    var unreadIds = []
    for (var item of items){
        var known = knownCheckboxCounts(item.id)
        if (!known){
            unread++
            unreadIds.push(item.id)
            continue
        }
        item.checkboxDone = known.done
        item.checkboxTotal = known.total
        if (checkboxCategoryShown(quickFilters, known)) shown.push(item)
    }
    return { shown: shown, unread: unread, unreadIds: unreadIds }
}

// What a section reports to the render that asked it (viewState.checkboxScan, set by panel.ts while a checkbox filter is released). Each id once
// per render (2.12): the carriers' read of an inline view and the Notes section read the same notes, and a note unread in both is one note.
const unreadReported = new WeakMap()

function reportUnread(viewState, unreadIds){
    var scan = viewState ? viewState.checkboxScan : null
    if (!scan) return
    if (!unreadReported.has(scan)) unreadReported.set(scan, new Set())
    var seen = unreadReported.get(scan)
    for (var id of unreadIds){
        if (seen.has(id)) continue
        seen.add(id)
        scan.unread++
    }
}

/** renderCheckboxScanLine (2.10) *******************************************************************************************************************
 * The status line drawn above the list while a scan has rows left to read, in the footers' shape (p.notes-more-message), counted with formatCount. *
 ***************************************************************************************************************************************************/
export function renderCheckboxScanLine(unread){
    return `<p class="notes-more-message" id="checkboxScan">Reading the checkboxes inside ${formatCount(unread)} note${unread === 1 ? "" : "s"}…</p>`
}

/** Inline-tag narrowing (2.12) *********************************************************************************************************************
 * A typed inline filter (viewState.inlineFilter, parseQuery's `filter`, panel.ts) narrows the list to the notes and to-dos with a line it accepts,  *
 * as tag: narrows to the tagged ones (brief section 6, decision 2). The lines are the index's (core/inlineTagIndex.ts); a note it has not read    *
 * yet holds none, so it is left out until it has been - and the panel says so while reads are pending (renderInlineTagScanLine).                   *
 *                                                                                                                                                  *
 * THE VIEW (inlineViewFor) is what decides which lines are visible, for the List round's rule in inlineLines.js (occurrencesOf): the typed filter, *
 * whether the header button "Dated inline tag lines" is pressed (viewState.inlineDated, brief section 8), the completed switches the view narrows  *
 * its to-dos by (completedSwitches - a ticked line follows them, decision 6) and the local day. null when the view uses no inline data at all - no *
 * filter and the button released, or the overview markdown - and then nothing below draws, narrows or reads anything.                             *
 *                                                                                                                                                  *
 * inlineLinesMatching is THE ONE predicate: the lines of a note this view draws. The narrowing here, the id set of the Notes section's store read, *
 * the carriers' read and the panel's noteMatchesView all ask it, so "a row stays" and "a row has lines" can never disagree. narrowToInlineMatches *
 * hands back the very same array when no filter is typed, so a view without one is the list it was - the button adds lines and carriers to the    *
 * ordinary list, it never takes a row away. inlineMatchingNoteIds is the ids of every note with such a line, for the store read that finds a match *
 * past the newest notesLimit.                                                                                                                      *
 ***************************************************************************************************************************************************/
export function inlineViewFor(profile, viewState){
    if (!viewState) return null
    var filter = viewState.inlineFilter || null
    var dated = !!viewState.inlineDated
    if (!filter && !dated) return null
    return { filter: filter, dated: dated, switches: completedSwitches(profile, viewState.quickFilters || null), today: toISODate(new Date()) }
}

export function inlineLinesMatching(id, view){
    if (!view) return []
    return InlineLines.visibleLines(inlineIndex().linesOf(id), view)
}

export function narrowToInlineMatches(items, view){
    if (!view || !view.filter) return items
    return items.filter(item => inlineLinesMatching(item.id, view).length > 0)
}

export function inlineMatchingNoteIds(view){
    return inlineIndex().idsWithLines().filter(id => inlineLinesMatching(id, view).length > 0)
}

// The Notes section's store read by those ids (getNotes' opts.inlineIds): the set, and a key naming the filter and the index generation it was
// taken at, so a cached read is never served once the lines have changed. null without a filter, which leaves the read as it was. The key goes on
// with the rest of the view (inlineViewKey): the completed switches and the day decide which ticked and which box-less lines count.
function inlineIdsFor(filter, view){
    if (!filter) return null
    return { key: `${InlineTagRules.filterKey(filter)}|g${inlineIndexGeneration()}` + inlineViewKey(view), ids: new Set(inlineMatchingNoteIds(view)) }
}

// The rest of the view, as a cache-key component: the button, the four completed switches and the day.
function inlineViewKey(view){
    if (!view) return ""
    var switches = view.switches || {}
    return `|d${view.dated ? 1 : 0}|s${["past", "today", "future", "nodue"].map(name => switches[name] ? 1 : 0).join("")}|t${view.today}`
}

/** renderInlineTagScanLine (2.12) ******************************************************************************************************************
 * The status line drawn above the list while the inline-tag index still has notes to read under a view that draws from it, in the checkbox scan    *
 * line's shape.                                                                                                                                    *
 ***************************************************************************************************************************************************/
export function renderInlineTagScanLine(pending){
    return `<p class="notes-more-message" id="inlineTagScan">Reading inline tags in ${formatCount(pending)} note${pending === 1 ? "" : "s"}…</p>`
}

/** Inline-tag lines, drawn (2.12, brief section 7) *************************************************************************************************
 * The markup of the lines under a row: one block per host row, a sibling right after it, holding one line each. Nothing in it carries a .todo      *
 * class, a data-todo-id or a data-note-id - the block names its note in data-line-note - so the list's machinery that keys off those (selection,  *
 * the drag, the between-row drop, the long press, the touch row index, markPinnedRows, the reveal flash, renderedRowIsListed) never sees a line.   *
 * A line is its text with the tags as chips (segments in inlineTags.js, by the very rules the index kept them by, the stored tags passed so a tag  *
 * inside a comment opened on an earlier line stays plain), and the box when the line has one: a click on the line opens the note at it, a click   *
 * on the box sets it (onInlineLineClicked / onInlineLineChecked in panelWebview.js). The box's own click stops there, so ticking never also opens.  *
 * The full text rides as a hover title on desktop (the text is clamped to three lines); mobile has no hover and gets none.                         *
 *                                                                                                                                                  *
 * THE TWO CAPS. A row draws at most INLINE_LINES_PER_ROW lines ("…and N more lines" under them), and one render at most INLINE_LINES_PER_RENDER    *
 * lines in all - counted in the budget object the panel hands every drawer of one render (viewState.inlineDraw), so the list and the Notes        *
 * section share it - after which the panel says so once at the end (renderInlineLinesCapFooter). Lines are not rows: the to-do draw budget never   *
 * counts them.                                                                                                                                     *
 ***************************************************************************************************************************************************/
export const INLINE_LINES_PER_ROW = 50
export const INLINE_LINES_PER_RENDER = 1500

export function renderInlineLinesHtml(noteId, lines, options?){
    if (!lines || !lines.length) return ""
    var mobile = !!(options && options.mobile)
    var budget = options && options.budget ? options.budget : null
    var room = Math.min(lines.length, INLINE_LINES_PER_ROW)
    if (budget){
        var allowed = Math.max(0, Math.min(room, budget.left))
        budget.cut += room - allowed
        budget.left -= allowed
        room = allowed
    }
    if (!room) return ""
    var syntax = inlineSyntax()
    // The note's whole list as the placement read it (options.noteLines), for each drawn line's twins (twinOf): what a tick or a click carries back
    // with the line's text. A line that is not in that list was not placed from it, and gets no tick or click data at all: twins counted on
    // another read of the note could name another line.
    var noteLines = options && options.noteLines ? options.noteLines : inlineIndex().linesOf(noteId)
    var drawn = lines.slice(0, room).map(line => renderInlineLineHtml(noteId, line, syntax, mobile, noteLines.indexOf(line) >= 0 ? InlineLines.twinOf(noteLines, line) : null)).join("")
    var rest = lines.length - Math.min(lines.length, INLINE_LINES_PER_ROW)
    var more = rest > 0 ? `
                    <p class="inline-lines-more">…and ${formatCount(rest)} more line${rest === 1 ? "" : "s"}</p>` : ""
    return `
                <div class="inline-lines" data-line-note="${noteId}">${drawn}${more}
                </div>
            `
}

// WHAT THE LIST DREW rides on the line (data-text, data-rank, data-count): the text exactly as the index held it - an attribute, so the browser
// hands back the very string, entities decoded, never the chips' textContent - and its twins, so a tick or a click names the line the user saw,
// not whatever sits at its number once the note has changed (onInlineLineChecked / onInlineLineClicked in panelWebview.js).
function renderInlineLineHtml(noteId, line, syntax, mobile, twin){
    var done = line.box === 1
    var title = mobile ? "" : ` title="${escapeHtml(line.text)}"`
    // Every line starts with a marker in the box's column, so lines under one row read as items, not as one text: the box when the line has one,
    // otherwise a small dim dot - decoration only, a click on it is a click on the line.
    var box = line.box === 0 || line.box === 1
        ? `
                        <input type="checkbox" class="inline-line-box"${done ? " checked" : ""} onclick="event.stopPropagation()" onchange="onInlineLineChecked('${noteId}', ${line.n}, this.checked, this)">`
        : `
                        <span class="inline-line-dot" aria-hidden="true"></span>`
    var text = InlineTagRules.segments(line.text, syntax, line.tags)
        .map(piece => piece.kind ? `<span class="cockpit-itag cockpit-itag--${piece.kind}">${escapeHtml(piece.text)}</span>` : escapeHtml(piece.text))
        .join("")
    return `
                    <div class="inline-line${done ? " -done" : ""}" data-line="${line.n}"${drawnData(line, twin)} onclick="onInlineLineClicked(event, '${noteId}', ${line.n})"${title}>${box}
                        <span class="inline-line-text">${text}</span>
                    </div>`
}

// The data a line's tick and click carry: its text, its twins and, when it has any, the twins' line numbers (data-twins="4,8"). Nothing for a line
// whose twins could not be counted on the read it was placed from; the webview then posts nothing for it.
function drawnData(line, twin){
    if (!twin) return ""
    var twins = twin.count > 1 ? ` data-twins="${twin.lines.join(",")}"` : ""
    return ` data-text="${escapeHtml(line.text)}" data-rank="${twin.rank}" data-count="${twin.count}"${twins}`
}

// The footer of a render whose lines passed INLINE_LINES_PER_RENDER: drawn once, after the list and the Notes section.
export function renderInlineLinesCapFooter(){
    return `<p class="notes-more-message" id="inlineLinesCap">Showing the first ${formatCount(INLINE_LINES_PER_RENDER)} tagged lines. Narrow the search to see the rest.</p>`
}

// The last millisecond of a local day: the pseudo-due a carrier stands on, so a day before today falls under Overdue and today under Today.
function endOfDayMs(day){
    var date = fromISODate(day)
    return new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1).getTime() - 1
}

/** renderTodoCapFooter (2.7.1) *********************************************************************************************************************
 * The footer a capped to-do group draws after its last drawn row: the Notes section's footer in shape and classes (p.notes-more-message with a     *
 * button.notes-more-button), so it is styled by the rules that already exist and nothing new is. The button carries the group's key in a data      *
 * attribute rather than inside the inline handler's string, so a key never has to be escaped into JavaScript; the webview posts it back as         *
 * showMoreTodos, and the host widens that group alone.                                                                                             *
 ***************************************************************************************************************************************************/
function renderLaterGroupsFooter(later){
    var todos = `${formatCount(later.todos)} more to-do${later.todos === 1 ? "" : "s"}`
    var groups = `${formatCount(later.groups)} later group${later.groups === 1 ? "" : "s"}`
    return `
                <p class="notes-more-message">${todos} in ${groups}.
                    <button type="button" class="notes-more-button" onclick="onShowMoreTodoGroupsClicked()">show more</button></p>
            `
}

function renderTodoCapFooter(groupKey, shown, total){
    return `
                <p class="notes-more-message">Showing the first ${formatCount(shown)} of ${formatCount(total)} to-dos in this group.
                    <button type="button" class="notes-more-button" data-todo-group="${escapeHtml(groupKey)}" onclick="onShowMoreTodosClicked(this.dataset.todoGroup)">show more</button></p>
            `
}

/** renderTodoRowHtml *******************************************************************************************************************************
 * The markup for a single to-do row: a progress-ringed checkbox that completes it, a title link that opens it, and its notebook pill. Shared by      *
 * BaseFormat.renderTodoRow (the normal list) and renderOutsideResultsSection (the read-only peek), so both stay identical in look and behaviour.     *
 * options.mobile drops the desktop-only hover action hints (mobile has long-press flows and no hover). options.draggable === false suppresses the     *
 * draggable attribute, the drag start/end handlers AND the selection onmousedown, which is how the peek's rows are kept from being drag-reschedule    *
 * sources: selection is desktop module state that survives re-renders and exists only to power dragging/bulk actions the read-only peek cannot use,   *
 * so a peek row that entered it would otherwise persist and be swept into a later multi-row drag of an ordinary row. Every ordinary row passes         *
 * draggable:true and is byte-for-byte what renderTodoRow emitted before this was extracted.                                                           *
 *                                                                                                                                                     *
 * options.nativeDrag === false suppresses the draggable attribute and the two drag handlers AND NOTHING ELSE - the selection onmousedown stays, which  *
 * is the whole difference between it and draggable:false. It is what an ORDINARY MOBILE ROW passes, and the third device round is why. Android's        *
 * WebView starts a native HTML5 drag from a long press on a draggable element: it fires dragstart (the desktop handler runs, the row is selected and   *
 * a translucent copy of it follows the finger as the platform's drag image) and then CANCELS the touch sequence, so the panel's own 500ms long-press   *
 * timer never fires - no context menu, no armed touch drag, and a heading drop that "works" only because the native drag found the heading's inline    *
 * ondrop. A row that carries no draggable attribute cannot start one, so the touch gesture gets the finger it was designed around. This repo believed  *
 * the opposite ("Android fires no HTML5 drag from a touch") until the device screenshots showed the drag image; MOBILE.md 7 records that.              *
 ***************************************************************************************************************************************************/
export function renderTodoRowHtml(todo, label, options?){
    var mobile = !!(options && options.mobile)
    var draggable = !options || options.draggable !== false
    // Two independent switches, and only the first one touches selection: draggable:false is the peek's row (no drag,
    // no selection), nativeDrag:false is an ordinary mobile row (no HTML5 drag, selection exactly as on desktop).
    var nativeDrag = draggable && !(options && options.nativeDrag === false)
    var checkedString = todo.todo_completed ? "checked" : ""
    var checkboxHints = mobile ? "" : "&#10;Left click to tick/untick&#10;Right click to change due"
    var titleHint = mobile ? "" : ` title="Left click to show&#10;Right click to options&#10;Double click to new window"`
    var notebookHints = mobile ? "" : "&#10;Left click to filter by this&#10;Right click to move"
    var notebookString = todo.notebookTitle
        ? `<span class="todo-notebook" data-notebook-id="${escapeHtml(todo.parent_id)}" title="${escapeHtml(todo.notebookPath)}${notebookHints}">${escapeHtml(todo.notebookTitle)}</span>`
        : ""
    // The ring around the checkbox shows how many of the checkboxes inside the note are ticked.
    // It is display only: filling it does not complete the to-do, and completing the to-do does
    // not fill it.
    var total = Number(todo.checkboxTotal) || 0
    var percent = total ? Math.round((Number(todo.checkboxDone) || 0) / total * 100) : 0
    var progressTitle = total ? `${todo.checkboxDone}/${total} checkboxes done` : "No checkboxes inside"
    var draggableAttr = nativeDrag ? ` draggable="true"` : ""
    var dragHandlers = nativeDrag
        ? `
                    ondragstart="onTodoDragStart(event, '${todo.id}')"
                    ondragend="onTodoDragEnd(event)"`
        : ""
    // Selection is suppressed on non-draggable (peek) rows: it only powers dragging/bulk actions they cannot
    // use, and being persisted desktop state it would otherwise leak a clicked peek row into a later drag.
    var selectHandler = draggable ? `
                    onmousedown="onTodoRowMouseDown(event, '${todo.id}')"` : ""
    return `
                <div class="todo${todo.todo_completed ? " -completed" : ""}" data-todo-id="${todo.id}"${draggableAttr}${selectHandler}
                    onclick="onTodoRowClicked(event, '${todo.id}')"
                    ondblclick="onRowDoubleClicked(event, '${todo.id}')"
                    oncontextmenu="onTodoContextMenu(event, '${todo.id}')"${dragHandlers}>
                    <input type="checkbox" class="todo-checkbox${total ? "" : " -plain"}" style="--percent: ${percent};" title="${escapeHtml(progressTitle)}${checkboxHints}"
                        onchange="onTodoChecked('${todo.id}', this.checked)" ${checkedString}>
                    <a class="todo-title"${titleHint}>${escapeHtml(label)}</a>
                    ${notebookString}
                </div>
            `
}

/** renderNoteRowHtml *******************************************************************************************************************************
 * The markup for a single regular-note row: a display-only progress circle (a note has no due date and cannot be ticked), a title link that opens it, *
 * and its notebook pill. Shared by renderNotesSection (the panel's Notes group) and renderOutsideResultsSection (the read-only peek, for the items      *
 * that are notes rather than to-dos), so a note looks and behaves the same wherever it appears. options.mobile drops the desktop-only hover action      *
 * hints. options.selectable === false suppresses the selection onmousedown, exactly as renderTodoRowHtml's draggable:false does for the peek's rows:     *
 * pickedNoteID is persisted desktop state that only powers selection highlighting/bulk actions a read-only peek row cannot use, so a peek row is kept    *
 * out of it. Every ordinary Notes-section row passes selectable:true and is byte-for-byte what renderNotesSection emitted before this was extracted.     *
 ***************************************************************************************************************************************************/
/** carrierTodoCircleHtml (2.12) ********************************************************************************************************************
 * The circle of a TO-DO's carrier row: the to-do's own tick circle, the very element renderTodoRowHtml draws (input.todo-checkbox: the ring, the  *
 * checked state, the pointer, the three-line tooltip on desktop, onTodoChecked on a change), so a left click ticks the to-do and a right click     *
 * opens its due date, as on every other row of that to-do. The owner, on the first build that drew a carrier's circle as a note's dead ring: "It   *
 * is impossible now to press left or right in the todo circle." The row around it stays a note row (data-note-id, -carrier, data-is-todo, never  *
 * draggable), so no drag rule changes; onNoteRowClicked and onNoteContextMenu route the circle as onTodoRowClicked and onTodoContextMenu do.     *
 ***************************************************************************************************************************************************/
function carrierTodoCircleHtml(todo, mobile){
    var checkedString = todo.todo_completed ? "checked" : ""
    var checkboxHints = mobile ? "" : "&#10;Left click to tick/untick&#10;Right click to change due"
    var total = Number(todo.checkboxTotal) || 0
    var percent = total ? Math.round((Number(todo.checkboxDone) || 0) / total * 100) : 0
    var progressTitle = total ? `${todo.checkboxDone}/${total} checkboxes done` : "No checkboxes inside"
    return `<input type="checkbox" class="todo-checkbox${total ? "" : " -plain"}" style="--percent: ${percent};" title="${escapeHtml(progressTitle)}${checkboxHints}"
                    onchange="onTodoChecked('${todo.id}', this.checked)" ${checkedString}>`
}

export function renderNoteRowHtml(note, options?){
    var mobile = !!(options && options.mobile)
    var selectable = !options || options.selectable !== false
    // A carrier (2.12): the row a note or a to-do gets in a group only so its inline-tag lines have somewhere to hang. -carrier says so to the CSS,
    // and a to-do's carrier says it is a to-do (data-is-todo), so its context menu is the to-do's. Neither is written for any other row.
    var carrier = options && options.carrier ? " -carrier" : ""
    var isTodo = options && options.carrier && options.isTodo ? ` data-is-todo="1"` : ""
    // A to-do's carrier has the to-do's tick circle and, completed, the to-do's completed look (carrierTodoCircleHtml).
    var todoCarrier = !!(options && options.carrier && options.isTodo)
    var completed = todoCarrier && note.todo_completed ? " -completed" : ""
    var titleHint = mobile ? "" : ` title="Left click to show&#10;Right click to options&#10;Double click to new window"`
    var notebookHints = mobile ? "" : "&#10;Left click to filter by this&#10;Right click to move"
    var notebookString = note.notebookTitle
        ? `<span class="todo-notebook" data-notebook-id="${escapeHtml(note.parent_id)}" title="${escapeHtml(note.notebookPath)}${notebookHints}">${escapeHtml(note.notebookTitle)}</span>`
        : ""
    var total = Number(note.checkboxTotal) || 0
    var percent = total ? Math.round((Number(note.checkboxDone) || 0) / total * 100) : 0
    var progressTitle = total ? `${note.checkboxDone}/${total} checkboxes done` : "No checkboxes inside"
    var selectHandler = selectable ? `
                onmousedown="onNoteRowMouseDown(event, '${note.id}')"` : ""
    return `
            <div class="todo -note${carrier}${completed}" data-note-id="${note.id}"${isTodo}${selectHandler}
                onclick="onNoteRowClicked(event, '${note.id}')"
                ondblclick="onRowDoubleClicked(event, '${note.id}')"
                oncontextmenu="onNoteContextMenu(event, '${note.id}')">
                ${todoCarrier ? carrierTodoCircleHtml(note, mobile) : `<span class="note-progress${total ? "" : " -empty"}" style="--percent: ${percent};" title="${escapeHtml(progressTitle)}"></span>`}
                <a class="todo-title"${titleHint}>${escapeHtml(note.title)}</a>
                ${notebookString}
            </div>
        `
}

/** BaseFormat **************************************************************************************************************************************
 * This is the abstract class that all other formats must inherit from.                                                                             *
 ***************************************************************************************************************************************************/
abstract class BaseFormat {

    /** constructor *********************************************************************************************************************************
     * This constructor takes and stores the profile that contains customizations as well as the output format, whether it be "html" or "markdown"  *
     ***********************************************************************************************************************************************/
    constructor(profile, outputFormat, viewState?) {
        this.profile = profile
        this.outputFormat = outputFormat
        this.viewState = viewState
    }

    /** viewState ***********************************************************************************************************************************
     * Which part of the calendar is on screen. Only the calendar formats use it, and only when rendering HTML.                                     *
     ***********************************************************************************************************************************************/
    protected viewState: CalendarViewState = null

    /** profile *************************************************************************************************************************************
     * This stores the current profile data used to customize the formatting of the todos                                                           *
     ***********************************************************************************************************************************************/
    protected profile = null

    /** lastFetchedTodos ****************************************************************************************************************************
     * The to-dos the most recent fetchTodos produced, i.e. after every profile / notebook / search filter has been applied. Every renderHtml path  *
     * (the grouped list and both calendar views) runs fetchTodos exactly once, so this always reflects what the panel just rendered. It is recorded *
     * only so the panel can tell, without re-running the query, whether the filtered view came out empty - the trigger for the outside-results peek.*
     ***********************************************************************************************************************************************/
    private lastFetchedTodos: any[] = []

    /** getRenderedTodoCount ************************************************************************************************************************
     * How many to-dos the last renderHtml produced (after all filtering). The panel reads this straight after renderHtml to decide, together with   *
     * the notes section, whether the fully-filtered view is empty.                                                                                  *
     ***********************************************************************************************************************************************/
    public getRenderedTodoCount(){
        return this.lastFetchedTodos ? this.lastFetchedTodos.length : 0
    }

    /** outputFormat ********************************************************************************************************************************
     * This stores the output format that the todos are requested in. Valid values are "html" and "markdown"                                        *
     ***********************************************************************************************************************************************/
    private outputFormat = null


    /** getFormattedHeadingString *******************************************************************************************************************
     * This method should return the heading string that the given todo would fall under. All formats must implement this method.                   *
     ***********************************************************************************************************************************************/
    protected abstract getFormatHeadingString(todo): string
    
    /** getFormattedTodoString **********************************************************************************************************************
     * This method should return the string representation of the given todo and heading. All formats must implement this method                    *
     ***********************************************************************************************************************************************/
    protected abstract getFormatTodoString(todo, heading): string
    
    /** getTodos ************************************************************************************************************************************
     * This is the main method of this class. It returns the formatted list of todos according to the profile parameters and output format passed   *
     * at class initialization,                                                                                                                     *
     ***********************************************************************************************************************************************/
    public async getTodos(){
        var todoString = ""
        var todoList = await this.fetchTodos()
        var layout = this.listLayout(todoList)
        if (this.outputFormat === "html") this.drawnTodoLimits = layout.limits
        for (var index = 0; index < layout.shownGroups; index++){
            var group = layout.groups[index]
            var heading = group.heading
            // The panel draws at most its limit of each group (the cap and the budget, see planTodoDraw); the heading's data-todo-ids names the DRAWN
            // rows only, so its context menu acts on what the user sees, and the footer says the rest exists. The markdown output takes the whole group.
            var capped = this.capTodoGroup(group.key, group.todos, layout.limits)
            // A group only notes are on (notes on dates, 2.11) has no to-do to read its day from, so its heading asks with the notes' slots, which
            // carry their timestamp as the pseudo-due the format reads: a day with notes only gets its heading and that day's drop target.
            var dated = group.todos.length || !group.notes ? group.todos : group.notes
            todoString += this.getHeadingString(heading, this.getHeadingDropTarget(heading, dated), capped.drawn.map(todo => todo.id), this.getHeadingDropEnd(heading, dated))
            var todoRows = ""
            for (var todo of capped.drawn){
                todoRows += this.getTodoString(todo, heading)
            }
            // The group's notes before or after its to-dos as the profile places notes, and the cap's footer last ("" and "" without notes).
            todoString += this.placeNoteRows(todoRows, this.renderSlotRows(group.notes, heading))
            todoString += capped.footer
        }
        // The groups past the budget's cut (the order shape of planTodoDraw) are not drawn at all; one footer stands in for them.
        if (layout.later) todoString += renderLaterGroupsFooter(layout.later)
        todoString += this.renderDatedNotesFooter()
        return todoString
    }

    /** todoGroups **********************************************************************************************************************************
     * The list's groups, in the order they are drawn: by heading, in order of first appearance, with "No Due Date" moved to the end when the       *
     * profile asks for it.                                                                                                                         *
     ***********************************************************************************************************************************************/
    private todoGroups(todoList){
        var todoMap = this.groupBy(todoList)
        if (this.profile.noDueDatesAtEnd){
            var noDueDates = todoMap.get("No Due Date")
            if (noDueDates){
                todoMap.delete("No Due Date");
                todoMap.set("No Due Date", noDueDates);
            }
        }
        return todoMap
    }

    /** Layouts (2.7.1) *****************************************************************************************************************************
     * A layout is how one list of to-dos is drawn: its row groups in order, each as { key, heading, todos }, and the limit each group draws under  *
     * the cap and the budget (planTodoDraw). listLayout is the grouped list every format writes to the overview notes and the list formats draw in *
     * the panel; the calendar formats answer drawnLayout with a layout of their own.                                                               *
     *                                                                                                                                              *
     * ONE GROUPING PASS PER RENDER. The ring fill asks which rows the cap leaves out (undrawnTodoIds) of the list the fetch returned, before the   *
     * drawing groups the list fetchTodos returns - while any group is capped that question is asked on every full render, since the rows beyond    *
     * the cap are never read. The two lists are the same items in the same order unless the optimistic layer changed something in between, so a    *
     * layout is kept per kind and reused when the next list is that same list (sameItems); the date format's headings alone cost about 340 ms per  *
     * 10,000 to-dos, and are computed once. Each pass is counted (countGroupingPass in instrument.ts).                                             *
     ***********************************************************************************************************************************************/
    private layoutMemo = {}

    protected memoLayout(kind, todoList, build){
        var kept = this.layoutMemo[kind]
        if (kept && sameItems(kept.list, todoList)) return kept.layout
        countGroupingPass()
        var layout = build()
        var plan = this.planTodoDraw(layout.groups)
        layout.limits = plan.limits
        layout.shownGroups = plan.shownGroups
        layout.later = plan.later
        this.layoutMemo[kind] = { list: todoList, layout: layout }
        return layout
    }

    protected listLayout(todoList){
        return this.memoLayout("list", todoList, () => {
            var groups = []
            for (var headingGroup of this.todoGroups(todoList)){
                groups.push({ key: this.getGroupKey(headingGroup[0], headingGroup[1]), heading: headingGroup[0], todos: headingGroup[1] })
            }
            return { groups: this.withNoteGroups(groups) }
        })
    }

    /** withNoteGroups (2.11) ***********************************************************************************************************************
     * The list's to-do groups with the notes on dates folded in: the slots grouped by the format's own heading rule (a slot is a pseudo to-do due  *
     * at the note's timestamp), then merged by noteSlots.js - a group both have takes the notes, a group only notes have goes where its time puts  *
     * it. A note-only group holds no to-do, so the cap and the budget (planTodoDraw) pass over it, and the order shape's cut, an index into these  *
     * groups, leaves out the note groups past it with the to-do groups. Without slots the groups come back untouched, as they always were.         *
     ***********************************************************************************************************************************************/
    private withNoteGroups(groups){
        var slots = this.drawnSlots()
        if (!slots.length) return groups
        var noteGroups = []
        for (var headingGroup of this.groupBy(slots)){
            noteGroups.push({ key: this.getGroupKey(headingGroup[0], headingGroup[1]), heading: headingGroup[0], slots: headingGroup[1] })
        }
        return mergeGroups(groups, noteGroups, !!this.profile.noDueDatesAtEnd)
    }

    /** Notes on dates (2.11) ***********************************************************************************************************************
     * datedNotes is what the Notes section's fetch read for this render (fetchSectionNotes), handed over by the panel in the view state when the   *
     * profile draws its notes on their days (notesOnDates); null otherwise, and always in the overview markdown, which never draws a note.         *
     * datedNoteSlots is those notes as slots (noteSlots.js), worked out once per formatter, which is once per render. drewDatedNotes says whether  *
     * the render drew any of it - a slot, or the lone "show more" footer of a filter that left none - which the panel's empty-view peek counts as  *
     * content, as it counts the Notes section. Slots outside the week or month on screen count, as the to-dos outside it do.                       *
     ***********************************************************************************************************************************************/
    private noteSlotList = null

    protected datedNotes(){
        if (this.outputFormat !== "html" || !this.viewState) return null
        return (this.viewState as any).datedNotes || null
    }

    protected datedNoteSlots(){
        if (!this.noteSlotList){
            var dated = this.datedNotes()
            this.noteSlotList = dated ? noteSlots(dated.notes, !!this.profile.notesOnCreated, !!this.profile.notesOnUpdated) : []
        }
        return this.noteSlotList
    }

    public drewDatedNotes(){
        var dated = this.datedNotes()
        return !!dated && (this.datedNoteSlots().length > 0 || !!dated.footerOnly)
    }

    /** placeNoteRows / renderSlotRows / renderSlotRow / renderDatedNotesFooter (2.11) **************************************************************
     * The drawing of the notes on dates. Inside a group the profile's "Show notes [Before/After todos]" decides (placeRows in noteSlots.js); a     *
     * slot is the ordinary note row (renderNoteRowHtml: selection, menu, click to open, no drag), labelled the way the format labels a to-do due   *
     * at the slot's time, and drawn from a copy so the label never lands on the note the other slot of a twice-drawn note shares. The Notes        *
     * section's "show more" footer is drawn once, after everything else the format draws.                                                          *
     ***********************************************************************************************************************************************/
    protected placeNoteRows(todoRows, noteRows){
        return placeRows(todoRows, noteRows, this.profile.notesPosition)
    }

    protected renderSlotRows(slots, heading){
        if (!slots || !slots.length) return ""
        return slots.map(slot => this.renderSlotRow(slot, slot.carrier ? this.getCarrierLabel(slot, heading) : this.getFormatTodoString(slot, heading))).join("")
    }

    protected renderSlotRow(slot, label){
        var mobile = !!(this.viewState && (this.viewState as any).isMobile)
        // A carrier (2.12) is the note row with its mark; the lines a slot hosts follow it. A slot of 2.11 without lines is drawn as it always was.
        var options = slot.carrier ? { mobile: mobile, carrier: true, isTodo: !!slot.isTodo } : { mobile: mobile }
        return renderNoteRowHtml({ ...slot.note, title: label }, options) + this.renderLinesOf(slot.id, slot.inlineLines)
    }

    protected renderDatedNotesFooter(){
        var dated = this.datedNotes()
        return dated ? renderNotesMoreFooter(dated) : ""
    }

    protected drawnLayout(todoList){
        return this.listLayout(todoList)
    }

    /** Inline-tag lines in the list (2.12, brief section 7) ****************************************************************************************
     * placeInline decides, once per render and before anything is grouped, where every line this view draws goes (placeLines in inlineLines.js):  *
     * the candidates are the to-dos the view shows (fetchTodos' list: a to-do the view hides hides its lines, decision 7) and the notes with lines *
     * the panel read for this render (viewState.inlineNotes: whatever "Show regular notes" says and past the newest-1,000 cut, still under the    *
     * notebook filter, the excluded notebooks, the rest of the typed search and the checkbox filters). The rows are every to-do row and every     *
     * 2.11 slot - each under the heading this format gives it - and a day's heading is the one a to-do due at that day's last millisecond gets    *
     * (endOfDayMs: a past day is Overdue, today is Today). A line under no row of its day's group gets a CARRIER there: a slot like 2.11's, with  *
     * that last millisecond as its pseudo-due, so the slot machinery - the merge into the groups, the Month's -note dot, the week's note card -    *
     * places it with nothing new. Basic has no days (inlineHasDays): every line is treated as undated.                                            *
     *                                                                                                                                              *
     * Under a filter a row that hosts no line is not drawn (decision 2: the note appears where its lines are): the to-dos are pruned here, which   *
     * is what the cap, the footers, the calendars' dots and the empty-view decision then count, and so are the 2.11 slots. Without a filter       *
     * nothing is pruned and the list is the ordinary one with lines and carriers added. A list handed back is always a new array, so a layout     *
     * memoised for the list before the carriers existed (the ring fill's question) is never reused for the drawing.                               *
     *                                                                                                                                              *
     * The plan: todoLines (a to-do row's lines by id), slots (the pruned 2.11 slots, each with the lines it hosts, and the carriers, by          *
     * pseudo-due), section (a note's undated lines that have no row of the note to hang under - the panel draws them in the Notes section) and    *
     * records (every candidate, by id, for the section's carriers). drawnSlots is what every format draws its slots from.                         *
     ***********************************************************************************************************************************************/
    protected inlinePlan = null

    protected inlineHasDays(){
        return true
    }

    protected placeInline(todos, view){
        this.inlinePlan = null
        if (!view) return todos
        var lineIndex = inlineIndex()
        var items = []
        var records = new Map()
        // The very list each candidate's lines were placed from, kept with the plan: the twins a drawn line carries are counted on it, never on a
        // later read the index may have changed in between (the awaits of the same render).
        var noteLines = new Map()
        var linesOf = (id) => {
            if (!noteLines.has(id)) noteLines.set(id, lineIndex.linesOf(id))
            return noteLines.get(id)
        }
        for (var todo of todos){
            records.set(todo.id, todo)
            var occurrences = InlineLines.occurrencesOf(linesOf(todo.id), view)
            if (occurrences.length) items.push({ id: todo.id, isTodo: true, occurrences: occurrences })
        }
        for (var note of ((this.viewState as any).inlineNotes || [])){
            if (records.has(note.id)) continue
            records.set(note.id, note)
            var noteOccurrences = InlineLines.occurrencesOf(linesOf(note.id), view)
            if (noteOccurrences.length) items.push({ id: note.id, isTodo: false, occurrences: noteOccurrences })
        }
        var dated = this.datedNoteSlots()
        var rows = todos.map(todo => ({ key: `t${todo.id}`, id: todo.id, heading: this.getFormatHeadingString(todo) }))
        dated.forEach((slot, at) => rows.push({ key: `s${at}`, id: slot.id, heading: this.getFormatHeadingString(slot) }))
        var plan = InlineLines.placeLines({
            items: items,
            rows: rows,
            headingOfDay: this.inlineHasDays() ? (day) => this.getFormatHeadingString({ todo_due: endOfDayMs(day) }) : null,
            prune: !!view.filter,
        })
        var todoLines = new Map()
        for (var hosted of todos) if (plan.hosted.has(`t${hosted.id}`)) todoLines.set(hosted.id, plan.hosted.get(`t${hosted.id}`))
        var slots = []
        dated.forEach((slot, at) => {
            if (!plan.kept.has(`s${at}`)) return
            slots.push(plan.hosted.has(`s${at}`) ? { ...slot, inlineLines: plan.hosted.get(`s${at}`) } : slot)
        })
        for (var carrier of plan.carriers){
            var record = records.get(carrier.id)
            if (!record) continue
            slots.push({ id: carrier.id, title: record.title, todo_due: endOfDayMs(carrier.day), note: record, carrier: true, isTodo: carrier.isTodo, inlineLines: carrier.lines })
        }
        // Earliest first, as noteSlots gives its slots; a carrier at the same millisecond as a slot keeps its place after it (a stable sort).
        slots = slots.map((slot, at) => ({ slot: slot, at: at })).sort((first, second) => (first.slot.todo_due - second.slot.todo_due) || (first.at - second.at)).map(entry => entry.slot)
        this.inlinePlan = { todoLines: todoLines, slots: slots, section: plan.section, records: records, prune: !!view.filter, noteLines: noteLines }
        return view.filter ? todos.filter(todo => plan.kept.has(`t${todo.id}`)) : todos.slice()
    }

    protected drawnSlots(){
        return this.inlinePlan ? this.inlinePlan.slots : this.datedNoteSlots()
    }

    // The lines under one row, drawn with the render's shared budget; "" for a row that hosts none, which is every row of a view without lines.
    protected renderLinesOf(noteId, lines){
        if (!lines || !lines.length) return ""
        var viewState = this.viewState as any
        return renderInlineLinesHtml(noteId, lines, { mobile: !!(viewState && viewState.isMobile), budget: viewState ? viewState.inlineDraw || null : null, noteLines: this.inlinePlan ? this.inlinePlan.noteLines.get(noteId) : null })
    }

    // The label of a carrier: its title alone, since a time would be the pseudo-due's 23:59, which nobody wrote. The interval view refines it.
    protected getCarrierLabel(slot, heading){
        return slot.title
    }

    /** drewInlineLines / getInlineSection (2.12) ***************************************************************************************************
     * drewInlineLines: whether this render placed any line in the list - under a row or on a carrier - which the panel's empty-view peek counts as *
     * content, as it counts the notes on dates. getInlineSection: the undated lines of notes that have no row here, with the candidates' records, *
     * for the Notes section the panel draws after the list; null when the view draws no lines.                                                    *
     ***********************************************************************************************************************************************/
    public drewInlineLines(){
        var plan = this.inlinePlan
        return !!plan && (plan.todoLines.size > 0 || plan.slots.some(slot => slot.carrier || (slot.inlineLines && slot.inlineLines.length)))
    }

    public getInlineSection(){
        var plan = this.inlinePlan
        return plan ? { lines: plan.section, records: plan.records, prune: plan.prune, noteLines: plan.noteLines } : null
    }

    /** drawnTodoLimits / getDrawnTodoLimits (2.7.1) ************************************************************************************************
     * The limit each group of the panel's last drawing drew under, by key. The host widens a group from what it showed (a budget can hold a group  *
     * below one batch), so its "show more" adds one batch to what the user saw.                                                                    *
     ***********************************************************************************************************************************************/
    protected drawnTodoLimits = new Map<string, number>()

    public getDrawnTodoLimits(){
        return new Map(this.drawnTodoLimits)
    }

    /** getGroupKey (2.7.1) *************************************************************************************************************************
     * The key the drawing cap keeps a group's limit under: stable across renders, so a "show more" on a group still holds on the next tick, and    *
     * distinct between the groups of one render, so it widens that group alone. Basic's one implicit group (no heading) is 'all'; the formats with *
     * headings refine this below. The undated group is 'undated' in every format, as the calendars' undated sections are.                          *
     ***********************************************************************************************************************************************/
    protected getGroupKey(heading, todos){
        return heading ? heading : "all"
    }

    /** A group's own limit, and the panel's budget (2.7.1) *****************************************************************************************
     * What the host's session state says, snapshotted into the view state: todoLimits holds, per group key "show more" was clicked on, the limit   *
     * the group draws now, and todoBudget the panel's budget, TODO_DRAW_BUDGET until the trailing footer's "show more" raises it. A group with no  *
     * entry has one batch as its own limit. A widened group is one the user asked to see more of, which the budget leaves alone.                   *
     ***********************************************************************************************************************************************/
    protected todoGroupWidened(groupKey){
        var limits = this.viewState ? (this.viewState as any).todoLimits : null
        return !!(limits && typeof limits.has === "function" && limits.has(groupKey))
    }

    protected todoGroupLimit(groupKey){
        var limits = this.viewState ? (this.viewState as any).todoLimits : null
        var raised = limits && typeof limits.get === "function" ? Number(limits.get(groupKey)) || 0 : 0
        return raised > TODO_SECTION_BATCH ? raised : TODO_SECTION_BATCH
    }

    protected todoPanelBudget(){
        var budget = this.viewState ? Number((this.viewState as any).todoBudget) : 0
        return budget > TODO_DRAW_BUDGET ? budget : TODO_DRAW_BUDGET
    }

    /** planTodoDraw (2.7.1) ************************************************************************************************************************
     * How much of each group this render draws, as { limits, shownGroups, later }: the limit of each drawn group by key, how many groups from the  *
     * front are drawn at all, and what the groups after them hold ({ todos, groups }), or null. The markdown output is never limited.              *
     *                                                                                                                                              *
     * Against the panel's budget EVERY group counts for its rows under one batch - min(its size, TODO_SECTION_BATCH), its own limit before any     *
     * "show more" - widened or not. So a click never moves the sum, whether the budget binds, the share, or where the order shape cuts: the        *
     * widened group draws its own limit whatever the budget says (the user asked), and every other group draws exactly what it drew before the     *
     * click. The two shapes (TODO_DRAW_BUDGET says why): up to TODO_DRAW_BUDGET / TODO_DRAW_FLOOR non-empty groups, the EQUAL SHARE - when the     *
     * groups count for more than the budget, each group the user has not widened draws floor(budget / groups), never over its own limit; past that *
     * many groups, the ORDER - the groups are drawn in order, whole up to their own limits, until the next one would take the count past the       *
     * budget, and every group from there on is left out, under one trailing footer.                                                                *
     ***********************************************************************************************************************************************/
    protected planTodoDraw(groups){
        var plan = { limits: new Map<string, number>(), shownGroups: groups.length, later: null }
        if (this.outputFormat !== "html") return plan
        var nonEmpty = groups.filter(group => group.todos && group.todos.length)
        var budget = this.todoPanelBudget()
        var counted = (group) => Math.min(group.todos.length, TODO_SECTION_BATCH)
        if (nonEmpty.length > TODO_DRAW_BUDGET / TODO_DRAW_FLOOR){
            var total = 0
            for (var index = 0; index < groups.length; index++){
                var group = groups[index]
                if (!group.todos || !group.todos.length) continue
                if (plan.limits.size && total + counted(group) > budget){
                    var rest = groups.filter((other, at) => at >= index && other.todos && other.todos.length)
                    plan.shownGroups = index
                    plan.later = { todos: rest.reduce((sum, other) => sum + other.todos.length, 0), groups: rest.length }
                    break
                }
                plan.limits.set(group.key, this.todoGroupLimit(group.key))
                total += counted(group)
            }
            return plan
        }
        var rows = 0
        for (var group of nonEmpty) rows += counted(group)
        // Up to TODO_DRAW_BUDGET / TODO_DRAW_FLOOR groups, a share is never under TODO_DRAW_FLOOR rows: past that many, the order shape above draws.
        var share = rows > budget ? Math.floor(budget / nonEmpty.length) : Infinity
        for (var group of nonEmpty){
            var own = this.todoGroupLimit(group.key)
            plan.limits.set(group.key, this.todoGroupWidened(group.key) ? own : Math.min(own, share))
        }
        return plan
    }

    /** capTodoGroup (2.7.1) ************************************************************************************************************************
     * The rows a group draws and the footer after them: the group's first rows up to its limit in this render (planTodoDraw), in its own order,    *
     * and, when that left rows out, the footer that says how many and offers the next batch. Only the panel is capped - drawing is drawing, so a   *
     * typed or filtered view is capped the same way - and the markdown output takes every row with no footer.                                      *
     ***********************************************************************************************************************************************/
    protected capTodoGroup(groupKey, todos, limits){
        if (this.outputFormat !== "html") return { drawn: todos, footer: "" }
        var limit = limits && limits.has(groupKey) ? limits.get(groupKey) : this.todoGroupLimit(groupKey)
        if (todos.length <= limit) return { drawn: todos, footer: "" }
        return { drawn: todos.slice(0, limit), footer: renderTodoCapFooter(groupKey, limit, todos.length) }
    }

    /** undrawnTodoIds (2.7.1) **********************************************************************************************************************
     * The ids of the to-dos the drawing leaves out of this render, from a list narrowed exactly as fetchTodos narrows what it returns, laid out as *
     * the panel draws it (drawnLayout). The ring fill asks it (see fetchTodos), so a row nobody sees costs no body read, is not owed one, and does *
     * not shift the viewport index: the rows the fill counts are the drawn ones.                                                                   *
     ***********************************************************************************************************************************************/
    protected undrawnTodoIds(todoList){
        var ids = new Set<string>()
        var layout = this.drawnLayout(todoList)
        layout.groups.forEach((group, index) => this.addUndrawn(ids, group.todos, index < layout.shownGroups ? layout.limits.get(group.key) : 0))
        return ids
    }

    /** addUndrawn (2.7.1) **************************************************************************************************************************
     * Adds to ids every to-do of one group past the limit it draws under (none for a group with no limit: an empty one).                           *
     ***********************************************************************************************************************************************/
    protected addUndrawn(ids, todos, limit){
        if (!todos || limit === undefined) return
        for (var index = limit; index < todos.length; index++) ids.add(todos[index].id)
    }

    /** renderUndatedSection (2.7.1) ****************************************************************************************************************
     * The calendars' "No Due Date" section under the grid (month and week), drawn as the group 'undated' of their layout.                          *
     ***********************************************************************************************************************************************/
    protected renderUndatedSection(undatedTodos, limits){
        var capped = this.capTodoGroup("undated", undatedTodos, limits)
        return renderUndated(capped.drawn, (todo, label) => this.renderTodoRow(todo, label), capped.footer)
    }

    /** renderHtml **********************************************************************************************************************************
     * Returns the markup shown in the panel. By default this is the same grouped list that is written to the overview notes; the calendar formats   *
     * override it to draw a grid instead, while still inheriting the list for the notes.                                                            *
     ***********************************************************************************************************************************************/
    public async renderHtml(): Promise<string>{
        return await this.getTodos()
    }

    /** fetchTodos **********************************************************************************************************************************
     * The to-dos matching this profile, unformatted, each labelled with the notebook it lives in. Provided so that a format can lay them out       *
     * itself instead of as a list. When the view state carries a notebook filter, the query is narrowed to that notebook (and its sub-notebooks)   *
     * server side, then filtered precisely below.                                                                                                  *
     ***********************************************************************************************************************************************/
    protected async fetchTodos(){
        var notebooks = await getNotebookMap()
        var searchFilter = this.viewState ? (this.viewState as any).searchFilter : null
        // The profile's criteria and the typed text, built by the one function the refresh triggers also ask (viewCriteria in joplin.ts).
        var searchCriteria = viewCriteria(this.profile.searchCriteria, searchFilter)
        var notebookFilter = this.viewState ? (this.viewState as any).notebookFilter : null
        // The notebook filter is also pushed into the query (Joplin's notebook: filter is
        // recursive), so the server does not return the whole vault only for most of it to be
        // thrown away below. The precise filtering still happens client side, because notebook
        // titles are not necessarily unique.
        var filterNotebook = notebookFilter ? notebooks.get(notebookFilter) : null
        // The note store (2.7) answers this view once it is ready and the view needs no search syntax. It is judged on the criteria WITHOUT the
        // notebook clause, which exists only for the search's sake, and it narrows by the notebook's id set itself (see storeServes in joplin.ts).
        var storeView = { criteria: searchCriteria, notebooks: notebookFilter ? { key: notebookFilter, ids: notebookWithDescendants(notebooks, notebookFilter) } : null }
        if (filterNotebook && filterNotebook.title && !filterNotebook.title.includes('"')){
            searchCriteria = `${searchCriteria} notebook:"${filterNotebook.title}"`
        }
        // The completed switches this render narrows by (completedSwitches: the quick filter over the profile's own), and the checkbox filter.
        // The overview markdown carries no quick filters, so it reads the profile's switches and is never checkbox-filtered.
        var isMarkdown = (this as any).outputFormat === 'markdown'
        var quickFilters = !isMarkdown && this.viewState ? (this.viewState as any).quickFilters || null : null
        var switches = completedSwitches(this.profile, quickFilters)
        var showAnyCompleted = switches.past || switches.today || switches.future || switches.nodue
        var checkboxFilter = checkboxFilterActive(quickFilters)
        var showsNothing = checkboxFilterShowsNothing(quickFilters)
        var scanning = scanOptions(this.viewState, quickFilters)
        // The inline view (2.12): the filter typed into the panel's search and the header button's dated lines, null for the overview markdown,
        // which never reads the typed search and never draws a line.
        var inlineView = !isMarkdown ? inlineViewFor(this.profile, this.viewState) : null
        var inlineFilter = inlineView ? inlineView.filter : null
        // The overview-note markdown never renders checkbox rings (getTodoString emits a plain "- [ ] [title]"
        // list), so generating it must NOT fetch a single note body. Forcing fast here cuts that dependency:
        // the whole refreshNoteData pass - one search per profile with a noteID - fetches zero bodies. On the
        // panel (html) fast is driven by the view state instead, so the first paint skips the bodies too.
        var fast = isMarkdown ? true : (this.viewState ? !!(this.viewState as any).fastCheckboxCounts : false)
        // Optimistic re-render: reuse the last search for this query and layer the host-held overlay on top,
        // so a just-ticked / just-created item shows without another round-trip. Off for ordinary refreshes.
        var useCache = this.viewState ? !!(this.viewState as any).optimistic : false
        // fillCounts: the background body-fetch pass after a fast first paint. priorityStart: the estimated
        // first-visible row, so the on-screen rings fill before the off-screen ones.
        var fillCounts = this.viewState ? !!(this.viewState as any).fillCounts : false
        var priorityStart = this.viewState ? ((this.viewState as any).priorityStart || 0) : 0
        // View scope for the item overlay: the panel consumes only its own view's optimistic inserts/removes,
        // keyed by the current profile and notebook filter. The overview-note markdown consumes NONE (null),
        // so an insert/remove computed for one profile's panel never leaks into another profile's note.
        var viewKey = isMarkdown ? null : viewKeyFor(this.profile.id, notebookFilter)
        // Whether a row whose own is_todo contradicts this list may be kept: only on a panel view no overlay can
        // cover (see refreshPanelData), where dropping it would leave the item in neither section. The overview
        // markdown carries no such view state, so it keeps the ordinary drop.
        var keepMistypedRows = this.viewState ? !!(this.viewState as any).keepMistypedRows : false
        var ringsChangedOnly = this.viewState ? (this.viewState as any).ringsChangedOnly || null : null
        // The rows the panel's drawing cap will leave out (2.7.1), asked by the ring fill of the list it is about to read bodies for: narrowed here as
        // below and grouped as the drawing groups it, so a ring nobody sees is neither read nor owed, and the viewport index counts drawn rows. The
        // markdown output draws nothing and reads no body, so it asks nothing.
        // With a checkbox filter released (2.10) the cap cannot be computed before the filter, so nothing drawable is skipped: the scan reads every
        // candidate, and the rows skipped are the ones the narrowing below drops before the filter is asked (a completed bucket switched off, a
        // same-titled notebook the query's notebook: clause let through).
        // All three checkbox buttons released (checkboxFilterShowsNothing): every row is skipped, so nothing is read.
        var undrawn = isMarkdown ? null
            : showsNothing ? everyRowId
            : checkboxFilter ? (fetched) => this.nonCandidateTodoIds(fetched, notebooks, notebookFilter, switches)
            : inlineFilter ? (fetched) => this.undrawnInlineTodoIds(this.narrowTodos(fetched, notebooks, notebookFilter, switches), inlineView)
            : (fetched) => this.undrawnTodoIds(this.narrowTodos(fetched, notebooks, notebookFilter, switches))
        var todos = await getTodos(showAnyCompleted, this.profile.showNoDue, searchCriteria, fast, useCache, { fillCounts: fillCounts, priorityStart: priorityStart, viewKey: viewKey, keepMistypedRows: keepMistypedRows, storeView: storeView, ringsChangedOnly: ringsChangedOnly, undrawn: undrawn, scan: scanning.scan, scanIsCurrent: scanning.scanIsCurrent, scanPass: scanning.scanPass })
        todos = this.narrowTodos(todos, notebooks, notebookFilter, switches)
        // The checkbox filter, after the counts are attached and before any drawing cap, so the cap, the footers and the calendars' "+N" count
        // the filtered list. Every format draws the list this returns, the calendars included.
        if (showsNothing){
            todos = []
        } else if (checkboxFilter){
            var judged = judgeCheckboxRows(todos, quickFilters)
            todos = judged.shown
            reportUnread(this.viewState, judged.unreadIds)
        }
        // The inline filter (2.12), after the checkbox judgement and before any drawing cap, so the cap, the footers and the calendars count the
        // narrowed list too. Without a filter the list is handed back untouched.
        todos = narrowToInlineMatches(todos, inlineView)
        // Where this view's lines go (placeInline), and under a filter the to-dos whose row hosts none left out. Nothing at all without a view.
        todos = this.placeInline(todos, inlineView)
        // Record the fully-filtered set so the panel can detect an empty view (the outside-results trigger)
        // without re-running the query. Kept here, the single choke point every renderHtml path passes through.
        this.lastFetchedTodos = todos
        return todos
    }

    /** nonCandidateTodoIds (2.10) ******************************************************************************************************************
     * The scan's skip list: the ids of the fetched to-dos the narrowing drops before the checkbox filter is asked, so no body is read for a row    *
     * that could not be drawn whatever its checkboxes say.                                                                                         *
     ***********************************************************************************************************************************************/
    private nonCandidateTodoIds(fetched, notebooks, notebookFilter, switches){
        var kept = new Set(this.narrowTodos(fetched, notebooks, notebookFilter, switches).map(todo => todo.id))
        return new Set(fetched.filter(todo => !kept.has(todo.id)).map(todo => todo.id))
    }

    /** undrawnInlineTodoIds (2.12) *****************************************************************************************************************
     * The ring fill's skip list under an inline filter: the cap is laid out over the rows the filter keeps, as the drawing lays it out (a row     *
     * deep in a long group that the filter keeps is drawn, so its ring is read), and the rows the filter drops are skipped too - nobody sees them. *
     ***********************************************************************************************************************************************/
    private undrawnInlineTodoIds(narrowed, inlineView){
        var shown = narrowToInlineMatches(narrowed, inlineView)
        var ids = this.undrawnTodoIds(shown)
        var kept = new Set(shown.map(todo => todo.id))
        for (var todo of narrowed) if (!kept.has(todo.id)) ids.add(todo.id)
        return ids
    }

    /** narrowTodos *********************************************************************************************************************************
     * What fetchTodos does to the list the fetch returns before anyone draws it: the completed switches by bucket, the notebook pill's title and   *
     * path, the notebook filter (sub-notebooks included) and the panel's sort. One function, so the ring fill's question about which rows the cap  *
     * leaves out (undrawnTodoIds) is asked of the same list the drawing gets. switches are completedSwitches' answer (2.10). The checkbox filter   *
     * is not part of it: it needs the counts, so fetchTodos applies it afterwards.                                                                 *
     ***********************************************************************************************************************************************/
    private narrowTodos(todos, notebooks, notebookFilter, switches){
        if (switches.past || switches.today || switches.future || switches.nodue){
            todos = todos.filter(todo => {
                if (!todo.todo_completed) return true
                return switches[this.getCompletedBucket(todo)]
            })
        }
        for (var todo of todos){
            var notebook = notebooks.get(todo.parent_id)
            todo.notebookTitle = notebook ? notebook.title : ""
            todo.notebookPath = notebook ? notebook.path : ""
        }
        if (notebookFilter){
            var allowedNotebooks = notebookWithDescendants(notebooks, notebookFilter)
            todos = todos.filter(todo => allowedNotebooks.has(todo.parent_id))
        }
        var sort = this.viewState ? (this.viewState as any).sort : null
        if (sort){
            var compare = itemComparator(sort)
            todos.sort((first, second) => (first.todo_due - second.todo_due) || compare(first, second))
        }
        return todos
    }

    /** renderTodoRow *******************************************************************************************************************************
     * A single to-do as it appears in the panel: a checkbox that completes it and a link that opens it                                              *
     ***********************************************************************************************************************************************/
    protected renderTodoRow(todo, label){
        // The row markup lives in the shared renderTodoRowHtml so the read-only "results outside current
        // filters" peek can reuse it verbatim. isMobile is carried in the view state (see panel.ts) and drops
        // the desktop-only hover action hints; draggable stays true here so ordinary rows are unchanged, while
        // nativeDrag is off on mobile so Android cannot start its own HTML5 drag from the long press the touch
        // gesture is built on (see renderTodoRowHtml's header and MOBILE.md 7).
        var rowMobile = !!(this.viewState && (this.viewState as any).isMobile)
        // The to-do's inline-tag lines (2.12) follow its row as a sibling block; "" without any, so the row is what it always was.
        return renderTodoRowHtml(todo, label, { mobile: rowMobile, draggable: true, nativeDrag: !rowMobile }) + this.renderLinesOf(todo.id, this.todoLinesOf(todo.id))
    }

    // The lines a to-do row hosts in this render (placeInline), or null.
    protected todoLinesOf(id){
        return this.inlinePlan ? this.inlinePlan.todoLines.get(id) || null : null
    }

    /** getHeadingDropTarget ************************************************************************************************************************
     * What dropping a to-do onto the given heading should do: a YYYY-MM-DD date the to-do becomes due on, "clear" to remove its due date, or null    *
     * when the heading is not a meaningful drop target. Formats whose headings map to dates override this.                                          *
     ***********************************************************************************************************************************************/
    protected getHeadingDropTarget(heading, todos){
        return null
    }

    /** getHeadingDropEnd ***************************************************************************************************************************
     * The LAST day of the span this heading names, as YYYY-MM-DD, when that is a different day from the drop target above. Only a heading covering a  *
     * STRETCH of days has one - an interval period section, whose drop day is the first day of its slice - and it is what a between-row drop at the   *
     * group's bottom edge spreads towards. A heading that is a single day (Date view, Today, Tomorrow) returns null: its one day is both ends.        *
     ***********************************************************************************************************************************************/
    protected getHeadingDropEnd(heading, todos){
        return null
    }

    /** getCompletedBucket **************************************************************************************************************************
     * Whether a completed to-do belongs to the past, to today or to the future, judged by its due date. One without a due date is its own bucket,    *
     * with its own switch in the profile.                                                                                                           *
     ***********************************************************************************************************************************************/
    private getCompletedBucket(todo){
        if (!todo.todo_due || todo.todo_due <= 0) return "nodue"
        if (todo.todo_due < this.getStartOfToday().getTime()) return "past"
        if (todo.todo_due <= this.getEndOfToday().getTime()) return "today"
        return "future"
    }

    /** getWeekStartsOn *****************************************************************************************************************************
     * The first day of the week for this profile, 0 for Sunday and 1 for Monday                                                                     *
     ***********************************************************************************************************************************************/
    protected getWeekStartsOn(){
        return Number(this.profile.weekStartsOn) === 0 ? 0 : 1
    }

    /** getHeadingString ****************************************************************************************************************************
     * This returns the given heading string with the proper output format(i.e html or markdown)                                                    *
     * A heading whose drop target is one day (2.11) names that day to its context menu (data-day, for "New to-do due ..."), and with the selected- *
     * day setting on it also selects that day on a click and shows the selection (-selected). Overdue, Future and No Due Date name no day.         *
     ***********************************************************************************************************************************************/
    private getHeadingString(headingString, dropTarget?, todoIDs?, dropEnd?){
        if (headingString){
            if (this.outputFormat == "markdown"){
                return `## ${headingString}\n`
            } else if (this.outputFormat == "html") {
                var day = isDayKey(dropTarget) ? dropTarget : null
                return `<h2${this.daySelectedClass(day)}${dropTargetAttributes(dropTarget, dropEnd)}${headingContextAttributes(todoIDs, day)}${this.daySelectClick(day)}>${escapeHtml(headingString)}</h2>`;
            }
        } else {
            return ""
        }
    }
    
    /** Selectable days (2.11) *******************************************************************************************************************
     * With the "New to-do: due on the selected day" setting on (the panel passes it as viewState.selectableDays), the Interval, Date and Week      *
     * views let the user pick the day they are working on by clicking a heading that names one; the pick is the panel's selectedDate, which the   *
     * month's day picker has always set, and New to-do is then due on it. daySelectClick is that click, daySelectedClass the -selected mark on the *
     * heading of the picked day (" -selected" with a leading space for a class list that already has a class). With the setting off both are ""   *
     * and the markup is what it was. The month never asks: its cells select a day in both states, as before.                                       *
     ***********************************************************************************************************************************************/
    protected selectableDay(day){
        return !!(day && this.outputFormat === "html" && this.viewState && (this.viewState as any).selectableDays)
    }

    protected daySelectClick(day){
        return this.selectableDay(day) ? daySelectAttribute(day) : ""
    }

    protected daySelectedClass(day, inList?){
        if (!this.selectableDay(day) || day !== this.viewState.selectedDate) return ""
        return inList ? " -selected" : ` class="-selected"`
    }

    /** getTodoString *******************************************************************************************************************************
     * This returns the given todo as a string, with the proper output format (i.e html or markdown.)                                               *
     ***********************************************************************************************************************************************/
    private getTodoString(todo, heading){
        var todoString = this.getFormatTodoString(todo, heading)
        if (this.outputFormat == "markdown"){
            var checkedString = todo.todo_completed ? "x" : " "
            return `- [${checkedString}] [${todoString}](:/${todo.id})\n`    
        } else if (this.outputFormat == "html") {
            return this.renderTodoRow(todo, todoString)
        }
    }
    
    /** groupBy *****************************************************************************************************************************************
     * Takes an array, and a grouping function, and returns a Map of the array grouped by the grouping function.                                        *
     * Source: https://stackoverflow.com/a/38327540                                                                                                     *
     ***************************************************************************************************************************************************/
    private groupBy(todoList) {
        const map = new Map();
        todoList.forEach((todo) => {
            const heading =  this.getFormatHeadingString(todo);
            const headingGroup = map.get(heading);
            if (!headingGroup) {
                map.set(heading, [todo]);
            } else {
                headingGroup.push(todo);
            }
        });
        return map;
    }

    /** getWeekdayString ********************************************************************************************************************************
     * Takes the given date and returns a string representing the weekday the date falls on.                                                            *
     * Provided as convenience for use in custom formats                                                                                                *
     ***************************************************************************************************************************************************/
    protected getWeekdayString(date){
        return new Date(date).toLocaleDateString(undefined, {
            weekday: this.profile.weekdayFormat
        })
    }

    /** getFullDateString *******************************************************************************************************************************
     * Takes the given date and returns a string representing the full date, including year, month and day.                                             *
     * Provided as convenience for use in custom formats                                                                                                *
     ***************************************************************************************************************************************************/
    protected getFullDateString(date){
        return new Date(date).toLocaleDateString(undefined, {
            year: this.profile.yearFormat, 
            month: this.profile.monthFormat,  
            day: this.profile.dayFormat
        })
    }

    /** getDateString ***********************************************************************************************************************************
     * Takes the given date and returns a string representing the date without the year                                                                 *
     * Provided as convenience for use in custom formats                                                                                                *
     ***************************************************************************************************************************************************/
    protected getDateString(date){
        return new Date(date).toLocaleDateString(undefined, {
            month: this.profile.monthFormat,  
            day: this.profile.dayFormat
        })
    }

    /** getTimeString ***********************************************************************************************************************************
     * Takes the given date and returns a string representing the time                                                                                  *
     * Provided as convenience for use in custom formats                                                                                                *
     ***************************************************************************************************************************************************/
    protected getTimeString(date){
        return new Date(date).toLocaleTimeString(undefined, {
            hour: 'numeric', 
            minute: 'numeric', 
            hour12: this.profile.timeIs12Hour
        })
    }

    /** getStartOfToday *********************************************************************************************************************************
     * Gets the date representing the start of the current day. Provided as convenience for use in custom formats.                                      *                                                                    *
     ***************************************************************************************************************************************************/
    protected getStartOfToday(){
        var startOfToday = new Date();
        startOfToday.setHours(0,0,0,0);
        return startOfToday;
    }

    /** getEndOfToday ***********************************************************************************************************************************
     * Gets the date representing the end of the current day. Provided as convenience for use in custom formats                                         *                            *
     ***************************************************************************************************************************************************/
    protected getEndOfToday(){
        var endOfToday = new Date();
        endOfToday.setHours(23,59,59,999);
        return endOfToday   
    }

}

/** BasicFormat **************************************************************************************************************************************
 * This format groups doesnt group tasks at all.                                                                                                     *
 ***************************************************************************************************************************************************/
 class BasicFormat extends BaseFormat {

    /** getFormatHeadingString **********************************************************************************************************************
     * Sets the heading according to the built in full date string creation method if the task has a due date or otherwise sets it to "No Due Date" *
     ***********************************************************************************************************************************************/
    protected getFormatHeadingString(todo){
        return ""
    }

    /** getFormatTodoString *************************************************************************************************************************
     * Formats the todo by prepending it with the time it should be done                                                                            *
    ************************************************************************************************************************************************/
    protected getFormatTodoString(todo, heading){
        return todo.title
    }

    // The basic list has no days (2.12): every inline-tag line hangs under its note's row, or in the Notes section, as an undated one does.
    protected inlineHasDays(){
        return false
    }
}


/** DateFormat **************************************************************************************************************************************
 * This format groups tasks by date and sorts them by time.                                                                                         *
 ***************************************************************************************************************************************************/
class DateFormat extends BaseFormat {

    /** getFormatHeadingString **********************************************************************************************************************
     * Sets the heading according to the built in full date string creation method if the task has a due date or otherwise sets it to "No Due Date" *
     ***********************************************************************************************************************************************/
    protected getFormatHeadingString(todo){
        if (todo.todo_due != 0) {
            return this.getFullDateString(todo.todo_due)
        } else {
            return "No Due Date"
        } 
    }

    /** getFormatTodoString *************************************************************************************************************************
     * Formats the todo by prepending it with the time it should be done                                                                            *
    ************************************************************************************************************************************************/
    protected getFormatTodoString(todo, heading){
        var dueTime = todo.todo_due != 0 ? `${this.getTimeString(todo.todo_due)} - ` : ""
        return `${dueTime}${todo.title}`
    }

    /** getHeadingDropTarget ************************************************************************************************************************
     * Every heading of this format is a single day, so dropping onto it makes the to-do due that day. The date is read from the group's first to-do  *
     * rather than re-parsed from the heading text.                                                                                                  *
     ***********************************************************************************************************************************************/
    protected getHeadingDropTarget(heading, todos){
        if (heading == "No Due Date") return "clear"
        var first = todos && todos.length ? todos[0] : null
        return first && first.todo_due ? toISODate(new Date(first.todo_due)) : null
    }

    /** getGroupKey *********************************************************************************************************************************
     * A day's group is kept under its date (YYYY-MM-DD, read from its first to-do as the drop target is, not from the locale-formatted heading),   *
     * the undated group under 'undated'.                                                                                                           *
     ***********************************************************************************************************************************************/
    protected getGroupKey(heading, todos){
        if (heading == "No Due Date") return "undated"
        var first = todos && todos.length ? todos[0] : null
        return first && first.todo_due ? toISODate(new Date(first.todo_due)) : super.getGroupKey(heading, todos)
    }
}

/** IntervalFormat **********************************************************************************************************************************
 * This format groups todos by specific dates then names the todo according to the due time on that date                                            *
 ***************************************************************************************************************************************************/
class IntervalFormat extends BaseFormat {

    /** plan ****************************************************************************************************************************************
     * The horizon plan for this render: which period sections exist, where each one ends and which day it drops onto. Computed once, lazily, from    *
     * the clock and the profile's first day of the week - a formatter is built fresh for every render (getFormatter in panel.ts and markdown.ts), so *
     * one plan per instance IS one plan per render, and every heading, row label and drop target of that render agrees with the others.              *
     ***********************************************************************************************************************************************/
    private plan = null

    private getPlan(){
        if (!this.plan) this.plan = horizonPlan(new Date().getTime(), this.getWeekStartsOn())
        return this.plan
    }

    protected getFormatHeadingString(todo){
        return horizonOf(todo.todo_due, this.getPlan())
    }

    protected getFormatTodoString(todo, heading){
        // How much date a row needs is decided by the KIND of its section, not by its name, so "Next Week" reads like
        // "This Week" (a weekday) and "Next Month" / "Next Year" like their This counterparts (a date).
        var dueDate = ""
        var kind = kindOf(heading)
        if (heading == "Overdue" || heading == "Future") {
            dueDate = `${this.getFullDateString(todo.todo_due)} - `
        } else if (kind == "day") {
            dueDate = `${this.getTimeString(todo.todo_due)} - `
        } else if (kind == "week") {
            dueDate = `${this.getWeekdayString(todo.todo_due)} - `
        } else if (kind == "month" || kind == "year") {
            dueDate = `${this.getDateString(todo.todo_due)} - `
        }
        return `${dueDate}${todo.title}`
    }

    /** getHeadingDropTarget ************************************************************************************************************************
     * A to-do dropped onto a period heading becomes due on the FIRST day of that group's slice - the day after the previous group's last day - so it *
     * lands at the front of the stretch of time the heading names rather than at its very end, where a plan is already too late. Today and Tomorrow  *
     * are their own day. Overdue and Future name no date, so they accept no drops.                                                                   *
     ***********************************************************************************************************************************************/
    protected getHeadingDropTarget(heading, todos){
        return dropDateFor(heading, this.getPlan())
    }

    /** getCarrierLabel (2.12) **********************************************************************************************************************
     * A carrier's label in a section that spans days says which day its lines are on, as a to-do's label there says its due - the date under      *
     * Overdue and Future, the weekday in a week, the date in a month or a year. Under a day (Today, Tomorrow) it is the title alone: a to-do shows *
     * its time there, and a carrier's would be the pseudo-due's 23:59.                                                                            *
     ***********************************************************************************************************************************************/
    protected getCarrierLabel(slot, heading){
        var kind = kindOf(heading)
        if (heading == "Overdue" || heading == "Future" || kind == "week" || kind == "month" || kind == "year") return this.getFormatTodoString(slot, heading)
        return slot.title
    }

    /** getHeadingDropEnd ***************************************************************************************************************************
     * The other end of the slice: its LAST day. It rides along on the heading (data-drop-end) purely for the between-row gesture - a drop below the  *
     * group's last row spreads from that row towards the end of the slice, and the drop day, being the FIRST day, sits before the group's own rows.  *
     ***********************************************************************************************************************************************/
    protected getHeadingDropEnd(heading, todos){
        return dropEndDateFor(heading, this.getPlan())
    }

    /** getGroupKey *********************************************************************************************************************************
     * A period section is kept under its horizon's name ("Overdue", "Today", "This Week", "Future"...), the undated group under 'undated'.         *
     ***********************************************************************************************************************************************/
    protected getGroupKey(heading, todos){
        return heading == "No Due Date" ? "undated" : super.getGroupKey(heading, todos)
    }
}

/** MonthFormat *************************************************************************************************************************************
 * Shows a month at a glance: a grid of days, each marked with a dot per to-do due on it. Selecting a day lists its to-dos underneath.               *
 * In a note it falls back to the date grouped list it inherits, which stays readable and clickable where a grid would not.                          *
 ***************************************************************************************************************************************************/
class MonthFormat extends DateFormat {

    public async renderHtml(){
        var todoList = await this.fetchTodos()
        var layout = this.drawnLayout(todoList)
        this.drawnTodoLimits = layout.limits
        var grouped = layout.grouped
        var weekStartsOn = this.getWeekStartsOn()
        var anchor = fromISODate(this.viewState ? this.viewState.anchor : toISODate(new Date()))
        var today = new Date()
        var todayKey = toISODate(today)
        var selectedKey = this.viewState ? this.viewState.selectedDate : null

        // The grid gets abbreviated headings whatever the profile says, because seven columns of
        // "Wednesday" do not fit a narrow panel or a phone. A profile asking for single letters is
        // honoured, since that is narrower still.
        var headingFormat = this.profile.weekdayFormat === "narrow" ? "narrow" : "short"
        var headerCells = weekdayLabels(weekStartsOn, headingFormat).map(label => {
            return `<th scope="col">${escapeHtml(label)}</th>`
        }).join("")

        var days = buildMonthGrid(anchor, weekStartsOn)
        // The notes on dates (2.11), by local day: a dot each in the day's strip, and rows in the selected day's list. An empty map without them.
        var noteDays = slotsByDay(this.drawnSlots())
        var rows = ""
        for (var index = 0; index < days.length; index += 7){
            rows += `<tr>${days.slice(index, index + 7).map(day => this.renderDayCell(day, grouped.byDate, anchor, todayKey, selectedKey, today, noteDays)).join("")}</tr>`
        }

        var title = anchor.toLocaleDateString(undefined, { month: "long", year: "numeric" })
        return `
            ${renderNavigation(title)}
            <table class="calendar-grid">
                <thead><tr>${headerCells}</tr></thead>
                <tbody>${rows}</tbody>
            </table>
            ${this.renderSelectedDay(grouped.byDate, selectedKey, layout.limits, noteDays)}
            ${this.renderUndatedSection(grouped.undated, layout.limits)}${this.renderDatedNotesFooter()}
        `
    }

    /** drawnLayout *********************************************************************************************************************************
     * The month draws rows in two groups, the selected day's (under its date) and the undated section, and caps each; a to-do the grid only dots   *
     * is no row at all, and keeps its ring read as before. The grid's own grouping by day rides along as grouped.                                  *
     ***********************************************************************************************************************************************/
    protected drawnLayout(todoList){
        return this.memoLayout("month", todoList, () => {
            var grouped = groupTodosByDate(todoList)
            var selectedKey = this.viewState ? this.viewState.selectedDate : null
            var groups = []
            if (selectedKey) groups.push({ key: selectedKey, heading: selectedKey, todos: grouped.byDate.get(selectedKey) || [] })
            groups.push({ key: "undated", heading: "No Due Date", todos: grouped.undated })
            return { groups: groups, grouped: grouped }
        })
    }

    /** renderDayCell *******************************************************************************************************************************
     * One day of the grid: its number, and a dot for each to-do due on it. The dots are capped so that a busy day cannot push the grid out of shape. *
     * A note drawn on the day (notes on dates, 2.11) adds a -note dot, counted under the same cap and placed before or after the to-dos' dots as   *
     * the profile places notes; the day's state class is still the to-dos' alone, since a note is neither due nor done.                            *
     * The cell has the heading menu (2.11) as a heading naming its day does: a right click or a long press offers a to-do due that day, and moving  *
     * the day's to-dos to another date when it has any. Its click is the day picker, as it always was.                                             *
     ***********************************************************************************************************************************************/
    private renderDayCell(day, byDate, anchor, todayKey, selectedKey, now, noteDays?){
        var key = toISODate(day)
        var todos = byDate.get(key) || []
        var notes = noteDays ? noteDays.get(key) || [] : []
        var classes = ["calendar-day", `-${dayState(todos, now)}`]
        if (day.getMonth() !== anchor.getMonth()) classes.push("-outside")
        if (key === todayKey) classes.push("-today")
        if (key === selectedKey) classes.push("-selected")

        var maxDots = Number(this.profile.maxDotsPerDay)
        if (!Number.isFinite(maxDots) || maxDots < 1) maxDots = 4
        var dotList = todos.map(todo => {
            var state = todo.todo_completed ? "done" : (todo.todo_due < now.getTime() ? "overdue" : "due")
            return `<span class="calendar-dot -${state}"></span>`
        })
        var noteDots = notes.map(() => `<span class="calendar-dot -note"></span>`)
        if (noteDots.length) dotList = this.profile.notesPosition === "before" ? noteDots.concat(dotList) : dotList.concat(noteDots)
        var dots = dotList.slice(0, maxDots).join("")
        var overflow = dotList.length > maxDots ? `<span class="calendar-more">+${dotList.length - maxDots}</span>` : ""

        var outstanding = todos.filter(todo => !todo.todo_completed).length
        var label = `${day.toLocaleDateString(undefined, { day: "numeric", month: "long" })}, ${todos.length} to-do${todos.length === 1 ? "" : "s"}, ${outstanding} outstanding`
        if (notes.length) label += `, ${notes.length} note${notes.length === 1 ? "" : "s"}`

        return `
            <td class="${classes.join(" ")}"${dropTargetAttributes(key)}${headingContextAttributes(todos.map(todo => todo.id), key)}>
                <button type="button" class="calendar-day-button" aria-label="${escapeHtml(label)}" onclick="onCalendarDaySelected('${key}')">
                    <span class="calendar-day-number">${day.getDate()}</span>
                    <span class="calendar-dots">${dots}${overflow}</span>
                </button>
            </td>
        `
    }

    /** renderSelectedDay ***************************************************************************************************************************
     * The to-dos of the day the user picked, listed under the grid, with the notes drawn on that day (notes on dates, 2.11) before or after them.  *
     * Its heading names that day to the heading menu (2.11).                                                                                       *
     ***********************************************************************************************************************************************/
    private renderSelectedDay(byDate, selectedKey, limits, noteDays?){
        if (!selectedKey) return ""
        var day = fromISODate(selectedKey)
        var todos = byDate.get(selectedKey) || []
        var notes = noteDays ? noteDays.get(selectedKey) || [] : []
        // A day's rows are a group like any other, capped under the day's date (2.7.1); the heading names the drawn rows only.
        var capped = this.capTodoGroup(selectedKey, todos, limits)
        var noteRows = notes.map(slot => this.renderSlotRow(slot, slot.carrier ? slot.title : `${this.getTimeString(slot.todo_due)} - ${slot.title}`)).join("")
        var rows = todos.length || notes.length
            ? this.placeNoteRows(capped.drawn.map(todo => this.renderTodoRow(todo, `${this.getTimeString(todo.todo_due)} - ${todo.title}`)).join(""), noteRows) + capped.footer
            : `<p class="calendar-empty">Nothing due</p>`
        return `
            <section class="calendar-selected">
                <h2${headingContextAttributes(capped.drawn.map(todo => todo.id), selectedKey)}>${escapeHtml(this.getFullDateString(day))}</h2>
                ${rows}
            </section>
        `
    }
}

/** WeekFormat **************************************************************************************************************************************
 * A week planner: one section per day, each listing that day's to-dos so they can be read and ticked off in place.                                  *
 * Each day's heading has the heading menu (2.11) and, with the selected-day setting on, selects its day on a click; the selected day's section is     *
 * then -selected, beside -today, so the day being worked on and the calendar's today are told apart.                                                *
 ***************************************************************************************************************************************************/
class WeekFormat extends DateFormat {

    public async renderHtml(){
        var todoList = await this.fetchTodos()
        var layout = this.drawnLayout(todoList)
        this.drawnTodoLimits = layout.limits
        var grouped = layout.grouped
        var weekStartsOn = this.getWeekStartsOn()
        var anchor = fromISODate(this.viewState ? this.viewState.anchor : toISODate(new Date()))
        var todayKey = toISODate(new Date())

        var days = buildWeek(anchor, weekStartsOn)
        // The notes on dates (2.11), by local day: a card each in its day's section, before or after the day's to-dos. An empty map without them.
        var noteDays = slotsByDay(this.drawnSlots())
        var sections = days.map(day => {
            var key = toISODate(day)
            var todos = grouped.byDate.get(key) || []
            var notes = noteDays.get(key) || []
            var rows = todos.length || notes.length
                ? this.placeNoteRows(todos.map(todo => this.renderWeekCard(todo)).join(""), notes.map(slot => this.renderWeekNoteCard(slot)).join(""))
                : `<p class="calendar-empty">Nothing due</p>`
            var heading = day.toLocaleDateString(undefined, { weekday: this.profile.weekdayFormat || "long", day: "numeric", month: "short" })
            return `
                <section class="week-day${key === todayKey ? " -today" : ""}${this.daySelectedClass(key, true)}"${dropTargetAttributes(key)}>
                    <h2${headingContextAttributes(todos.map(todo => todo.id), key)}${this.daySelectClick(key)}>${escapeHtml(heading)}</h2>
                    ${rows}
                </section>
            `
        }).join("")

        var first = days[0]
        var last = days[days.length - 1]
        var title = `${this.getDateString(first)} - ${this.getDateString(last)}`
        return `
            ${renderNavigation(title)}
            <section class="week-planner">${sections}</section>
            ${this.renderUndatedSection(grouped.undated, layout.limits)}${this.renderDatedNotesFooter()}
        `
    }

    /** drawnLayout *********************************************************************************************************************************
     * The week caps its undated section; the seven day columns are cards bounded by their day, and are drawn whole. The grouping by day rides      *
     * along as grouped.                                                                                                                            *
     ***********************************************************************************************************************************************/
    protected drawnLayout(todoList){
        return this.memoLayout("week", todoList, () => {
            var grouped = groupTodosByDate(todoList)
            return { groups: [{ key: "undated", heading: "No Due Date", todos: grouped.undated }], grouped: grouped }
        })
    }

    /** renderWeekCard ******************************************************************************************************************************
     * A to-do as a planner card, laid out in two stacked zones instead of the single list row: the head line carries the circle and the due time on   *
     * the left with the notebook pill right-aligned at its far end, and the title drops to its own line(s) spanning the full card width.               *
     * A card with no due time shows the circle and the pill on the head line, and the title still starts on the second, so the rhythm is the same.     *
     * The wiring is identical to renderTodoRow - same wrapper class, data-todo-id, drag/select/click/contextmenu handlers and the todo-checkbox /       *
     * todo-title / todo-notebook zone classes the panel's handlers key off - so click-to-open, circle behaviours, pill filter/move, drag & drop,        *
     * selection highlighting and the completed styling all carry over unchanged; only the layout differs. Including the mobile rule: a card is a to-do   *
     * row like any other, so on mobile it carries no draggable attribute and no drag handlers either, or Android's long press would start its own        *
     * native HTML5 drag from it and take the finger away from the panel's touch gesture (renderTodoRowHtml's header, and MOBILE.md 7).                    *
     ***********************************************************************************************************************************************/
    protected renderWeekCard(todo){
        var checkedString = todo.todo_completed ? "checked" : ""
        var mobile = !!(this.viewState && (this.viewState as any).isMobile)
        var checkboxHints = mobile ? "" : "&#10;Left click to tick/untick&#10;Right click to change due"
        var titleHint = mobile ? "" : ` title="Left click to show&#10;Right click to options&#10;Double click to new window"`
        var notebookHints = mobile ? "" : "&#10;Left click to filter by this&#10;Right click to move"
        var notebookString = todo.notebookTitle
            ? `<span class="todo-notebook" data-notebook-id="${escapeHtml(todo.parent_id)}" title="${escapeHtml(todo.notebookPath)}${notebookHints}">${escapeHtml(todo.notebookTitle)}</span>`
            : ""
        var total = Number(todo.checkboxTotal) || 0
        var percent = total ? Math.round((Number(todo.checkboxDone) || 0) / total * 100) : 0
        var progressTitle = total ? `${todo.checkboxDone}/${total} checkboxes done` : "No checkboxes inside"
        var time = todo.todo_due ? this.getTimeString(todo.todo_due) : ""
        var timeString = time ? `<span class="week-card-time">${escapeHtml(time)}</span>` : ""
        // The same rule renderTodoRowHtml's nativeDrag applies, spelled out here because a card builds its own tag:
        // no draggable attribute and no drag handlers on mobile, and everything else - selection included - unchanged.
        var draggableAttr = mobile ? "" : ` draggable="true"`
        var dragHandlers = mobile ? "" : `
                    ondragstart="onTodoDragStart(event, '${todo.id}')"
                    ondragend="onTodoDragEnd(event)"`
        return `
                <div class="todo -card${todo.todo_completed ? " -completed" : ""}" data-todo-id="${todo.id}"${draggableAttr}
                    onmousedown="onTodoRowMouseDown(event, '${todo.id}')"
                    onclick="onTodoRowClicked(event, '${todo.id}')"
                    ondblclick="onRowDoubleClicked(event, '${todo.id}')"
                    oncontextmenu="onTodoContextMenu(event, '${todo.id}')"${dragHandlers}>
                    <div class="week-card-head">
                        <input type="checkbox" class="todo-checkbox${total ? "" : " -plain"}" style="--percent: ${percent};" title="${escapeHtml(progressTitle)}${checkboxHints}"
                            onchange="onTodoChecked('${todo.id}', this.checked)" ${checkedString}>
                        ${timeString}
                        ${notebookString}
                    </div>
                    <a class="todo-title"${titleHint}>${escapeHtml(todo.title)}</a>
                </div>
            ` + this.renderLinesOf(todo.id, this.todoLinesOf(todo.id))
    }

    /** renderWeekNoteCard (2.11) *******************************************************************************************************************
     * A note drawn on a day of the planner (notes on dates): renderNoteRowHtml's row - the same data-note-id, the same select / open / new-window  *
     * / menu handlers, the display-only progress ring, never a drag - laid out as the week's two-zone card, with the slot's time (when the note    *
     * was created or last updated) in the head line where a to-do card shows its due time. The class carries both -note and -card, so the week     *
     * card's layout rules apply as they are and the note rules (no tick, no strike-through) as they are.                                           *
     ***********************************************************************************************************************************************/
    protected renderWeekNoteCard(slot){
        var note = slot.note
        var mobile = !!(this.viewState && (this.viewState as any).isMobile)
        var titleHint = mobile ? "" : ` title="Left click to show&#10;Right click to options&#10;Double click to new window"`
        var notebookHints = mobile ? "" : "&#10;Left click to filter by this&#10;Right click to move"
        var notebookString = note.notebookTitle
            ? `<span class="todo-notebook" data-notebook-id="${escapeHtml(note.parent_id)}" title="${escapeHtml(note.notebookPath)}${notebookHints}">${escapeHtml(note.notebookTitle)}</span>`
            : ""
        var total = Number(note.checkboxTotal) || 0
        var percent = total ? Math.round((Number(note.checkboxDone) || 0) / total * 100) : 0
        var progressTitle = total ? `${note.checkboxDone}/${total} checkboxes done` : "No checkboxes inside"
        // A carrier (2.12) is marked as renderNoteRowHtml marks one, and shows no time: its pseudo-due is the day's 23:59, which nobody wrote.
        var carrier = slot.carrier ? " -carrier" : ""
        var isTodo = slot.carrier && slot.isTodo ? ` data-is-todo="1"` : ""
        // A to-do's carrier card has the to-do's tick circle and completed look, as renderNoteRowHtml gives a to-do's carrier row.
        var todoCarrier = !!(slot.carrier && slot.isTodo)
        var completed = todoCarrier && note.todo_completed ? " -completed" : ""
        var circle = todoCarrier ? carrierTodoCircleHtml(note, mobile) : `<span class="note-progress${total ? "" : " -empty"}" style="--percent: ${percent};" title="${escapeHtml(progressTitle)}"></span>`
        var time = slot.carrier ? "" : `
                        <span class="week-card-time">${escapeHtml(this.getTimeString(slot.todo_due))}</span>`
        return `
                <div class="todo -note -card${carrier}${completed}" data-note-id="${note.id}"${isTodo}
                    onmousedown="onNoteRowMouseDown(event, '${note.id}')"
                    onclick="onNoteRowClicked(event, '${note.id}')"
                    ondblclick="onRowDoubleClicked(event, '${note.id}')"
                    oncontextmenu="onNoteContextMenu(event, '${note.id}')">
                    <div class="week-card-head">
                        ${circle}${time}
                        ${notebookString}
                    </div>
                    <a class="todo-title"${titleHint}>${escapeHtml(note.title)}</a>
                </div>
            ` + this.renderLinesOf(slot.id, slot.inlineLines)
    }
}

/** itemComparator **********************************************************************************************************************************
 * The comparator behind the profile's sorting (set in the profile editor; the header's picker gave its place to the quick filters in 2.10). It     *
 * orders items sharing a due time - and the notes group - by title, updated time or created time, ascending or descending.                         *
 ***************************************************************************************************************************************************/
export function itemComparator(sort){
    var field = sort && sort.field ? sort.field : "title"
    var directionFactor = sort && sort.direction === "desc" ? -1 : 1
    return (first, second) => {
        var result = 0
        if (field === "updated"){
            result = (Number(first.user_updated_time) || 0) - (Number(second.user_updated_time) || 0)
        } else if (field === "created"){
            result = (Number(first.user_created_time) || 0) - (Number(second.user_created_time) || 0)
        } else {
            result = String(first.title).localeCompare(String(second.title), undefined, { numeric: true, sensitivity: "base" })
        }
        return result * directionFactor
    }
}

/** fetchSectionNotes (2.11) ************************************************************************************************************************
 * The notes the Notes section shows, read and narrowed exactly as the section always has - the profile's criteria, the notebook filter, the quick  *
 * filters, the newest-updated notesLimit - and returned undrawn, as { notes, more, footerOnly, checkboxFilter, notesLimit }. Split out of          *
 * renderNotesSection so the notes on dates draw the very same set: the panel reads it once per render and hands it either to the section (the old  *
 * path, untouched) or, when the profile shows its notes on their days (notesOnDates), to the formatter through the view state.                     *
 *                                                                                                                                                  *
 * range (section 7 of the 2.11 brief) is the week planner's or the month grid's drawn days ({ fromMs, toMs }, drawnRange in noteSlots.js), which   *
 * the panel works out once per render for a profile drawing its notes on their days. It goes to getNotes with the profile's two switches, and on   *
 * the store path the set is then every note created or last updated on those days rather than the newest notesLimit: nothing is left out, so no    *
 * cap follows the quick filters and no footer is drawn. Off the store, and for the other formats, the set is the capped one, footer and all.       *
 ***************************************************************************************************************************************************/
export async function fetchSectionNotes(profile, viewState, range?){
    var notebooks = await getNotebookMap()
    var searchFilter = viewState ? viewState.searchFilter : null
    var searchCriteria = viewCriteria(profile.searchCriteria, searchFilter)
    // Same server side notebook narrowing as fetchTodos, so showing notes does not pull the vault
    var sectionFilterNotebook = viewState && viewState.notebookFilter ? notebooks.get(viewState.notebookFilter) : null
    // What the note store (2.7) reads this section by, as in fetchTodos: the criteria before the notebook clause, and the notebook as an id set.
    var storeView = { criteria: searchCriteria, notebooks: viewState && viewState.notebookFilter ? { key: viewState.notebookFilter, ids: notebookWithDescendants(notebooks, viewState.notebookFilter) } : null }
    if (sectionFilterNotebook && sectionFilterNotebook.title && !sectionFilterNotebook.title.includes('"')){
        searchCriteria = `${searchCriteria} notebook:"${sectionFilterNotebook.title}"`
    }
    var fast = viewState ? !!viewState.fastCheckboxCounts : false
    var useCache = viewState ? !!viewState.optimistic : false
    var fillCounts = viewState ? !!viewState.fillCounts : false
    // The notes section is panel-only (the overview markdown never renders it), so it always carries the
    // current view's key: a note created in this profile/notebook view shows here, but never leaks into
    // another view's notes section.
    var notesViewKey = viewKeyFor(profile.id, viewState ? viewState.notebookFilter : null)
    // The notes section renders after the to-dos, so it inherits no separate viewport estimate; its bodies
    // are fetched in list order (0), while the to-dos above it get the viewport-first ordering.
    // The section reads at most notesLimit notes, the most recently updated first; the panel raises the limit when "Show more" is clicked.
    var notesLimit = viewState && viewState.notesLimit ? viewState.notesLimit : 0
    // A notebook whose title cannot go into the query (it holds a double quote) leaves the criteria empty, which sends the section to the
    // capped listing. The notebook must then narrow the listing itself: filtered only afterwards, the cap would be spent on other notebooks.
    var listingNotebooks = viewState && viewState.notebookFilter && !(sectionFilterNotebook && sectionFilterNotebook.title && !sectionFilterNotebook.title.includes('"'))
        ? { key: viewState.notebookFilter, ids: notebookWithDescendants(notebooks, viewState.notebookFilter) }
        : null
    // A checkbox filter released (2.10): the section reads its candidates rather than the newest notesLimit (see getNotes), and the filter is
    // applied below, before the limit, so the limit and its footer count the notes that pass.
    // All three released (checkboxFilterShowsNothing): an ordinary capped read with every row skipped, so nothing is read and nothing is drawn.
    var quickFilters = viewState ? viewState.quickFilters || null : null
    var checkboxFilter = checkboxFilterActive(quickFilters)
    var showsNothing = checkboxFilterShowsNothing(quickFilters)
    var scanning = scanOptions(viewState, quickFilters)
    var noteRange = range && notesOnDates(profile) && (profile.displayFormat === "week" || profile.displayFormat === "month")
        ? { fromMs: range.fromMs, toMs: range.toMs, byCreated: !!profile.notesOnCreated, byUpdated: !!profile.notesOnUpdated }
        : null
    // The inline filter (2.12): on the note store the section is read by the ids of the notes with a matching line (inlineIds), so a match older
    // than the newest notesLimit is found; on the search and the listing the rows read are narrowed below. Without a filter, no option at all.
    var inlineView = inlineViewFor(profile, viewState)
    var inlineFilter = inlineView ? inlineView.filter : null
    // The carriers' read (fetchInlineNotes) asks for every note with a line this view draws, filter or not, by the same id set.
    var carrierRead = !!(viewState && viewState.inlineCarrierRead && inlineView)
    var inlineIds = carrierRead ? { key: `carriers|${InlineTagRules.filterKey(inlineFilter)}|g${inlineIndexGeneration()}${inlineViewKey(inlineView)}`, ids: new Set(inlineMatchingNoteIds(inlineView)) }
        : inlineIdsFor(inlineFilter, inlineView)
    var fetched = await getNotes(searchCriteria, fast, useCache, { range: noteRange, fillCounts: fillCounts, priorityStart: 0, viewKey: notesViewKey, keepMistypedRows: viewState ? !!viewState.keepMistypedRows : false, limit: notesLimit, listingNotebooks: listingNotebooks, storeView: storeView, ringsChangedOnly: viewState ? viewState.ringsChangedOnly || null : null, scan: scanning.scan, scanFilters: scanning.scan ? quickFilters : null, scanIsCurrent: scanning.scanIsCurrent, scanPass: scanning.scanPass, undrawn: showsNothing ? everyRowId : null, ...(inlineIds ? { inlineIds: inlineIds } : {}) })
    var notes = fetched.notes
    for (var note of notes){
        var notebook = notebooks.get(note.parent_id)
        note.notebookTitle = notebook ? notebook.title : ""
        note.notebookPath = notebook ? notebook.path : ""
    }
    var notebookFilter = viewState ? viewState.notebookFilter : null
    if (notebookFilter){
        var allowedNotebooks = notebookWithDescendants(notebooks, notebookFilter)
        notes = notes.filter(note => allowedNotebooks.has(note.parent_id))
    }
    var more = fetched.more
    if (showsNothing){
        notes = []
        more = false
    } else if (checkboxFilter){
        var judged = judgeCheckboxRows(notes, quickFilters)
        reportUnread(viewState, judged.unreadIds)
        // The limit keeps the most recently updated of the notes that pass, in the order the store and the listing keep them (newest first, then
        // the id descending), and anything past it is "more" - as is whatever the search's bound left unread (fetched.more). The inline filter
        // (2.12) narrows them first, after the judgement and before the limit, as it does the to-dos.
        notes = narrowSectionNotes(judged.shown, inlineView, carrierRead).sort((first, second) => (second.user_updated_time - first.user_updated_time) || (first.id < second.id ? 1 : first.id > second.id ? -1 : 0))
        if (notesLimit && notes.length > notesLimit && !fetched.ranged){
            more = true
            notes = notes.slice(0, notesLimit)
        }
    } else {
        // No checkbox filter: the inline filter (2.12) alone, on the rows the fetch read (on the store already only the matching ones).
        notes = narrowSectionNotes(notes, inlineView, carrierRead)
    }
    if (viewState && viewState.sort){
        notes.sort(itemComparator(viewState.sort))
    }
    // A search cut short by the scan's bound before any of its notes passed still has more to offer (2.10): the section is drawn with its footer
    // alone, so "show more" can raise the bound, and the view is not empty to the "Results outside current filters" peek, which reads this "".
    var footerOnly = !notes.length && checkboxFilter && more
    return { notes: notes, more: more, footerOnly: footerOnly, checkboxFilter: checkboxFilter, notesLimit: notesLimit }
}

// The section's inline narrowing (2.12): the filter's, or for the carriers' read every note with a line this view draws.
function narrowSectionNotes(notes, inlineView, carrierRead){
    if (!carrierRead) return narrowToInlineMatches(notes, inlineView)
    return notes.filter(note => inlineLinesMatching(note.id, inlineView).length > 0)
}

/** fetchInlineNotes (2.12) *************************************************************************************************************************
 * The notes that bring their inline-tag lines into this render (decision 7): every note with a line the view draws, read by the Notes section's   *
 * own fetch - so the notebook filter, the excluded notebooks, the rest of the typed search (on the search path the rows the search answered,       *
 * narrowed) and the checkbox filters still hide a note with its lines - but whatever the profile's "Show regular notes" says and, on the note      *
 * store, by the ids of those notes rather than the newest notesLimit, so a match past the 1,000 newest is found. null when the view draws no line. *
 ***************************************************************************************************************************************************/
export async function fetchInlineNotes(profile, viewState){
    if (!inlineViewFor(profile, viewState)) return null
    return await fetchSectionNotes(profile, { ...viewState, inlineCarrierRead: true })
}

/** renderNotesMoreFooter (2.11) ********************************************************************************************************************
 * The footer of a capped notes set, as the Notes section has always drawn it below its rows; split out so the notes on dates draw the same one,    *
 * once, at the end of the list. "" when nothing was left out.                                                                                      *
 ***************************************************************************************************************************************************/
function renderNotesMoreFooter(fetched){
    var notes = fetched.notes
    // A capped section says so, and offers the next batch; search and the notebook filter reach any note directly. Under a checkbox filter the
    // count is what is shown: a search cut by its bound can leave fewer notes than the limit on screen.
    return fetched.footerOnly
        ? `<p class="notes-more-message">None of the most recently updated notes passes the filters. Search or pick a notebook to find others, or
            <button type="button" class="notes-more-button" onclick="onShowMoreNotesClicked()">show more</button></p>`
        : fetched.more
        ? `<p class="notes-more-message">Showing the ${formatCount(fetched.checkboxFilter ? notes.length : fetched.notesLimit)} most recently updated notes. Search or pick a notebook to find others, or
            <button type="button" class="notes-more-button" onclick="onShowMoreNotesClicked()">show more</button></p>`
        : ""
}

/** renderNotesSection ******************************************************************************************************************************
 * The regular notes matching the profile, as their own group in the panel. Notes have no due date or completion, so the circle only shows the       *
 * checkbox progress of the note and cannot be ticked.                                                                                              *
 ***************************************************************************************************************************************************/
export async function renderNotesSection(profile, viewState){
    var fetched = await fetchSectionNotes(profile, viewState)
    var notes = fetched.notes
    // A view that draws inline-tag lines (2.12) draws its section with them; every other view takes the path below, untouched.
    if (viewState && viewState.inlineSection) return renderInlineNotesSection(fetched, viewState.inlineSection, viewState)
    if (!notes.length && !fetched.footerOnly) return ""
    // The row markup lives in the shared renderNoteRowHtml so the read-only "results outside current filters"
    // peek can reuse it for its note items. isMobile is carried in the view state (see panel.ts) and drops the
    // desktop-only hover action hints (a note's progress ring is display-only, so only its title and notebook
    // pill carry action lines); selectable stays true here so ordinary Notes-section rows are unchanged.
    var mobile = !!(viewState && viewState.isMobile)
    var rows = notes.map(note => renderNoteRowHtml(note, { mobile: mobile })).join("")
    var moreFooter = renderNotesMoreFooter(fetched)
    return `
        <section class="notes-section">
            <h2>Notes</h2>
            ${rows}
            ${moreFooter}
        </section>
    `
}

/** renderInlineNotesSection (2.12) *****************************************************************************************************************
 * The Notes section of a view that draws inline-tag lines: the notes' undated lines that found no row in the list (getInlineSection) hang under the *
 * note's own row here, and under a filter a row that hosts none is not drawn (decision 2). A note with such lines and no row here - the profile    *
 * hides its notes, draws them on their days, or the note is past the newest 1,000 - gets a CARRIER at the end of the section, which then exists for *
 * its carriers alone. `fetched` is the section's own read, or null when the profile draws no Notes section; "" when nothing is left to draw.         *
 ***************************************************************************************************************************************************/
export function renderInlineNotesSection(fetched, inline, viewState){
    var mobile = !!(viewState && viewState.isMobile)
    var budget = viewState ? viewState.inlineDraw || null : null
    var pending = new Map(inline.lines)
    var rows = ""
    for (var note of fetched ? fetched.notes : []){
        var lines = pending.get(note.id) || null
        pending.delete(note.id)
        if (inline.prune && !lines) continue
        rows += renderNoteRowHtml(note, { mobile: mobile }) + renderInlineLinesHtml(note.id, lines, { mobile: mobile, budget: budget, noteLines: inline.noteLines ? inline.noteLines.get(note.id) : null })
    }
    pending.forEach((lines, id) => {
        var record = inline.records.get(id)
        if (!record) return
        rows += renderNoteRowHtml(record, { mobile: mobile, carrier: true }) + renderInlineLinesHtml(id, lines, { mobile: mobile, budget: budget, noteLines: inline.noteLines ? inline.noteLines.get(id) : null })
    })
    var footerOnly = !!(fetched && fetched.footerOnly)
    if (!rows && !footerOnly) return ""
    var moreFooter = fetched ? renderNotesMoreFooter(fetched) : ""
    return `
        <section class="notes-section">
            <h2>Notes</h2>
            ${rows}
            ${moreFooter}
        </section>
    `
}

/** renderPeekRows **********************************************************************************************************************************
 * The row body shared by the ordinary peek and its deep last-resort tier: the notebook pill needs notebookTitle/notebookPath, attached here the same   *
 * way fetchTodos / renderNotesSection do, then the first 15 hits are drawn in the API's order and anything beyond is summarised in a "…and N more"       *
 * footer (N gets a trailing "+" when the API reported still more beyond the 50 fetched). Each hit is drawn in its own kind: a to-do as a to-do row       *
 * (draggable:false keeps it from being a drag-reschedule source, and it carries no drop target either), and a regular note (is_todo falsy) as a note     *
 * row - the display-only progress circle the panel's Notes section uses, with no tickable checkbox and no to-do-completion menu, so ticking a non-to-do  *
 * is impossible. Both are read-only: selection is suppressed the same way for both. Click-to-open and the notebook pill carry over from the shared row   *
 * markup. Returns { rows, footer } so the caller can wrap them under whichever heading the tier calls for.                                              *
 ***************************************************************************************************************************************************/
function renderPeekRows(items, hasMore, notebooks, mobile){
    for (var item of items){
        var notebook = notebooks.get(item.parent_id)
        item.notebookTitle = notebook ? notebook.title : ""
        item.notebookPath = notebook ? notebook.path : ""
    }
    var shown = items.slice(0, 15)
    var rows = shown.map(item => item.is_todo
        ? renderTodoRowHtml(item, item.title, { mobile: mobile, draggable: false })
        : renderNoteRowHtml(item, { mobile: mobile, selectable: false })
    ).join("")
    var footer = ""
    if (items.length > shown.length){
        var moreCount = items.length - shown.length
        footer = `<p class="outside-results-message">…and ${moreCount}${hasMore ? "+" : ""} more matches</p>`
    }
    return { rows: rows, footer: footer }
}

/** renderOutsideResultsSection *********************************************************************************************************************
 * The read-only peek shown below an empty filtered view, composed server side in the panel render path. It is only ever called when the search box has *
 * text AND the fully-filtered view came out empty (the caller decides that; see refreshPanelData), and it lays its hits out as a FLAT list - no         *
 * due-date grouping. The search text is user input, so it is escaped everywhere it is interpolated. Nothing here writes a setting, a profile or the      *
 * notebook picker: it is a pure read. It resolves a three-tier cascade, running at most one extra search per tier only until one produces rows:         *
 *   1. Results outside current filters - one unfiltered search (searchOutsideFilters) that lifts the profile's filters but STILL respects the Excluded-  *
 *      notebooks boundary. Any hits: a "nothing matched in your filters" line, a group-style heading with the count, up to 15 rows, and a footer.        *
 *   2. Results in excluded notebooks - only when tier 1 came out empty, ONE more verbatim search (searchExcludedNotebooks) that does NOT respect the     *
 *      exclusion, so a note deliberately hidden in an excluded notebook can still be found by explicit name-hunting. Because tier 1 was empty, every hit *
 *      here lives in an excluded notebook, so it is headed as such (a muted deeper tier) below the same "nothing matched in your filters" line.          *
 *   3. Nothing anywhere - only when BOTH searches came up empty is the "No matches ... anywhere." line shown, and only then is it truthful.              *
 ***************************************************************************************************************************************************/
export async function renderOutsideResultsSection(profile, viewState, searchText){
    var fast = viewState ? !!viewState.fastCheckboxCounts : false
    // Mirror getTodos/getNotes: reuse the query-keyed caches on the optimistic / fill re-renders so the
    // fast-paint -> fill -> optimistic sequence of one refresh costs a single search per tier. Both tiers lay
    // their hits out as a flat capped list (no viewport grouping), so bodies are fetched in list order (no
    // priorityStart bias).
    var useCache = viewState ? !!viewState.optimistic : false
    var fillCounts = viewState ? !!viewState.fillCounts : false
    var searchOpts = { fillCounts: fillCounts, priorityStart: 0 }
    var escaped = escapeHtml(searchText)
    var mobile = !!(viewState && viewState.isMobile)
    var nothingHereLine = `<p class="outside-results-message">Nothing in current filters matches "${escaped}".</p>`

    // Tier 1: the ordinary peek (profile filters lifted, exclusions respected).
    var found = await searchOutsideFilters(searchText, fast, useCache, searchOpts)
    var items = found.items || []
    if (items.length){
        var peek = renderPeekRows(items, found.hasMore, await getNotebookMap(), mobile)
        return `
        <section class="outside-results">
            ${nothingHereLine}
            <h2 class="outside-results-heading">Results outside current filters (${items.length})</h2>
            ${peek.rows}
            ${peek.footer}
        </section>
    `
    }

    // Tier 2: the deep last-resort tier (exclusions NOT respected), reached ONLY because tier 1 was empty, so
    // this is the single extra search the cascade allows and every hit necessarily lives in an excluded notebook.
    var deep = await searchExcludedNotebooks(searchText, fast, useCache, searchOpts)
    var deepItems = deep.items || []
    if (deepItems.length){
        var deepRows = renderPeekRows(deepItems, deep.hasMore, await getNotebookMap(), mobile)
        return `
        <section class="outside-results">
            ${nothingHereLine}
            <h2 class="outside-results-heading -excluded">Results in excluded notebooks (${deepItems.length})</h2>
            ${deepRows.rows}
            ${deepRows.footer}
        </section>
    `
    }

    // Tier 3: nothing in either search - now the "anywhere" line is the whole truth.
    return `
        <section class="outside-results">
            <p class="outside-results-message">No matches for "${escaped}" anywhere.</p>
        </section>
    `
}

/** renderRevealedNoteSection ***********************************************************************************************************************
 * The pinned single row behind cockpit.revealNote's last step: a note another plugin asked the panel to show which the active profile cannot list -   *
 * a plain note in a to-dos-only profile, a completed to-do the completed switches hide, an item the profile's own searchCriteria excludes, or a note   *
 * living in an excluded notebook. It is the SAME read-only row the "results outside current filters" peek draws (renderPeekRows: not draggable, not    *
 * selectable, a to-do drawn as a to-do and a note as a note), under its own heading so the user can tell why it is there, and it takes the muted       *
 * -excluded heading variant when the note is inside an excluded notebook - the one case where the panel is showing something the user has deliberately *
 * hidden, and should say so.                                                                                                                          *
 *                                                                                                                                                     *
 * It runs NO search: the record was read once by the reveal itself and is passed in. A copy is drawn, because renderPeekRows attaches the notebook     *
 * title/path onto the items it is given and the pinned record outlives this render.                                                                    *
 ***************************************************************************************************************************************************/
export async function renderRevealedNoteSection(note, viewState){
    var mobile = !!(viewState && viewState.isMobile)
    var notebooks = await getNotebookMap()
    var excluded = await getExcludedNotebookIdSet()
    var peek = renderPeekRows([{ ...note }], false, notebooks, mobile)
    var excludedVariant = excluded.has(note.parent_id) ? " -excluded" : ""
    return `
        <section class="outside-results">
            <h2 class="outside-results-heading${excludedVariant}">Revealed - outside current filters (1)</h2>
            ${peek.rows}
        </section>
    `
}

/** formats *****************************************************************************************************************************************
 * This convenience dict stores all formats using their names as keys                                                                               *
 ***************************************************************************************************************************************************/
export var formats = {
    'basic': BasicFormat,
    'interval': IntervalFormat,
    'date': DateFormat,
    'month': MonthFormat,
    'week': WeekFormat,
}

/** calendarFormats *********************************************************************************************************************************
 * The formats that show a calendar, and so need to be told which month or week is on screen and can be navigated                                    *
 ***************************************************************************************************************************************************/
export var calendarFormats = {
    'month': 'month',
    'week': 'week',
}

/** isCalendarFormat ********************************************************************************************************************************
 * Whether the given profile is showing one of the calendar views                                                                                   *
 ***************************************************************************************************************************************************/
export function isCalendarFormat(profile){
    return !!calendarFormats[profile ? profile.displayFormat : null]
}

/** stepCalendarAnchor ******************************************************************************************************************************
 * Moves the anchor by whole months or whole weeks, depending on which calendar the profile is showing                                               *
 ***************************************************************************************************************************************************/
export function stepCalendarAnchor(profile, anchorISO, delta){
    var anchor = fromISODate(anchorISO)
    if (profile && profile.displayFormat === 'week'){
        return toISODate(addDays(anchor, 7 * delta))
    }
    return toISODate(addMonths(anchor, delta))
}

/** defaultFormatName *******************************************************************************************************************************
 * The format used when a profile asks for a format that does not exist                                                                             *
 ***************************************************************************************************************************************************/
const defaultFormatName = 'interval'

/** getFormatter ************************************************************************************************************************************
 * Returns the formatter for the given profile and output format. Profiles are stored as free form JSON, so an unknown format name falls back to the *
 * default rather than crashing the refresh.                                                                                                        *
 ***************************************************************************************************************************************************/
export function getFormatter(profile, outputFormat, viewState?){
    var format = formats[profile.displayFormat] || formats[defaultFormatName]
    return new format(profile, outputFormat, viewState)
}

/** notesOnDates (2.11) *****************************************************************************************************************************
 * Whether the panel draws this profile's notes on their days among the to-dos instead of as the Notes section: notes shown, either switch on       *
 * ("Show each note on the day it was created" / "... last updated"), and a format with dates. The basic list has none and keeps the section; an    *
 * unknown format is drawn as the default one (getFormatter above), so it is judged as that one.                                                    *
 ***************************************************************************************************************************************************/
export function notesOnDates(profile){
    if (!profile || !profile.showNotes || !(profile.notesOnCreated || profile.notesOnUpdated)) return false
    return (formats[profile.displayFormat] || formats[defaultFormatName]) !== BasicFormat
}

