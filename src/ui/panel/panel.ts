/** README ******************************************************************************************************************************************
 * The Cockpit panel. On desktop it is shown beside the note list; on mobile Joplin shows it as a tab in the plugin panel dialog, which is opened    *
 * from the built in toolbar button of the note screen.                                                                                             *
 ***************************************************************************************************************************************************/

/** Imports ****************************************************************************************************************************************/
import joplin from "api";
import { checkboxCategoryShown, focusNewItemEditor, getAllTags, getExcludedNotebookIdSet, getNotebookMap, invalidateNotebookMap, invalidateTagsCache, knownCheckboxCounts, notebookWithDescendants, openTodo, readCheckboxCounts, ringBodiesDeferred, searchTitleSuggestions, setTodoCompleted, setTodoDueDates, setTodoDuesPerId } from "../../core/joplin";
import { clearOptimisticItem, clearTodoCompletionOverride, finalizeOverlay, hasPendingItemOverlay, removeOptimisticItem, revalidateOptimisticInserts, setTodoCompletionOverride, upsertOptimisticItem, viewKeyFor } from "../../core/optimistic";
import { EXCLUDED_NOTEBOOKS_KEY, EXCLUDED_NOTEBOOK_IDS_KEY, canonicalTextFromIds, parseExcludedIds } from "../../core/exclusion";
import { countPaint, countRender, logRefresh, snapshot } from "../../core/instrument";
import { applyAlarmCleared, applyAlarmSet, getAlarmInitialFields, openAlarmDialog } from "../alarm/alarm";
import { afterOwnWrite, beginPanelRedraw, catchUpNoteStore, recordPanelRedraw, redrawStamp, refreshInterfaces, scheduleOverview, scheduleReconcile, startOwnWrite, storeServesAction } from "../../core/timer";
import { applyLocalCreate, applyLocalRemoval, applyLocalWrite, isReady as isStoreReady, pollNow } from "../../core/noteStore";
import { getSyncStatus } from "../../core/syncStatus";
import { createProfile, getAllProfiles, getProfile, updateProfile } from "../../core/database";
import { getEditorInitial, openDeleteDialog, openEditor } from "../editor/editor";
import { INLINE_LINES_PER_RENDER, TODO_DRAW_BUDGET, TODO_SECTION_BATCH, checkboxFilterActive, completedSwitches, escapeHtml, fetchInlineNotes, fetchSectionNotes, getFormatter, inlineLinesMatching, inlineViewFor, isCalendarFormat, notesOnDates, renderCheckboxScanLine, renderInlineLinesCapFooter, renderInlineNotesSection, renderInlineTagScanLine, renderNotesSection, renderOutsideResultsSection, renderRevealedNoteSection, stepCalendarAnchor } from "../../core/formats";
import { openInlineLine, setInlineLineChecked } from "../../core/inlineLineActions";
import { inlineIndex, inlineIndexPending, inlineSyntax, isInlineTagsEnabled, setInlineViewProbe } from "../../core/inlineTagIndex";
import { toISODate, fromISODate } from "../../core/calendar";
import { forgetCurrentProfileID, getCreateButtonClickRoute, getCreateButtonRightClickRoute, getCurrentProfileID, getCustomCss, getDayStartTime, setCurrentProfileID, gestureTraceAvailable, gestureTraceSettingKey, isNewTodoDueOnSelectedDay } from "../../core/settings";
import { buildThemeCss } from "../../core/theme";
import { appVersionAtLeast, isMobile } from "../../core/platform";
import { isSettingsNoteConnected } from "../../core/settingsSync";
import { isDialogOpen, openPluginDialog, resetOverlayGuard, setOverlayGuard } from "../../core/dialog";
import { panelTemplate } from "./panelTemplate";
import { applyPinChange, pinInCockpit, pinTargetAttribute, withPinnedSection } from "../../core/pinned";
import { iconButton, icons } from "../icons";
// The pure "drop between rows" date math (window.CockpitBetween is unused in this bundle; the require pulls the same UMD
// file the Node harness unit-tests, so the drop path and the tests share one implementation). Webpack bundles it in.
const { sequenceBetween, betweenBounds } = require("../../core/between");
const { drawnRange } = require("../../core/noteSlots");
// The inline-tag rules (2.12): the typed search split into what Joplin reads and the inline filter (parseQuery), and a tag's kind for the
// dropdown's names (kindOf). The same UMD file the index, the formats and the harness use.
const InlineTagRules = require("../../core/inlineTags");
// The list's line rules (2.12): a tick checks the drawn line's twins (twinOf) before patching the index early.
const InlineLinesRules = require("../../core/inlineLines");

/** Variable Declaration ***************************************************************************************************************************/
var panel = null;
var lastRenderedHtml = null;

/** Scroll position (source of truth for mobile) ********************************************************************************************************
 * On desktop the panel webview keeps the scroll position in its own module state (setHtml leaves it alone). On mobile every setHtml is a FULL WEBVIEW  *
 * RELOAD that destroys that module state, so the plugin holds the position instead: the webview posts it (throttled) as scrollChanged, and every render *
 * embeds it as data-scroll-top so the reloaded webview can restore it. renderNonce tags each render; a scrollChanged carrying an old nonce (a late post *
 * from the outgoing webview) is dropped, which is what keeps the deliberate resets below robust. Deliberate view changes (profile, notebook, search,    *
 * sort, quick filter, calendar) set lastScrollTop = 0 before their refresh, so both platforms start those at the top.                                  *
 ***************************************************************************************************************************************************/
var lastScrollTop = 0
var renderNonce = 0

/** refreshGeneration (out-of-order paint guard) ****************************************************************************************************
 * A monotonically increasing id stamped on every refreshPanelData run. refreshPanelData awaits many data calls (search, note bodies, notebook map)  *
 * before it paints, and it is entered from many uncoordinated triggers (a profile switch, the periodic timer, a sync event, an onNoteChange, the     *
 * background count-fill), so two runs can overlap and finish in the wrong order - a slow older run resolving last would otherwise setHtml its stale   *
 * markup over a newer run's paint. Each run captures the current value; just before it would paint it checks the value is still current and discards  *
 * itself if a newer run has since started. Any note bodies a discarded run fetched still warm the shared cache, so the newer run keeps that work.     *
 ***************************************************************************************************************************************************/
var refreshGeneration = 0

/** Row-height estimate for viewport-first body fetching ******************************************************************************************
 * The background checkbox-count pass fetches the note bodies nearest the viewport first. The host holds the scroll position in pixels (lastScrollTop) *
 * but the body fetch works in row indices, so this rough per-row height converts one to the other. It is only a hint that biases fetch order when the *
 * per-refresh body-fetch cap truncates a large set; being an estimate, a fixed value is enough (rows vary a little and headings add slack).           *
 ***************************************************************************************************************************************************/
const rowHeightEstimate = 40

/** estimateFirstVisibleIndex **********************************************************************************************************************
 * The approximate index of the first row inside the viewport, from the host-held scroll position, with a couple of rows of slack above so a row       *
 * straddling the top edge is still fetched early. Clamped at 0.                                                                                       *
 ***************************************************************************************************************************************************/
function estimateFirstVisibleIndex(){
    var index = Math.floor((Number(lastScrollTop) || 0) / rowHeightEstimate) - 2
    return index > 0 ? index : 0
}

/** searchFocused (mobile hold) *********************************************************************************************************************
 * True while the mobile search field has focus. refreshPanelData skips its setHtml then, because on mobile a setHtml is a full webview reload that      *
 * would wipe the input, caret, suggestion list and soft keyboard mid-typing. The webview posts searchFocusChanged on focus/blur; the held refresh runs  *
 * on blur. Desktop never posts it (it keeps its module-state draft restore), and the guard is mobile-gated, so desktop is unaffected.                   *
 ***************************************************************************************************************************************************/
var searchFocused = false

/** openOverlayState (mobile overlay reload-survival) ***********************************************************************************************
 * A small, fully rebuildable descriptor of the in-panel overlay (notebook / tag / alarm picker) that is currently open, or null when none is. The     *
 * webview posts it on open and on throttled input changes (['overlayState', descriptor]); the host clears it when the overlay closes (the dialogGuard  *
 * false path). It exists because on mobile the panel WebView can be reloaded by the HOST at any time - an Android renderer-process kill under sync     *
 * load remounts it and re-serves the last document Joplin held, which is the PRE-overlay snapshot (the refresh guard blocked any newer setHtml while    *
 * the overlay was up). That reload wipes the overlay, and the plugin's guard cannot help: the reload is host-initiated, not a Cockpit setHtml. So the   *
 * host holds the descriptor and, on the fresh webview's dialogGuardReset, re-renders once with it embedded (see refreshPanelData / the dialogGuardReset *
 * handler) so the reloaded webview can reconstruct the overlay. Null on desktop (overlays are mobile-only), so desktop never embeds or reconstructs.    *
 ***************************************************************************************************************************************************/
var openOverlayState = null

/** openSearchState (mobile search reload-survival) *************************************************************************************************
 * The same mechanism as openOverlayState, for the IN-PROGRESS SEARCH: { draft, caret, marks, filter, filterCaret, focus }, or null when the field is *
 * not being worked in. The webview posts it (throttled) as the user types, marks and narrows, and clears it on every commit and on a genuine         *
 * departure, so it only ever describes an uncommitted interaction. A host-initiated reload - the Android renderer kill - destroys the webview's own   *
 * copy of all of that, and a reloaded document renders only the last COMMITTED filter, so without this the typed query, the open dropdown and any     *
 * marks in it were simply gone.                                                                                                                       *
 *                                                                                                                                                     *
 * It rides on its OWN channel, with no dialogGuard involvement: the dropdown opens and closes on every keystroke, so bracketing it with the guard      *
 * would risk leaving refreshes paused forever, and the guard would be redundant anyway (the search-focus hold above already pauses them). Null on      *
 * desktop - the webview only posts it on mobile - so the desktop markup is unchanged.                                                                  *
 ***************************************************************************************************************************************************/
var openSearchState = null

/** editorNoteID (the row highlight follows the main editor) ****************************************************************************************
 * The id of the note the MAIN window's editor/viewer is showing, or "" when none is - including when Joplin's own note list holds SEVERAL notes      *
 * selected, where no single note is open. The panel highlights that row, so its highlight tracks the editor wherever the note was opened from (a      *
 * Cockpit row, the note list, a link). The value is held HERE rather than in the webview because on mobile every render is a full webview reload that *
 * destroys module state; a freshly loaded webview asks for it back (getEditorNote) and the host pushes every change (editorNoteChanged).              *
 *                                                                                                                                                    *
 * It sits outside the refresh lanes on purpose: a selection change mutates no note and changes no markup, so it issues no search, no data call and no *
 * render - only the message. Notes opened in a SECONDARY Joplin window arrive here as ordinary selection changes (Joplin keeps one store whose        *
 * top-level selection belongs to the focused window); they are filtered in the webview, which is the only side that can read which window has focus.  *
 ***************************************************************************************************************************************************/
var editorNoteID = ""

/** trackEditorNoteSelection ************************************************************************************************************************
 * Handles workspace.onNoteSelectionChange: records which note the editor now holds and pushes it to the panel webview. An unchanged selection is     *
 * dropped rather than pushed - Joplin re-emits the selection whenever the focused window changes, and the push collapses the panel's multi-selection *
 * onto the open note, which must only happen when the editor genuinely moved to another note.                                                        *
 *                                                                                                                                                    *
 * The push is FIRE AND FORGET, so a rejected one has to be caught off what the call RETURNS - an ordinary promise, not the sandbox proxy, so         *
 * reading .catch off it is safe; the proxy rule binds the joplin.* chain, and that stays one uninterrupted read-and-call. The try/catch below        *
 * can only ever see a synchronous throw, so without that the rejection escapes as an unhandled rejection. The API types the call as void even        *
 * though the proxy always answers with a promise, hence the any (see notifyPanel).                                                                   *
 *                                                                                                                                                    *
 * The rejection this site actually meets is benign and expected: the webview registers its message handler only once its script has run, so a        *
 * selection change during panel startup is pushed into a view that cannot receive it yet - the host logs that itself, and the fresh webview          *
 * asks for the id back (getEditorNote) anyway, so it is swallowed rather than logged a second time.                                                  *
 ***************************************************************************************************************************************************/
export function trackEditorNoteSelection(noteIDs){
    var ids = Array.isArray(noteIDs) ? noteIDs : []
    var id = ids.length === 1 ? String(ids[0] || "") : ""
    if (id === editorNoteID) return
    editorNoteID = id
    if (!panel) return
    try {
        var posted: any = joplin.views.panels.postMessage(panel, ['editorNoteChanged', id])
        if (posted && posted.catch) posted.catch(function(){})
    } catch (error) {
        console.warn("Cockpit: could not tell the panel which note is open", error)
    }
}

/** getEditorNoteID *********************************************************************************************************************************
 * The id of the note the main editor is showing, for the one caller outside this file that needs it: the settings note's write gate. A plugin PUT   *
 * evicts the mobile editor mid-edit, so the settings note is never written while it is the note open there (src/core/settingsSync.ts).              *
 ***************************************************************************************************************************************************/
export function getEditorNoteID(){
    return editorNoteID
}

/** calendarViewState *******************************************************************************************************************************
 * Which month or week the calendar views are showing, and which day is selected. This is where the user has navigated to rather than a setting, so   *
 * it is kept in memory and starts again at today whenever the plugin restarts or the profile changes.                                               *
 * It has to live here rather than in the webview because the panel markup is regenerated from scratch on every refresh.                             *
 ***************************************************************************************************************************************************/
var calendarViewState = { anchor: toISODate(new Date()), selectedDate: null }

/** resetCalendarViewState **************************************************************************************************************************/
function resetCalendarViewState(){
    calendarViewState = { anchor: toISODate(new Date()), selectedDate: null }
}

/** notebookFilter **********************************************************************************************************************************
 * The notebook the panel is filtered to, as a notebook ID, or an empty string for all notebooks. Like the calendar view state this is where the      *
 * user has navigated to rather than a setting, so it lives in memory and starts again at "all notebooks" when the plugin restarts or the profile     *
 * changes.                                                                                                                                          *
 ***************************************************************************************************************************************************/
var notebookFilter = ""

/** lastViewportHeight ******************************************************************************************************************************
 * The panel webview's own inner height, as it last reported it (['viewportHeight', n], posted on load and on a throttled resize). Used for ONE       *
 * thing: giving the notebook picker dialog a fixed pixel height (see pickNotebook). Zero until a webview has reported, which is the state every      *
 * harness run and every pre-2.6 webview is in - the picker falls back to a sensible constant there, so nothing depends on the message arriving.      *
 ***************************************************************************************************************************************************/
var lastViewportHeight = 0

/** pickerDialogHeight ******************************************************************************************************************************
 * The fixed height, in pixels, of the notebook picker dialog's content. Roughly five-eighths of the panel's viewport, clamped so a tiny window does  *
 * not produce a dialog with three visible rows (a floor that itself yields to a window too short to hold it) and a tall one does not produce a strip *
 * taller than the screen. The FIXED part is the point: Joplin   *
 * watches the content box with a ResizeObserver and re-centres the frame on every change, so a list that shrinks while the user filters made the      *
 * dialog jump. A height that never changes removes the jump, and because the frame is centred, a tall dialog is also the only way to put its top edge  *
 * near the top of the window.                                                                                                                        *
 ***************************************************************************************************************************************************/
const pickerViewportFraction = 0.62
const pickerHeightMin = 360
const pickerHeightMax = 880
const pickerHeightFallback = 420

// How much of the panel's viewport the dialog's OWN chrome takes beyond the content box: Joplin's button bar and the
// modal layer's margins, plus the toolbar rows the panel does not see. The floor below yields to this, so a short
// window never gets a dialog whose top edge (title and filter box) is clipped off the screen by the centring.
const pickerWindowReserve = 140

function pickerDialogHeight(){
    if (!lastViewportHeight) return pickerHeightFallback
    var floor = Math.min(pickerHeightMin, lastViewportHeight - pickerWindowReserve)
    return Math.min(pickerHeightMax, Math.max(floor, Math.round(lastViewportHeight * pickerViewportFraction)))
}

/** searchFilter ************************************************************************************************************************************
 * A search string appended to the profile's search criteria, supporting the full Joplin search syntax (tag:, notebook:, plain words). Empty for no  *
 * extra filtering. Held in memory for the same reason as the notebook filter.                                                                       *
 ***************************************************************************************************************************************************/
var searchFilter = ""

/** getPanelSearchFilter ****************************************************************************************************************************
 * The committed search text, for the refresh triggers (2.7): with the profile's own criteria it decides whether the note store can answer the      *
 * panel's view, the question allConsumersStoreServed in timer.ts asks before each trigger picks its path.                                          *
 ***************************************************************************************************************************************************/
export function getPanelSearchFilter(){
    return searchFilter
}

/** searchParts / getPanelSearchRest / getPanelInlineFilter (2.12) **********************************************************************************
 * The committed search split in two (parseQuery in core/inlineTags.js): `rest`, what Joplin reads, and `filter`, the inline-tag terms Cockpit     *
 * answers from its own index (`@Slava`, `+AB`, `#Proj`, `from:`, `to:`, `box:`), or null. The typed text itself stays what it always was - the    *
 * field shows it, "Save view into" saves it as panelSearch, the header baseline and the asterisk compare it - and only what QUERIES or ROUTES     *
 * reads `rest`: the two fetches (through the view state), the triggers (storeServedConsumers in timer.ts), isLocallyEvaluableView, the           *
 * outside-filters peek. So a view whose text is inline terms alone has an empty rest and stays on the note store, as if nothing were typed.        *
 *                                                                                                                                                  *
 * One derivation, kept beside the text and made again only when one of its inputs moves: the text (a commit, a profile's panelSearch, a reveal's  *
 * clear), the switch, the compiled syntax (a pattern setting), or the local day (`from:today` names another day after midnight; the redraw stamp's *
 * day already makes the tick draw then). With the switch off nothing is parsed at all: rest IS the text, so every query, route and cache key is    *
 * the one 2.11.1 built.                                                                                                                            *
 ***************************************************************************************************************************************************/
var searchPartsMemo = { typed: null, syntaxKey: "", today: "", parts: { rest: "", filter: null } }

function searchParts(): { rest: string, filter: any } {
    if (!isInlineTagsEnabled()) return { rest: searchFilter, filter: null }
    var syntax = inlineSyntax()
    var today = toISODate(new Date())
    if (searchPartsMemo.typed !== searchFilter || searchPartsMemo.syntaxKey !== syntax.key || searchPartsMemo.today !== today){
        searchPartsMemo = { typed: searchFilter, syntaxKey: syntax.key, today: today, parts: InlineTagRules.parseQuery(searchFilter, syntax, true, today) }
    }
    return searchPartsMemo.parts
}

export function getPanelSearchRest(): string {
    return searchParts().rest
}

export function getPanelInlineFilter(){
    return searchParts().filter
}

/** panelViewUsesInlineData (2.12) ******************************************************************************************************************
 * Whether the panel's current view draws from the inline-tag index (brief section 7, "the view uses inline data"): an inline term is typed, or the *
 * header button "Dated inline tag lines" is pressed. The index asks it (through the probe it is handed in setupPanel) to decide whether a change   *
 * of its lines needs a render, and the panel to decide whether to show the "Reading inline tags" line.                                             *
 ***************************************************************************************************************************************************/
export function panelViewUsesInlineData(): boolean {
    return !!getPanelInlineFilter() || inlineLinesPressed()
}

/** inlineLinesShown / inlineLinesPressed (2.12, brief section 8) ***********************************************************************************
 * The header button "Dated inline tag lines": pressed, the lines with a //date are drawn on their days with nothing typed; released, none (a typed *
 * inline filter draws its lines either way, decision 1). Header state exactly as a quick filter is - applied from the profile's showInlineLines by *
 * applyProfileHeaderState, kept in headerBaseline, compared by headerDiffersFromProfile, written by "Save view into", seeded into a new profile -   *
 * and a press changes the view, not the profile. The button exists only while the Inline tags setting is on; with it off the value is held (a     *
 * profile switch still applies it) but pressed is false, so nothing draws, nothing marks the profile and the header has no button.                *
 ***************************************************************************************************************************************************/
var inlineLinesShown = false

function inlineLinesPressed(): boolean {
    return isInlineTagsEnabled() && inlineLinesShown
}

/** inlineTagSuggestions (2.12) *********************************************************************************************************************
 * The search field's @ / + / # list: the names of that kind the index holds (names() in core/inlineTags.js: sorted, nested parents included, each *
 * with how many lines carry it), narrowed to those containing what is typed after the prefix, at most 200 - the webview's own cap. Each is         *
 * { insert, label }: the name without its prefix (the webview writes the prefix back, renderToken in searchTokens.js) and the name as first       *
 * written with its count. A two-way message like the title: list: the names can be many, and nothing about them rides in every render's island.  *
 ***************************************************************************************************************************************************/
const inlineSuggestionLimit = 200

export function inlineTagSuggestions(prefix, partial){
    var kind = InlineTagRules.kindOf(String(prefix || ""))
    if (!isInlineTagsEnabled() || kind === "other" || kind === "slash") return []
    var needle = String(partial || "").toLowerCase()
    var answer = []
    for (var name of inlineIndex().names(kind)){
        var value = name.label.replace(/^[@+#]/, "")
        if (needle && value.toLowerCase().indexOf(needle) < 0) continue
        answer.push({ insert: value, label: `${name.label} (${name.count})` })
        if (answer.length >= inlineSuggestionLimit) break
    }
    return answer
}

/** revealedNote / revealID (cockpit.revealNote) ****************************************************************************************************
 * The state behind the reveal command Whereabouts calls. Both live in memory beside the notebook and search filters, for the same reason: they are   *
 * where the user has been sent rather than anything the profile stores.                                                                              *
 *                                                                                                                                                    *
 * revealedNote is the PIN: the note record of an item the panel cannot list in the current view even after the filter switch - a plain note under a   *
 * profile that hides notes, a completed to-do the completed switches hide, an item the profile's own searchCriteria excludes, a note in an excluded   *
 * notebook. Rather than silently doing nothing (the user asked for this note by name from another plugin) it is pinned below the list as a read-only  *
 * peek row, exactly the shape the "results outside current filters" peek already uses. It survives background refreshes - every render re-emits it -  *
 * and is dropped by the things that mean the user has moved on: a profile switch, a notebook change, a search commit, the next reveal, and opening    *
 * the pinned row itself.                                                                                                                              *
 *                                                                                                                                                    *
 * revealID is the ONE-SHOT FLASH marker, embedded in the rendered markup (data-reveal-id / data-reveal-note on the .todos container) rather than       *
 * pushed as a message. A push would race the render it is about - on mobile a setHtml is a full webview reload, and even on desktop the row it points  *
 * at may only exist in the render that has not landed yet - whereas markup arrives WITH the row. The webview consumes an id once, and only on a render *
 * that actually holds the row (see reconcile in panelWebview.js), so the intermediate renders of the cascade below leave it unconsumed for the render   *
 * that finally lists the note. The sequence number makes revealing the same note twice a new id.                                                       *
 ***************************************************************************************************************************************************/
var revealedNote = null
var revealID = ""
var revealNoteID = ""
var revealSeq = 0

/** clearReveal *************************************************************************************************************************************
 * Drops both the pin and the flash marker. Called from every deliberate view change that means the reveal is spent (a profile switch, a notebook      *
 * change, a search commit) and from the start of the next reveal. It only writes state - the caller's own refresh paints the result.                  *
 ***************************************************************************************************************************************************/
function clearReveal(){
    revealedNote = null
    revealID = ""
    revealNoteID = ""
}

/** Sort state **************************************************************************************************************************************
 * How items sharing a due time (and the notes group) are ordered. Applied from the profile (applyProfileHeaderState), which since 2.10 is the only *
 * place it is set: the header no longer carries a sort picker. The sortFieldSelected and sortDirectionClicked messages are still answered as they  *
 * always were (the harness and the e2e specs post them as a benign re-render), but no control posts them any more.                                 *
 ***************************************************************************************************************************************************/
var sortField = "title"
var sortDirection = "asc"
const sortFieldCycle = ["title", "updated", "created"]

/** quickFilters (2.10) *****************************************************************************************************************************
 * The header's four one-press filters, true while a button is pressed: completed to-dos, and items by the checkboxes inside them - open (at least  *
 * one unticked), all done, none. Session state applied from the profile exactly as the notebook and the search are (applyProfileHeaderState): the  *
 * three checkbox buttons from the profile's showOpenCheckboxes / showDoneCheckboxes / showNoCheckboxes, and the completed one DERIVED from the     *
 * profile's four period switches - pressed when any of them is on. What the completed button means for the narrowing is completedSwitches' answer  *
 * (formats.ts), which every reader asks instead of the profile. A press changes the view, not the profile, and marks it                            *
 * (headerDiffersFromProfile).                                                                                                                      *
 *                                                                                                                                                  *
 * QUICK_FILTERS is the group as the header draws it, in order: the data-filter name, the accessible label the tooltip starts with, the icon.       *
 ***************************************************************************************************************************************************/
var quickFilters = { completedTodos: true, openCheckboxes: true, doneCheckboxes: true, noCheckboxes: true }
const QUICK_FILTERS = [
    { name: "completedTodos", label: "Completed to-dos", icon: "todoCompleted" },
    { name: "openCheckboxes", label: "Items with open checkboxes", icon: "checkboxOpen" },
    { name: "doneCheckboxes", label: "Items with all checkboxes done", icon: "checkboxDone" },
    { name: "noCheckboxes", label: "Items without checkboxes", icon: "checkboxNone" },
]

// The quick filters a profile starts its view with. The checkbox fields default to true in profileDefaults, so only an explicit false releases one.
function profileQuickFilters(profile){
    return {
        completedTodos: !!(profile.showCompletedPast || profile.showCompletedToday || profile.showCompletedFuture || profile.showCompletedNoDue),
        openCheckboxes: profile.showOpenCheckboxes !== false,
        doneCheckboxes: profile.showDoneCheckboxes !== false,
        noCheckboxes: profile.showNoCheckboxes !== false,
    }
}

// The profile fields the view's quick filters stand for: the three checkbox switches and the completed switches the narrowing reads (completedSwitches).
function quickFilterProfileFields(profile){
    var switches = completedSwitches(profile, quickFilters)
    return {
        showOpenCheckboxes: quickFilters.openCheckboxes,
        showDoneCheckboxes: quickFilters.doneCheckboxes,
        showNoCheckboxes: quickFilters.noCheckboxes,
        showCompletedPast: switches.past,
        showCompletedToday: switches.today,
        showCompletedFuture: switches.future,
        showCompletedNoDue: switches.nodue,
    }
}

/** Notes section size ********************************************************************************************************************************
 * How many notes the Notes section reads and draws: the most recently updated ones, NOTES_BATCH more each time its "show more" button is clicked.   *
 * A collection of tens of thousands of notes would otherwise be read and drawn whole on every refresh (the 2026-09-29 freeze). Per session.          *
 ***************************************************************************************************************************************************/
const NOTES_BATCH = 1000
var notesLimit = NOTES_BATCH

/** To-do group sizes and the panel's budget (2.7.1) ************************************************************************************************
 * What "show more" has asked for, this session. todoSectionLimits holds, by group key (getGroupKey in formats.ts: the interval horizon's name, a   *
 * day's YYYY-MM-DD, 'all' for the basic list, 'undated'), the limit of each group whose own footer was clicked: what the group showed at the first *
 * click - one batch, or less while the budget held it - plus TODO_SECTION_BATCH, then one batch more per click, for that group alone. A widened    *
 * group draws its limit whatever the budget says, since the user asked for it. Against the budget every group counts at one batch whether it was   *
 * widened or not (planTodoDraw in formats.ts), so a click never changes what any other group draws. A group with no entry draws one batch          *
 * (TODO_SECTION_BATCH, with the measurements behind it), or less while the budget holds it. todoDrawBudget is the panel's budget                   *
 * (TODO_DRAW_BUDGET), raised by one budget each time the trailing footer of a render that left whole groups out is clicked.                        *
 *                                                                                                                                                  *
 * Like notesLimit, all of it lasts the session and is shared by every profile and every format: a key names a kind of group, not one profile's     *
 * group, so "Overdue" widened under one profile is widened under the next, and a day's date is the same key in the date list and the month's       *
 * selected day. Each render takes a copy into its view state (todoLimits, todoBudget), so a click landing while a render runs changes the next     *
 * render, not that one. lastDrawnTodoLimits is what each group drew in the last render that got as far as its paint (the formatter's               *
 * getDrawnTodoLimits), which is what a first "show more" widens from.                                                                              *
 ***************************************************************************************************************************************************/
var todoSectionLimits = new Map<string, number>()
var todoDrawBudget = TODO_DRAW_BUDGET
var lastDrawnTodoLimits = new Map<string, number>()

/** notebookPickerDialog ****************************************************************************************************************************/
var notebookPickerDialog = null

/** tagPickerDialog *********************************************************************************************************************************
 * The dialog behind the mobile setTags fallback: a single comma-separated tag input. Only ever opened on mobile (where the native setTags command   *
 * is absent), but created unconditionally at startup so the handle exists if the fallback path runs.                                                *
 ***************************************************************************************************************************************************/
var tagPickerDialog = null

/** setupPanel **************************************************************************************************************************************
 * Creates the panel in joplin and connects the event handler.                                                                                      *
 ***************************************************************************************************************************************************/
export async function setupPanel(){
    panel = await joplin.views.panels.create('panel')
    // The inline-tag index asks the panel whether its current view draws tagged lines, before it schedules a render for changed lines (2.12).
    setInlineViewProbe(panelViewUsesInlineData)
    // The shared quick-button math (window.AlarmQuick) is loaded first, so it exists before panelWebview.js wires
    // the mobile alarm overlay's buttons to it - the same module the desktop alarm dialog and the unit tests use.
    await joplin.views.panels.addScript(panel, '/ui/alarm/alarmQuick.js')
    // The shared note-context-menu markup (window.NoteMenu) is loaded before panelWebview.js builds the menu -
    // the same module the Node unit tests require to pin the single- and multi-select markup.
    await joplin.views.panels.addScript(panel, '/ui/panel/noteMenu.js')
    // The shared editor-note highlight rules (window.EditorNote), loaded before panelWebview.js applies them -
    // the same module the Node unit tests drive through the selection scenarios.
    await joplin.views.panels.addScript(panel, '/ui/panel/editorNote.js')
    // The shared row-selection rules (window.RowSelection), loaded before panelWebview.js selects anything - the
    // same module the Node unit tests drive through the press / click / mixed-kind cases.
    await joplin.views.panels.addScript(panel, '/ui/panel/rowSelection.js')
    // The shared search-token text rules (window.SearchTokens), loaded before panelWebview.js builds the search
    // suggestion dropdown and inserts a picked (or multi-marked) token - the same module the Node unit tests drive
    // through the insertion / quoting / duplicate-skip cases.
    await joplin.views.panels.addScript(panel, '/ui/panel/searchTokens.js')
    // The pure band / row-index math of the mobile touch drag (window.TouchDrag), loaded before panelWebview.js
    // resolves what a finger is over - the same module the Node unit tests drive through the boundaries.
    await joplin.views.panels.addScript(panel, '/ui/panel/touchDrag.js')
    await joplin.views.panels.addScript(panel, '/ui/panel/panelWebview.js')
    await joplin.views.panels.addScript(panel, '/ui/panel/panel.css')
    await joplin.views.panels.onMessage(panel, eventHandler)
    notebookPickerDialog = await joplin.views.dialogs.create('notebookPicker')
    // The notebook picker draws its own themed, filterable list instead of a native <select>. The shared match
    // rule (window.SearchTokens) is loaded first, then the pure keyboard/filter state (window.NotebookPickerModel)
    // the Node unit tests drive directly, then the thin DOM glue that wires them to the markup pickNotebook emits.
    await joplin.views.dialogs.addScript(notebookPickerDialog, '/ui/panel/searchTokens.js')
    await joplin.views.dialogs.addScript(notebookPickerDialog, '/ui/panel/notebookPickerModel.js')
    await joplin.views.dialogs.addScript(notebookPickerDialog, '/ui/panel/notebookPickerWebview.js')
    tagPickerDialog = await joplin.views.dialogs.create('tagPicker')
    await applyProfileHeaderState(await getProfile(await getCurrentProfileID()))
    setupFolderPoll()
}

/** Notebook picker freshness (folder poll) *****************************************************************************************************
 * Joplin exposes no folder/notebook-change workspace event, so a notebook created, renamed or moved elsewhere (or by sync) would otherwise only reach  *
 * the picker when the 20s notebook-map TTL lapsed on the next 60s/120s timer tick - 10s+ stale. This adds a light poll: at most one small metadata      *
 * request every few seconds (the first page of folders by most-recently-updated), hashed; only a real change drops the cached map and repaints. Renames *
 * and moves are covered by the hash; a deletion is caught too (the row leaves the page), and otherwise still resolves via the TTL path. Desktop polls    *
 * only while the panel is visible; mobile always polls but repaints through refreshPanelData, whose guard leaves an open overlay untouched.             *
 ***************************************************************************************************************************************************/
const folderPollIntervalMs = 3000
var folderPollTimer = null
var folderPollInFlight = false
var lastFolderSignature = null

function setupFolderPoll(){
    clearInterval(folderPollTimer)
    // The callback returns the promise so the work is awaitable (harnessable); setInterval ignores it.
    folderPollTimer = setInterval(() => pollFoldersOnce(), folderPollIntervalMs)
}

async function pollFoldersOnce(){
    // At most one request per interval: a still-running poll skips this tick rather than stacking requests.
    if (folderPollInFlight) return
    folderPollInFlight = true
    try {
        var mobile = await isMobile()
        // Desktop: a hidden panel needs nothing, so do not even issue the request. Mobile: always poll (the
        // panel is a tab the user opens and panels.visible() is unreliable there).
        if (!mobile){
            var visible = true
            try { visible = await joplin.views.panels.visible(panel) } catch (error) { visible = true }
            if (!visible) return
        }
        var response = await joplin.data.get(['folders'], {
            fields: ['id', 'title', 'parent_id', 'updated_time'],
            order_by: 'updated_time',
            order_dir: 'DESC',
            page: 1,
            limit: 20,
        })
        // The page is ordered by updated_time so a renamed/moved/created folder (its updated_time bumped)
        // is guaranteed to surface on it. The SIGNATURE, however, is taken over the stable identity fields
        // only (id/title/parent_id) and sorted by id, so a pure updated_time bump - which merely reorders
        // this page, as happens for every folder a sync touches - does not change it. A rename (title), a
        // move (parent_id), a create (new id) or a delete (id gone from the page) still does. This stops a
        // sync's folder churn from invalidating the notebook map + reconciling the excluded text + running a
        // full refresh computation every 3s for no visible change.
        var signature = JSON.stringify(
            (response.items || [])
                .map(folder => [folder.id, folder.title, folder.parent_id])
                .sort((first, second) => String(first[0]).localeCompare(String(second[0])))
        )
        if (lastFolderSignature === null){
            // The first poll only records the baseline; there is nothing to compare against yet.
            lastFolderSignature = signature
            return
        }
        if (signature === lastFolderSignature) return
        lastFolderSignature = signature
        // A notebook changed: drop the cached map so the breadcrumbs rebuild, then repaint. refreshPanelData's
        // own guards handle a hidden desktop panel or an open mobile overlay, and its equality guard suppresses
        // the render when nothing visible actually changed (e.g. only an updated_time bumped).
        invalidateNotebookMap()
        // The notebook the panel is pointed at may be the one that just went. Leaving the filter on a notebook
        // that is no longer in the map gives the panel a filter its own dropdown cannot mark - an empty list
        // under an "All notebooks" label, and a create that files the note into a notebook that does not exist.
        // After invalidateNotebookMap, so the check reads the fresh map.
        await dropUnshowableNotebookFilter()
        // Rename-safety for the "Excluded notebooks" feature: exclusion is tracked by id, so a rename/move of
        // an excluded notebook does not change WHAT is excluded, but the visible names field must be refreshed
        // to the new title, and a deleted excluded notebook must drop out of the id list.
        await reconcileExcludedNotebookText()
        await refreshPanelData()
    } catch (error) {
        console.warn("Cockpit: folder poll failed", error)
    } finally {
        folderPollInFlight = false
    }
}

/** reconcileExcludedNotebookText *******************************************************************************************************************
 * Keeps the visible "Excluded notebooks" names field in step with the notebooks it points at, using the stored ids (the source of truth). Called from  *
 * the folder poll when a notebook changed: an excluded notebook that was renamed or moved keeps its id (so it stays excluded), and its shown title is   *
 * refreshed; an excluded notebook that was deleted drops out of the id list and the text. A no-op when nothing is excluded. Writing the visible field   *
 * re-enters the settings resolver, which recomputes the same ids and canonical text and stops there - the resolver's own before-write comparison is the *
 * loop guard, so this never oscillates.                                                                                                                 *
 ***************************************************************************************************************************************************/
async function reconcileExcludedNotebookText(){
    var idsCsv = String(await joplin.settings.value(EXCLUDED_NOTEBOOK_IDS_KEY) || "")
    var ids = parseExcludedIds(idsCsv)
    if (!ids.length) return
    var map = await getNotebookMap()
    // Drop ids whose notebook no longer exists (deleted). Writing the hidden id list does not re-enter the
    // resolver (it keys off the visible field only), so this is safe to do first.
    var liveIds = ids.filter(id => map.has(id))
    // ...UNLESS A SETTINGS NOTE IS CONNECTED AND SOMETHING WOULD BE DROPPED. Then "the notebook is not in the map"
    // does not mean "the user deleted it": it equally means this device has not synced that notebook yet, and the
    // exclusion pair it came with is about to be published back to every other device with the entry missing - a
    // deletion nobody asked for. The names field cannot be rebuilt for a notebook that cannot be seen either (its
    // label would simply vanish from the text, which is the same loss by another route), so this poll leaves the
    // whole pair exactly as it is and tries again when the notebook arrives. Renames of the notebooks it CAN see
    // are picked up on that later pass. With no settings note configured nothing changes: a deleted notebook's id
    // is still tidied away, which is all this ever did.
    if (liveIds.length !== ids.length && isSettingsNoteConnected()) return
    var liveCsv = liveIds.join(",")
    if (liveCsv !== idsCsv) await joplin.settings.setValue(EXCLUDED_NOTEBOOK_IDS_KEY, liveCsv)
    // Refresh the visible names from the live ids (new titles after a rename/move). Only write when it
    // actually changed, so an unrelated notebook change does not churn the setting.
    var newText = canonicalTextFromIds(map, liveIds)
    var currentText = String(await joplin.settings.value(EXCLUDED_NOTEBOOKS_KEY) || "")
    if (newText !== currentText) await joplin.settings.setValue(EXCLUDED_NOTEBOOKS_KEY, newText)
}

/** applyProfileHeaderState *************************************************************************************************************************
 * Applies a profile's stored header state - notebook filter, search text, sorting and quick filters - so that switching profiles switches the      *
 * whole view. Header controls used afterwards override it for the session without being written back to the profile.                               *
 ***************************************************************************************************************************************************/
async function applyProfileHeaderState(profile){
    if (!profile) return
    // The stored notebook is validated rather than trusted: a profile saved months ago can name a notebook that
    // has since been deleted or added to the Excluded notebooks setting, and restoring THAT would start the
    // session with the panel pointed at a notebook it will not list. Such a profile starts at "all notebooks"
    // instead - for this session only; the profile itself is never rewritten, so un-excluding the notebook brings
    // its stored filter straight back.
    notebookFilter = await resolveCreatableNotebookID(String(profile.notebook || ""))
    searchFilter = String(profile.panelSearch || "")
    sortField = sortFieldCycle.includes(profile.sortField) ? profile.sortField : "title"
    sortDirection = profile.sortDirection === "desc" ? "desc" : "asc"
    quickFilters = profileQuickFilters(profile)
    inlineLinesShown = !!profile.showInlineLines
    inlineLinesBaseline = inlineLinesShown
    // What was just applied - the RESOLVED notebook included - is the view the picker's name stands for.
    headerBaseline = { notebook: notebookFilter, search: searchFilter.trim(), sortField: sortField, sortDirection: sortDirection, filters: { ...quickFilters } }
}

/** headerBaseline / headerDiffersFromProfile (2.9) *************************************************************************************************
 * The header state the current profile was last applied with, and whether the view on screen has moved away from it since. The header controls     *
 * (notebook, search, the quick filters of 2.10, and the commands another plugin calls) change the view for the session without writing it back, as *
 * do the two sorting messages no control posts any more, so the picker would otherwise name a profile whose view is no longer the one shown; while *
 * they differ its toggle carries an asterisk ("Lab*", getProfileDropdownHTML). The automatic return to "All notebooks" when the filtered notebook  *
 * is excluded or deleted marks it too: the view did change under the user.                                                                         *
 *                                                                                                                                                  *
 * The baseline is what applyProfileHeaderState APPLIED, not what the profile stores: a saved notebook that has since been deleted or excluded      *
 * resolves to "All notebooks" there, and comparing against the stored id would mark the profile the moment it was picked. The search is compared   *
 * trimmed on both sides, because a stored search may carry spaces a committed one never does. It is a comparison rather than a flag set by the     *
 * controls, so putting a field back by hand clears the mark, and nothing outside these values (the calendar's month, a reveal's pin) can set       *
 * it. Every path that re-applies the profile - a switch or re-pick from the dropdown, a Save of the current profile, "Save view into" it           *
 * (saveViewIntoCurrentProfile), Create from the view, a delete of the current profile, a settings-note replace - resets the baseline and the live  *
 * state together, which is what clears it. A Cancel of an edit, and a delete of another profile, re-apply nothing                                  *
 * (applyHeaderIfCurrentProfileChanged), so the view and its mark stay as they were.                                                                *
 ***************************************************************************************************************************************************/
var headerBaseline = { notebook: "", search: "", sortField: "title", sortDirection: "asc", filters: { ...quickFilters } }
// The inline-lines button's part of the baseline (2.12), beside it: the state applyProfileHeaderState applied with the rest.
var inlineLinesBaseline = false

function headerDiffersFromProfile(){
    return notebookFilter !== headerBaseline.notebook
        || searchFilter.trim() !== headerBaseline.search
        || sortField !== headerBaseline.sortField
        || sortDirection !== headerBaseline.sortDirection
        || QUICK_FILTERS.some(filter => quickFilters[filter.name] !== headerBaseline.filters[filter.name])
        // The inline-lines button (2.12) counts only while it exists, so with the setting off the mark is what it was before it.
        || (isInlineTagsEnabled() && inlineLinesShown !== inlineLinesBaseline)
}

/** applyHeaderIfCurrentProfileChanged (2.9) ********************************************************************************************************
 * After a profile delete - from the dropdown's row button, the desktop edit dialog's Delete or the mobile overlay's - re-applies the header only   *
 * when the current profile is no longer the one it was: the deleted profile was current, so another has become current (getCurrentProfileID falls  *
 * back to the first one) and its saved notebook, search, sorting and filters apply. Deleting any other profile leaves the view the user had -      *
 * their notebook, search, sorting and filters, and the picker's asterisk with them. currentBefore is the id read before the delete.                *
 ***************************************************************************************************************************************************/
async function applyHeaderIfCurrentProfileChanged(currentBefore){
    var currentAfter = await getCurrentProfileID()
    if (currentAfter != currentBefore) await applyProfileHeaderState(await getProfile(currentAfter))
}

/** saveViewIntoCurrentProfile **********************************************************************************************************************
 * "Save view into <name>", the profile dropdown's entry while the view is marked: writes the header's live state into the CURRENT profile - the    *
 * notebook filter, the committed search (trimmed, as the comparison reads it), the sort field and direction, and the quick filters (2.10): the     *
 * three checkbox switches, and the four completed switches the view narrows by (completedSwitches, so a released completed button saves all four   *
 * off, and one pressed on a profile with none on saves all four on) - and nothing else. The name, the overview note, the search criteria, the sort *
 * order and every display setting stay as stored. The header is then applied again from what was saved, which resets the baseline                  *
 * (headerBaseline) and so clears the asterisk, and the panel repaints fast.                                                                        *
 *                                                                                                                                                  *
 * A notebook the automatic return to "All notebooks" took away (excluded, or deleted) is saved as "", deliberately: "All notebooks" is the view    *
 * the user is looking at and chose to keep. No overview pass follows, because the overview note is drawn from the profile's search criteria and    *
 * display settings, which this does not touch; no reconcile, because no note changed. The settings note, when one is connected, hears of the save  *
 * through the profile store's own listener. Pressed from a menu drawn while the view was marked but answered after it stopped being (a stale       *
 * menu), it writes nothing.                                                                                                                        *
 ***************************************************************************************************************************************************/
async function saveViewIntoCurrentProfile(){
    var profileID = await getCurrentProfileID()
    var profile = await getProfile(profileID)
    if (!profile || !headerDiffersFromProfile()) return
    await updateProfile(profileID, { ...profile, notebook: notebookFilter, panelSearch: searchFilter.trim(), sortField: sortField, sortDirection: sortDirection, ...quickFilterProfileFields(profile), showInlineLines: inlineLinesShown })
    await applyProfileHeaderState(await getProfile(profileID))
    lastRenderedHtml = null
    await refreshPanelFastThenFill()
}

/** profileSeedFromCurrentView **********************************************************************************************************************
 * What "+ New profile…" opens with: the view on screen, so that saving it as a profile is a matter of giving it a name. That view is the current   *
 * profile's stored settings with the header's live state on top - the notebook filter, the committed search, the sorting and the quick filters     *
 * (the fields "Save view into" writes for them), which the header overrides for the session without writing them back (applyProfileHeaderState) -  *
 * so those are read from the variables above rather than from the profile. Both platforms build their create form from this one function: the      *
 * desktop editor dialog (openEditor) and the mobile overlay's getEditorInitial round-trip.                                                         *
 *                                                                                                                                                  *
 * Everything else is copied, with three exceptions. The id is dropped: the seed is not a stored profile, and Create gives the copy an id of its    *
 * own. The name is "New Profile", the default the editor has always opened with and the one its comments and the e2e helpers speak of. The         *
 * overview note id is cleared, because an overview note belongs to ONE profile: markdown.ts rewrites each profile's noteID note with that          *
 * profile's list, so two profiles naming the same note would overwrite each other on every pass. The sort order is kept, so the copy lands beside  *
 * its source in the dropdown. The stored profile is copied, never handed out, since getProfile returns the store's own object.                     *
 ***************************************************************************************************************************************************/
async function profileSeedFromCurrentView(){
    var seed = { ...(await getProfile(await getCurrentProfileID())) }
    delete seed.id
    seed.name = "New Profile"
    seed.noteID = ""
    // notebookFilter is a listed notebook or "" by construction (every writer goes through resolveCreatableNotebookID),
    // so the copy can never start out pointed at a notebook the panel will not list.
    seed.notebook = notebookFilter
    seed.panelSearch = searchFilter
    seed.sortField = sortField
    seed.sortDirection = sortDirection
    Object.assign(seed, quickFilterProfileFields(seed))
    // The inline-lines button (2.12): the view's state, as the quick filters' (with the setting off it is the profile's own, untouched).
    seed.showInlineLines = inlineLinesShown
    return seed
}

/** switchToProfile *********************************************************************************************************************************
 * Makes a profile the current one and paints its view: the steps a pick from the profile dropdown runs, shared with Create on both platforms (the  *
 * desktop dialog's createProfileClicked, the mobile overlay's profileSaved with no id). A created profile is selected because "+ New profile…" is  *
 * "save as" for the view on screen - staying on the old profile would leave the dropdown naming a profile whose view is no longer the one shown.   *
 ***************************************************************************************************************************************************/
async function switchToProfile(profileID){
    lastScrollTop = 0
    await setCurrentProfileID(profileID)
    // Another profile may show a different calendar, so start it at today rather than wherever the previous one was scrolled to.
    resetCalendarViewState()
    // A switched-to profile is a different view entirely, so a note pinned by a reveal into the previous
    // one does not carry over (nor does its pending flash).
    clearReveal()
    // The profile carries its own header state: notebook filter, search, sorting and quick filters.
    await applyProfileHeaderState(await getProfile(await getCurrentProfileID()))
    // Paint the switched-to view immediately, then fill the rings from note bodies in the background.
    // optimistic reuses the switched-to profile's cached result set, so a previously viewed profile paints
    // with ZERO searches (with the host-held override map still layered on); a first visit does one search
    // and no body fetches. Either way the whole list is on screen before any body GET. A profile just created
    // from the view on screen asks, unless its form was changed, the very query that view asked, so it paints
    // from that view's cached answer. The three renders are one to the checkbox scan (2.10, asOneRender): a pass one of them owes waits for the
    // truth refresh, which decides for the view it draws, rather than reading beside it or superseding it with the older cached list.
    await asOneRender(async () => {
        await refreshPanelFastThenFill({ optimistic: true })
        // Then ONE background truth refresh: a single search-based refreshPanelData so external edits made
        // while this profile was not current (and which its cached result set therefore predates) show now,
        // instead of staying invisible until the periodic backstop. It is a lone refresh - no overview regen,
        // no reconcile job - so it does not reintroduce the multi-lane cascade a mutation arms (a switch still
        // mutates no note). refreshPanelData's generation guard discards it if a newer refresh supersedes it,
        // and its equality guard makes it a no-op paint when the cached view was already the truth. This also
        // narrows the window in which a stale cross-view optimistic entry could be observed after a switch.
        // On a store-served view (2.7) "external edits" means what the store has not heard of yet - a REST or another plugin's write fires no
        // onNoteChange - so the store drains once first (one events call; see catchUpNoteStore in timer.ts).
        await catchUpNoteStore()
        await refreshPanelData()
    })
}

/** onProfilesReplaced ******************************************************************************************************************************
 * The panel-side half of a settings-note apply: the profile store has just been replaced wholesale with another device's (src/core/settingsSync.ts), *
 * so everything this file holds ABOUT the current profile is stale. It is exactly the state a profile switch resets, for the same reason - the view  *
 * the user is looking at is now a different profile's view - minus the painting: the caller runs refreshInterfaces() itself, once, after this.      *
 ***************************************************************************************************************************************************/
export async function onProfilesReplaced(){
    // The in-memory current profile id (2.7.1, settings.ts) is read afresh after a wholesale replace, rather than trusted across it.
    forgetCurrentProfileID()
    // The incoming profiles may show a different calendar, so start it at today rather than wherever the previous one was scrolled to.
    resetCalendarViewState()
    lastScrollTop = 0
    // A note pinned by a reveal belongs to the view that is being replaced (nor does its pending flash carry over).
    clearReveal()
    // The current profile carries its own header state: notebook filter, search, sorting and quick filters. getCurrentProfileID falls back
    // to the first profile when the id this device held no longer exists in the incoming store.
    await applyProfileHeaderState(await getProfile(await getCurrentProfileID()))
    // The rendered markup is compared with the last one to decide whether a paint is needed; the incoming profiles can
    // produce the very same html for a different reason, so the guard is dropped rather than trusted.
    lastRenderedHtml = null
}

/** showPanelToast **********************************************************************************************************************************
 * The panel's own toast, for code outside this file that has something short to tell the user (the settings-note command and its resolver). It is    *
 * notifyPanel under another name - see there, and copyToClipboard, for why a notice is never a plugin dialog on either platform.                     *
 *                                                                                                                                                    *
 * It answers whether there was a panel to tell. Startup raises notices BEFORE the panel is created (the sync module is wired up next to the profile  *
 * store it syncs, well before setupPanel), and a notice pushed into nothing is simply lost - so the caller needs to know to keep it and say it later. *
 ***************************************************************************************************************************************************/
export function showPanelToast(text){
    if (!panel) return false
    notifyPanel(text)
    return true
}

/** eventHandler ************************************************************************************************************************************
 * Processes all events triggered by the panel's internal javascript                                                                                *
 ***************************************************************************************************************************************************/
async function eventHandler(message){
    if (message[0] == 'scrollChanged'){
        // The webview's throttled scroll position. Store it only when it carries the current render's
        // nonce; a post tagged with an older nonce is a late one from an outgoing webview whose position
        // has since been deliberately reset, so it is dropped. Never triggers a refresh of its own.
        if (Number(message[2]) === renderNonce) lastScrollTop = Number(message[1]) || 0
        return
    } else if (message[0] == 'viewportHeight'){
        // How tall the panel is, for sizing the notebook picker dialog. Pure state: no render, no refresh,
        // nothing scheduled - a window resize must not repaint the panel, and a webview that never posts
        // this simply leaves the picker on its fallback height.
        var reportedHeight = Number(message[1]) || 0
        if (reportedHeight > 0) lastViewportHeight = reportedHeight
        return
    } else if (message[0] == 'searchFocusChanged'){
        // Mobile only: hold refreshes while the search field is focused (a setHtml there is a full webview
        // reload that would wipe the field mid-typing), then run the held refresh on blur.
        searchFocused = !!message[1]
        if (!searchFocused) await refreshPanelData()
        return
    } else if (message[0] == 'todoClicked'){
        await openTodo(message[1])
        // Opening the pinned row IS the user acting on the reveal, so the pin has done its job and goes. It
        // takes a repaint of its own: opening a note mutates nothing, so no other lane would remove the row.
        if (revealedNote && String(message[1] || "") === revealedNote.id){
            clearReveal()
            await refreshPanelData()
        }
    } else if (message[0] == 'openInNewWindow'){
        await runAppCommand('openNoteInNewWindow', String(message[1] || ""))
    } else if (message[0] == 'newNoteClicked' || message[0] == 'newTodoClicked'){
        await runCreateButton(message[0] == 'newTodoClicked', false)
    } else if (message[0] == 'newNoteRightClicked' || message[0] == 'newTodoRightClicked'){
        await runCreateButton(message[0] == 'newTodoRightClicked', true)
    } else if (message[0] == 'sortFieldSelected'){
        if (sortFieldCycle.includes(String(message[1]))) sortField = String(message[1])
        lastScrollTop = 0
        await refreshPanelData()
    } else if (message[0] == 'showMoreNotes'){
        // The next batch of notes. The scroll position is kept: the user is at the footer, and the new rows land around it.
        notesLimit += NOTES_BATCH
        await refreshPanelFastThenFill()
    } else if (message[0] == 'showMoreTodos'){
        // The next batch of one to-do group (2.7.1): that group's key alone is widened, so a "show more" on one group never widens another. Drawn
        // exactly as the notes' next batch is, keeping the scroll position.
        var groupKey = String(message[1] == null ? "" : message[1])
        var widenedTo = todoSectionLimits.get(groupKey)
        todoSectionLimits.set(groupKey, (widenedTo || lastDrawnTodoLimits.get(groupKey) || TODO_SECTION_BATCH) + TODO_SECTION_BATCH)
        await refreshPanelFastThenFill()
    } else if (message[0] == 'showMoreTodoGroups'){
        // The trailing footer of a render that left whole to-do groups out (the order shape of planTodoDraw in formats.ts): the panel's budget grows by
        // one budget for the session, so the next groups in order are drawn, whole.
        todoDrawBudget += TODO_DRAW_BUDGET
        await refreshPanelFastThenFill()
    } else if (message[0] == 'sortDirectionClicked'){
        sortDirection = sortDirection === "asc" ? "desc" : "asc"
        lastScrollTop = 0
        await refreshPanelData()
    } else if (message[0] == 'quickFilterToggled'){
        // A press on one of the header's quick filters (2.10): the session state flips, the view starts at the top like every other change of
        // view, and it paints at once from the counts already known - the pressed button, the rows those counts decide and the status line -
        // before a single body is read; the fill then reads the scan's first pass and schedules the rest (continueCheckboxScan). The fast paint
        // still runs the search, so a press of the completed button, which changes the query, draws the right rows at once. An unknown name
        // changes nothing and draws nothing.
        var toggledFilter = String(message[1] || "")
        if (!QUICK_FILTERS.some(filter => filter.name === toggledFilter)) return
        quickFilters = { ...quickFilters, [toggledFilter]: !quickFilters[toggledFilter] }
        lastScrollTop = 0
        await refreshPanelFastThenFill()
    } else if (message[0] == 'inlineLinesToggled'){
        // The header button "Dated inline tag lines" (2.12, brief section 8), handled as a quick filter's press: the session value flips, the view
        // starts at the top and paints at once. A press that arrives while the setting is off (a stale header) changes nothing.
        if (!isInlineTagsEnabled()) return
        inlineLinesShown = !inlineLinesShown
        lastScrollTop = 0
        await refreshPanelFastThenFill()
    } else if (message[0] == 'inlineLineClicked'){
        // A click on an inline-tag line (2.12, brief section 9): the note opens, and on the desktop's Markdown editor at that very line - the line
        // the list drew, named by its text and its twins as well as its number (inlineLineFromMessage). A malformed message does nothing.
        var clicked = inlineLineFromMessage(message[1], message[2], message[3], message[4], message[5], message[6])
        if (!clicked) return
        var clickedTwin = { rank: clicked.rank, count: clicked.count, lines: clicked.lines }
        await openInlineLine(clicked.noteID, clicked.n, clicked.text, clickedTwin)
    } else if (message[0] == 'inlineLineChecked'){
        var ticked = inlineLineFromMessage(message[1], message[2], message[4], message[5], message[6], message[7])
        if (!ticked) return
        await applyInlineLineChecked(ticked, !!message[3])
    } else if (message[0] == 'renameNotebookClicked'){
        await runNotebookAction('rename', String(message[1] || ""))
    } else if (message[0] == 'moveNotebookClicked'){
        await runNotebookAction('move', String(message[1] || ""))
    } else if (message[0] == 'deleteNotebookClicked'){
        await runNotebookAction('delete', String(message[1] || ""))
    } else if (message[0] == 'createNotebookClicked'){
        // A notebook writes no note, so the store path (2.7 phase 5) has nothing to settle; the folder poll brings the new notebook.
        var newFolderStorePath = await startOwnWrite([])
        await runAppCommand('newFolder')
        invalidateNotebookMap()
        lastRenderedHtml = null
        await afterOwnWrite(newFolderStorePath)
    } else if (message[0] == 'moveToNotebookClicked'){
        var moveIDs = Array.isArray(message[1]) ? message[1] : [message[1]]
        // Desktop runs the native moveToFolder command; mobile (where it is absent) falls back to the
        // notebook picker + a parent_id PUT per note. See runMoveCommand for the refresh that follows.
        await runMoveCommand(moveIDs)
    } else if (message[0] == 'noteMenuAction'){
        await runNoteMenuAction(String(message[1] || ""), String(message[2] || ""))
    } else if (message[0] == 'noteMenuActionMulti'){
        // The batch version: the webview posts this only when several rows are selected (desktop-only).
        var menuMultiIDs = Array.isArray(message[2]) ? message[2].map(id => String(id || "")).filter(Boolean) : []
        await runNoteMenuActionMulti(String(message[1] || ""), menuMultiIDs)
    } else if (message[0] == 'pinNotes' || message[0] == 'unpinNotes'){
        // The row menu's Pin / Unpin (2.11) with the selection's ids, one row or many: Cockpit's section, Note Tabs or both, as the pin target
        // says (applyPinChange in core/pinned.ts). A change to Cockpit's pins is drawn at once; a call into Note Tabs changes nothing here.
        var pinIDs = Array.isArray(message[1]) ? message[1].map(id => String(id || "")).filter(Boolean) : []
        if (await applyPinChange(pinIDs, message[0] == 'pinNotes', await isMobile(), notifyPanel)) await refreshPanelData()
    } else if (message[0] == 'todoChecked'){
        await applyTodoChecked(String(message[1] || ""), !!message[2])
    } else if (message[0] == 'profilesDropdownChanged'){
        // The last entries of the dropdown are actions rather than profiles
        await switchToProfile(message[1])
    } else if (message[0] == 'notebookFilterChanged'){
        // The dropdown and cockpit.filterByNotebook share ONE state write (see setNotebookFilter), so the
        // command a sibling plugin calls can never drift from what the panel's own control does.
        await setNotebookFilter(message[1])
    } else if (message[0] == 'searchTitleSuggestions'){
        // A two-way round-trip: the webview awaits this handler's return value (title: autocomplete).
        return await searchTitleSuggestions(String(message[1] || ""))
    } else if (message[0] == 'inlineTagSuggestions'){
        // The same kind of round-trip for the @ / + / # names (2.12), answered from the index in memory: no data call at all.
        return inlineTagSuggestions(message[1], message[2])
    } else if (message[0] == 'searchFilterChanged'){
        searchFilter = String(message[1] || "").trim()
        lastScrollTop = 0
        // A committed search is a new question about the vault; a note pinned by an earlier reveal is not
        // part of its answer.
        clearReveal()
        // message[2] is set only by the webview's empty-field auto-reset, and asks for the render to happen even
        // though the mobile search-focus hold is armed. The hold exists so a setHtml cannot wipe the field
        // mid-typing, but this commit IS the user finishing with the field - they have emptied it and there is
        // nothing left to type - and waiting for a blur that may never come would leave the panel filtered.
        await refreshPanelData(message[2] ? { renderWhileSearchFocused: true } : undefined)
    } else if (message[0] == 'setAlarmClicked'){
        var alarmTodoIDs = Array.isArray(message[1]) ? message[1] : []
        if (alarmTodoIDs.length) await openAlarmDialog(alarmTodoIDs)
    } else if (message[0] == 'todosDropped'){
        var todoIDs = Array.isArray(message[1]) ? message[1] : []
        var dropTarget = String(message[2] || "")
        if (todoIDs.length && dropTarget){
            var dropStorePath = await startOwnWrite(todoIDs)
            await setTodoDueDates(todoIDs, dropTarget === "clear" ? null : dropTarget, await getDayStartTime())
            // On a search-served view the moved to-dos only settle into their new groups once the search index has caught up: the
            // reconcile lane repaints the panel then, the overview lane rewrites the notes on its own debounce. On the store path (2.7
            // phase 5) the repaint already shows them there, and no ladder follows (afterOwnWrite in timer.ts).
            await afterOwnWrite(dropStorePath)
        }
    } else if (message[0] == 'todosDroppedBetween'){
        // Desktop list-view "drop between rows": the webview posts the dragged ids plus the ids of the to-do rows
        // immediately above (prevId) and below (nextId) the insertion gap, and the group's own date (for the edges) -
        // plus, for a group spanning several days, the LAST day of that span, which anchors the bottom edge.
        // A null neighbour means the gap is at a group edge. The dues are computed here, from the neighbours' dues
        // re-read FRESH (the alarm lesson: never trust the stale value the webview last rendered), so a due changed
        // between render and drop is respected.
        var betweenIDs = Array.isArray(message[1]) ? message[1] : []
        var prevID = message[2] ? String(message[2]) : null
        var nextID = message[3] ? String(message[3]) : null
        var groupDate = message[4] ? String(message[4]) : null
        var groupEndDate = message[5] ? String(message[5]) : null
        if (betweenIDs.length){
            var betweenStorePath = await startOwnWrite(betweenIDs)
            await applyBetweenDrop(betweenIDs, prevID, nextID, groupDate, groupEndDate)
            // Same post-write flow as todosDropped: reconcile repaints once the index catches up, overview rewrites.
            await afterOwnWrite(betweenStorePath)
        }
    } else if (message[0] == 'calendarNavigate'){
        var profile = await getProfile(await getCurrentProfileID())
        calendarViewState.anchor = stepCalendarAnchor(profile, calendarViewState.anchor, Number(message[1]))
        lastScrollTop = 0
        await refreshPanelData()
    } else if (message[0] == 'calendarToday'){
        resetCalendarViewState()
        lastScrollTop = 0
        await refreshPanelData()
    } else if (message[0] == 'calendarDaySelected'){
        // Selecting the day that is already selected closes the list again. Since 2.11 a heading of the list and week views posts this too,
        // with the selected-day setting on: the same toggle, the same state, so the month and the other views agree on the day being worked on.
        calendarViewState.selectedDate = calendarViewState.selectedDate === message[1] ? null : message[1]
        await refreshPanelData()
    } else if (message[0] == 'headingNewTodoClicked'){
        // The heading menu's "New to-do due <day>…" (2.11): a to-do due on the heading's day at the day start, whatever the setting says.
        await runHeadingNewTodo(String(message[1] || ""))
    } else if (message[0] == 'saveViewIntoProfileClicked'){
        // The dropdown's "Save view into <name>", shown while the view is marked; the same post on both platforms.
        await saveViewIntoCurrentProfile()
    } else if (message[0] == 'createProfileClicked'){
        // Desktop only: on mobile the create-profile button opens the in-panel editor overlay (which posts
        // getEditorInitial, then profileSaved) rather than this native-dialog flow. The dialog opens filled with the
        // view on screen (profileSeedFromCurrentView). Cancel creates nothing and changes nothing, so there is
        // nothing to repaint. Create selects the new profile through the dropdown's own steps (switchToProfile,
        // which paints fast), and the overview lane writes its overview note, should the form have been given one.
        // No reconcile: creating a profile mutates no note, so there is no index to catch up to.
        var createdID = await openEditor(undefined, await profileSeedFromCurrentView())
        if (createdID == null) return
        lastRenderedHtml = null
        await switchToProfile(createdID)
        scheduleOverview([createdID])
    } else if (message[0] == 'editProfileClicked'){
        var id = message[1] != null ? Number(message[1]) : await getCurrentProfileID()
        var currentBeforeEdit = await getCurrentProfileID()
        var editSavedID = await openEditor(id)
        // A Save of the current profile may change its header state, so it is re-applied - and only a Save (openEditor
        // answers the id for one, null for a Cancel or a Delete): a Cancel leaves the view the user had, their notebook,
        // search, sorting and filters and the picker's asterisk with them. The dialog's Delete can remove the current profile,
        // in which case another has become current and its header applies.
        if (editSavedID != null && editSavedID == await getCurrentProfileID()) await applyProfileHeaderState(await getProfile(editSavedID))
        else await applyHeaderIfCurrentProfileChanged(currentBeforeEdit)
        lastRenderedHtml = null
        // A profile edit changes no note data, only which to-dos this profile shows, so paint (fast) and
        // regenerate only THIS profile's overview note - not every profile's - on the overview lane.
        await refreshPanelFastThenFill()
        scheduleOverview([id])
    } else if (message[0] == 'deleteProfileClicked'){
        var deleteID = message[1] != null ? Number(message[1]) : await getCurrentProfileID()
        var currentBeforeDelete = await getCurrentProfileID()
        await openDeleteDialog(deleteID)
        // Only a delete of the current profile changes the view: another becomes current, and its header applies.
        await applyHeaderIfCurrentProfileChanged(currentBeforeDelete)
        lastRenderedHtml = null
        await refreshInterfaces()
    } else if (message[0] == 'synchronizeClicked'){
        // Joplin's synchronize command is a toggle: it starts a sync, or cancels the one in
        // progress. It resolves as soon as the sync is scheduled, so completion is tracked through
        // the onSyncStart / onSyncComplete events rather than by awaiting this. Routed through
        // runAppCommand so an absent command degrades to a message box like every other app command.
        await runAppCommand('synchronize')
    } else if (message[0] == 'dialogGuard'){
        // The panel webview brackets every in-panel overlay (notebook, tag, alarm) with dialogGuard
        // true/false so refreshPanelData pauses while it is open - the overlay must not be repainted out
        // from under the user, and on mobile a setHtml would also re-assert the panel viewer's native
        // Modal. The message is posted false on EVERY close path (OK, Cancel, Escape, an outside tap, the
        // Android back gesture), so the counter is always balanced. When the last overlay closes, repaint
        // once to pick up any refresh that was skipped while it was up (a Cancel arms no other refresh);
        // on an OK close the picker's own handler already refreshes, so this extra render is a no-op via
        // the equality guard. Mobile-only in effect: overlays are never opened on desktop.
        setOverlayGuard(!!message[1])
        if (!message[1]){
            // An overlay just closed: it can no longer need reconstructing, so drop its descriptor now,
            // synchronously, BEFORE the repaint below - otherwise a post-close render could still embed
            // the stale descriptor and the reloaded webview would resurrect the overlay the user just
            // dismissed. (The webview deliberately does NOT post a separate overlayState-null message on
            // close, to avoid that race; the host owns the clear.)
            openOverlayState = null
            if (!isDialogOpen()) await refreshPanelData()
        }
    } else if (message[0] == 'overlayState'){
        // The webview's descriptor of the overlay it is showing (posted on open and on throttled input
        // changes). Held so a host-initiated webview reload mid-overlay can be reconstructed; never
        // triggers a refresh of its own (the overlay is up, so refreshes are guarded anyway).
        openOverlayState = message[1] || null
        return
    } else if (message[0] == 'searchState'){
        // The webview's descriptor of the search interaction in progress (posted throttled as the user types,
        // marks and narrows; posted null on every commit and on a genuine departure). Held so a host-initiated
        // webview reload mid-search can be rebuilt; never triggers a refresh of its own - the search-focus hold
        // is pausing them anyway, and a render here would be the very thing this exists to survive.
        openSearchState = message[1] || null
        return
    } else if (message[0] == 'dialogGuardReset'){
        // Posted once per webview (re)load on mobile: clear any overlay guard leaked by a webview that was
        // torn down mid-overlay, so refreshPanelData is not paused forever. Clear the search-focus hold for
        // the same reason: a fresh load has no focused field, so a hold leaked by a torn-down webview (the
        // panel tab closed while the search was focused) would otherwise pause refreshes forever.
        resetOverlayGuard()
        searchFocused = false
        // Overlay reload-survival: message[1] is true when the freshly loaded document ALREADY carries the
        // overlay descriptor (it will reconstruct the overlay itself, so nothing to do). When an overlay
        // should be open but the loaded document does NOT carry it - the classic case being an Android
        // renderer crash that re-served the stale pre-overlay snapshot - re-render once WITH the descriptor
        // embedded so the fresh webview can rebuild it. The webview clears the leaked guard above first and
        // re-arms it when it rebuilds, so this fires exactly once and cannot loop (a document that already
        // carries the descriptor reports message[1] true and is skipped).
        //
        // message[2] is the same handshake for the SEARCH state. One re-render serves both islands (they are
        // embedded together), so the two conditions are OR-ed rather than run twice. searchFocused has just been
        // cleared above, so this render is not held by the hold - and the restoring webview re-arms the hold
        // itself by refocusing the field.
        var needsOverlayRestore = !!openOverlayState && !message[1]
        var needsSearchRestore = !!openSearchState && !message[2]
        if (needsOverlayRestore || needsSearchRestore) await refreshPanelData()
    } else if (message[0] == 'getEditorNote'){
        // A two-way round-trip: a freshly loaded webview asks which note the editor is showing, so it can
        // paint the highlight straight away rather than waiting for the next selection change. Reads
        // host-held state only - no data call, no render.
        return editorNoteID
    } else if (message[0] == 'getNoteTags'){
        // A two-way round-trip (like searchTitleSuggestions): the tag overlay awaits this to prefill its
        // input with the note's current tags, comma separated.
        return await currentTagsCsv(String(message[1] || ""))
    } else if (message[0] == 'notebookPicked'){
        // Result of the in-panel notebook overlay. The purpose carries which flow opened it, so the same
        // data-API logic the desktop dialogs drive runs here unchanged.
        await applyNotebookPicked(String(message[1] || ""), String(message[2] || ""), message[3])
    } else if (message[0] == 'tagsPicked'){
        // Result of the in-panel tag overlay: the desired comma-separated titles. The diff/attach/detach
        // logic is exactly the desktop fallback's.
        // Tags change no field the note store holds, so the store path (2.7 phase 5) has nothing to settle.
        var tagsStorePath = await startOwnWrite([])
        await setNoteTagsFromCsv(String(message[1] || ""), String(message[2] || ""))
        await afterOwnWrite(tagsStorePath)
    } else if (message[0] == 'getAlarmInitial'){
        // Round-trip: the alarm overlay awaits this to prefill its date/time fields (first to-do's due
        // time, or the day start today). The desktop alarm dialog computes the same starting values.
        return await getAlarmInitialFields(Array.isArray(message[1]) ? message[1] : [])
    } else if (message[0] == 'alarmSet'){
        // Result of the in-panel alarm overlay's OK: the anchor YYYY-MM-DD / HH:MM strings plus the chosen mode and
        // active plan. The host validates the anchor and applies the plan through the shared applyAlarmPlan. The plan
        // rides across as the row-2 accumulator OBJECT (or an absolute string); applyAlarmSet's engine accepts either,
        // so forward it untouched - String()-coercing an object here would produce "[object Object]", which the plan
        // normaliser can only read as the {str:'anchor'} fallback (dragging every dated to-do onto the anchor date).
        await applyAlarmSet(Array.isArray(message[1]) ? message[1] : [], String(message[2] || ""), String(message[3] || ""),
            message[4] != null ? String(message[4]) : undefined,
            (message[5] != null && (typeof message[5] === "object" || typeof message[5] === "string")) ? message[5] : undefined)
    } else if (message[0] == 'alarmCleared'){
        // Result of the in-panel alarm overlay's "Clear alarm".
        await applyAlarmCleared(Array.isArray(message[1]) ? message[1] : [])
    } else if (message[0] == 'getEditorInitial'){
        // Round-trip: the in-panel profile editor overlay awaits this to prefill its fields, in both modes. For
        // edit it returns the profile; for create (no id) the view on screen, the same seed the desktop dialog
        // opens with (profileSeedFromCurrentView). Either way a plain object: the desktop openEditor's base64
        // prefill without the encoding. Asking changes nothing - a create cancelled after it leaves no trace.
        var initialID = message[1] != null ? Number(message[1]) : undefined
        return await getEditorInitial(initialID, initialID === undefined ? await profileSeedFromCurrentView() : undefined)
    } else if (message[0] == 'profileSaved'){
        // Result of the in-panel profile editor overlay's Create/Save. message[1] is the profile id (null on
        // create), message[2] the profile object. Same DB CRUD the desktop editor uses. A create then selects
        // the new profile exactly as the desktop createProfileClicked branch does; a save gets the same
        // post-editor refresh as the editProfileClicked branch.
        if (message[1] == null){
            var createdProfileID = await createProfile()
            await updateProfile(createdProfileID, message[2])
            lastRenderedHtml = null
            await switchToProfile(createdProfileID)
            scheduleOverview([createdProfileID])
            return
        }
        var savedID = Number(message[1])
        await updateProfile(savedID, message[2])
        if (savedID == await getCurrentProfileID()) await applyProfileHeaderState(await getProfile(savedID))
        lastRenderedHtml = null
        // Mobile-only path (the editor overlay is never opened on desktop, so this never runs there). Paint
        // fast and defer just THIS profile's overview-note rewrite to the overview lane, mirroring the
        // switch/create handlers, instead of the heavy inline refreshInterfaces the round meant to remove from
        // the interactive save path. Editing may change which to-dos show, so a full (fast) paint is
        // still issued - the search runs; only the ring body-fetches are deferred to the fill. No reconcile:
        // saving a profile mutates no note. The overview scope is the saved profile alone.
        await refreshPanelFastThenFill()
        scheduleOverview([savedID])
    } else if (message[0] == 'profileDeleteRequested'){
        // Result of the in-panel profile editor overlay's Delete. openDeleteDialog keeps its native confirm
        // message box (which shows correctly above the panel on mobile) and the ">1 profile must exist"
        // guard, unchanged. Then refresh as the deleteProfileClicked branch does, the header included: re-applied
        // only when the deleted profile was the current one.
        var currentBeforeOverlayDelete = await getCurrentProfileID()
        await openDeleteDialog(Number(message[1]))
        await applyHeaderIfCurrentProfileChanged(currentBeforeOverlayDelete)
        lastRenderedHtml = null
        await refreshInterfaces()
    }
}

/** readFreshTodoDue ********************************************************************************************************************************
 * The CURRENT due timestamp of one to-do (0 when it has no alarm, is missing, or the id is null), read fresh at drop time. The between-drop math    *
 * needs the neighbours' true present dues, not the value the webview last painted, so a due that changed since the render is honoured.               *
 ***************************************************************************************************************************************************/
async function readFreshTodoDue(todoID){
    if (!todoID) return 0
    try {
        var note = await joplin.data.get(['notes', todoID], { fields: ['todo_due'] })
        return note && note.todo_due && note.todo_due > 0 ? note.todo_due : 0
    } catch (error) {
        return 0
    }
}

/** applyBetweenDrop ********************************************************************************************************************************
 * Assigns due datetimes to the dragged to-dos so they land IN BETWEEN the temporal neighbours of the insertion gap. The neighbours' dues are read   *
 * fresh (readFreshTodoDue), the open interval is resolved by the pure betweenBounds (interior, or a group edge when a neighbour is absent - the      *
 * bottom edge anchored on the group's LAST day, which is its own date for a one-day group and the end of the slice for a period section), and the    *
 * per-to-do datetimes come from the pure sequenceBetween (dragged order preserved, strictly increasing). The result is written per id, one PUT each, *
 * exactly like the multi-select alarm plan lands. A null interval (no neighbours AND no usable group date) writes nothing.                           *
 ***************************************************************************************************************************************************/
async function applyBetweenDrop(todoIDs, prevID, nextID, groupDate, groupEndDate?){
    var dayStart = await getDayStartTime()
    var dayStartMinutes = dayStart.hours * 60 + dayStart.minutes
    var prevDue = await readFreshTodoDue(prevID)
    var nextDue = await readFreshTodoDue(nextID)
    var bounds = betweenBounds(prevDue, nextDue, groupDate, dayStartMinutes, groupEndDate)
    if (!bounds) return
    var dues = sequenceBetween(bounds.lo, bounds.hi, todoIDs.length, dayStartMinutes)
    await setTodoDuesPerId(todoIDs.map((id, index) => ({ id: id, due: dues[index] })))
}

/** showOwnWrite (2.7 phase 5) **********************************************************************************************************************
 * The own render of an action that feeds the optimistic layer on today's path - the checkbox tick, the type flip, a create - when it started on    *
 * the store path (startOwnWrite in timer.ts). The store already has the write: every helper that writes a note updates its record in the same code *
 * path, a create takes the POST's answer. So the render needs no overlay entry, no completion override and no reconcile ladder behind it. It       *
 * paints from the store at once (a fast render, no note body read, as quick as the optimistic repaint it replaces), then fills the rings of the    *
 * notes the action wrote, as the store's own render does for a drain - which reads a body only for a note whose ring was never read (a new one) or *
 * whose stamp has moved. The store's follow-up poll, armed by the write, brings Joplin's own row half a second later with whatever else the write  *
 * moved (its user_updated_time; the todo_due and todo_completed a type flip resets), and a fetched record replaces the local write whole, so       *
 * Joplin's version is the one drawn from then on.                                                                                                  *
 *                                                                                                                                                  *
 * Answers whether the action stayed on the store path. The gate is asked again before the render, between its two passes and after them: a poll    *
 * that failed while the write was out or while a pass ran leaves the store stale (a pass then reads the lagging search), and a sync may have       *
 * started. When an answer is no, the caller takes today's path from where it stands - it feeds the overlay, repaints from it and arms the ladder - *
 * so the action's result still shows before the index catches up. Asked before the render, that costs no render at all; asked between the passes,  *
 * it keeps the fill from drawing the search with nothing held over it; a store gone stale inside the fill leaves that one pass drawn from the      *
 * search, which the caller's repaint follows at once.                                                                                              *
 ***************************************************************************************************************************************************/
async function showOwnWrite(ids){
    if (!(await storeServesAction())) return false
    // The two passes are one render to the checkbox scan (2.10, asOneRender), as in refreshPanelFastThenFill.
    return asOneRender(async () => {
        await refreshPanelData({ fast: true })
        // Gone during the fast render: the fill would read the lagging search with nothing held over it, so the caller's repaint comes first.
        if (!(await storeServesAction())) return false
        await refreshPanelData({ fillCounts: true, ringsChangedOnly: new Set(ids) })
        return await storeServesAction()
    })
}

/** applyTodoChecked ********************************************************************************************************************************
 * Applies a checkbox tick: one idempotent PUT of the completion state the user set (a ms timestamp, or 0), held optimistically on the plugin side so  *
 * every render shows it until the search index agrees. There is deliberately NO immediate search-based refresh - that was the old flicker (a search   *
 * run before the index caught up repainted the tick away). Instead an optimistic repaint shows the new state at once from cache; the reconcile lane    *
 * then lets the index catch up (and retires the override the moment it does, stopping early), and the overview lane rewrites the notes on its own       *
 * debounce. A failed write rolls the optimistic state back and repaints the truth.                                                                     *
 *                                                                                                                                                     *
 * On the store path (2.7 phase 5, startOwnWrite in timer.ts) nothing is held: the store has the tick the moment it is written, and showOwnWrite       *
 * draws it from there. Only when the gate is gone by the end of the action is the override set after all, and today's repaint and arm follow.         *
 ***************************************************************************************************************************************************/
async function applyTodoChecked(todoID, checked){
    if (!todoID) return
    var completed = checked ? Date.now() : 0
    var storePath = await startOwnWrite([todoID])
    if (!storePath) setTodoCompletionOverride(todoID, completed)
    try {
        await setTodoCompleted(todoID, completed)
    } catch (error) {
        if (!storePath) clearTodoCompletionOverride(todoID)
        console.error("Cockpit: could not update the to-do's completion", error)
        await refreshPanelFastThenFill()
        return
    }
    if (storePath){
        if (await showOwnWrite([todoID])){
            scheduleOverview()
            return
        }
        // The gate went while the action ran (see showOwnWrite): hold the tick over the search from here, as today's path has from its start.
        setTodoCompletionOverride(todoID, completed)
    }
    await refreshPanelData({ optimistic: true })
    // An optimistic arm: the completion override retires the instant a search agrees, so the reconcile lane
    // may stop early once it does (unless a non-optimistic mutation joins the burst).
    scheduleReconcile(true)
    scheduleOverview()
}

/** applyInlineLineChecked (2.12, brief section 9 "Tick") *******************************************************************************************
 * A tick on an inline-tag line's box in the list: the box in the note is SET to the state the webview's box now shows (setInlineLineChecked in      *
 * core/inlineLineActions.ts: the open Markdown editor when the note is in it, the data API otherwise), and the list follows the result. The box in  *
 * the webview is already flipped, so each repaint below draws what is on screen and nothing flickers:                                              *
 *   - through the editor: the index's line was patched before the answer came back, so the repaint is immediate, from the index, with no read.     *
 *   - through the data API: the body was written with the own-write bracket and the index re-parsed it, so the panel paints as its own writes do -  *
 *     showOwnWrite on the store path (the ring of the note changes too), a fast paint and a fill off it.                                           *
 *   - the line is not in the note any more (moved out, retyped, its box gone): nothing was written, the note was read into the index again, and the *
 *     list repaints without the stale line and says so in the panel's toast. A write that failed repaints the truth and says that.                 *
 * Two ticks on lines of ONE note never write at once: each is chained behind the previous one of that note (inlineTickChains), so the second reads  *
 * the body the first wrote rather than both writing a body read before either. Ticks on different notes do not wait for each other.               *
 ***************************************************************************************************************************************************/
var inlineTickChains = new Map<string, Promise<any>>()

/** inlineLineFromMessage (2.12) ********************************************************************************************************************
 * A line action's message checked on the host before anything acts on it: the note id a non-empty string, the line number, the rank and the count  *
 * non-negative integers (the count at least 1, the rank below it), the text a string of at most 400 characters (the index cuts every line there).  *
 * The text and the twins are what the list DREW (renderInlineLineHtml, twinOf in inlineLines.js), so the editor's actions find the line the user   *
 * saw, not whatever sits at its number once lines were added above it. Anything else is null, and the action does nothing.                        *
 ***************************************************************************************************************************************************/
function inlineLineFromMessage(noteID, n, text, rank, count, twinLines?){
    var whole = (value) => typeof value === "number" && Number.isInteger(value) && value >= 0
    if (typeof noteID !== "string" || !noteID || !whole(n) || typeof text !== "string" || text.length > 400) return null
    if (!whole(rank) || !whole(count) || count < 1 || rank >= count) return null
    // The twins' line numbers as drawn (twinOf's `lines`): with twins, exactly `count` whole numbers rising, this line's at its rank; without,
    // absent or this line's alone.
    var lines = null
    if (count > 1){
        if (!Array.isArray(twinLines) || twinLines.length !== count || !twinLines.every(whole)) return null
        if (twinLines.some((value, at) => at > 0 && value <= twinLines[at - 1]) || twinLines[rank] !== n) return null
        lines = twinLines.slice()
    } else {
        if (twinLines !== undefined && !(Array.isArray(twinLines) && twinLines.length === 1 && twinLines[0] === n)) return null
        lines = [n]
    }
    return { noteID: noteID, n: n, text: text, rank: rank, count: count, lines: lines }
}

// Whether the index's line at the drawn line's number is still that line: the same text and the same twins (twinOf). Only then is it patched early.
function indexHoldsDrawnLine(drawn){
    var lines = inlineIndex().linesOf(drawn.noteID)
    var line = lines.find(each => each.n === drawn.n)
    if (!line || line.text !== drawn.text || !(line.box === 0 || line.box === 1)) return null
    var twin = InlineLinesRules.twinOf(lines, line)
    return twin.rank === drawn.rank && twin.count === drawn.count ? line : null
}

function applyInlineLineChecked(drawn, checked){
    var noteID = drawn.noteID
    // The box in the webview is already flipped. The index's line is patched to match at once - only while it is still the line drawn - so a
    // repaint that lands before this tick's own (the one after a previous tick of the note, still running) draws the box as the user left it,
    // not as it was. The tick's result corrects it when nothing was written.
    // The patched line OBJECT is kept: the undo below recognises its own patch by identity, so a re-read that replaced the line - even with the
    // box in that very state for another reason - is never undone.
    var patched = null
    var line = indexHoldsDrawnLine(drawn)
    if (line && line.box !== (checked ? 1 : 0)){
        try {
            if (inlineIndex().patchBox(noteID, drawn.n, checked)) patched = inlineIndex().linesOf(noteID).find(each => each.n === drawn.n) || null
        } catch (error) { patched = null }
    }
    var previous = inlineTickChains.get(noteID) || Promise.resolve()
    var run = () => tickInlineLine(drawn, checked, patched)
    var next = previous.then(run, run)
    inlineTickChains.set(noteID, next)
    var forget = () => { if (inlineTickChains.get(noteID) === next) inlineTickChains.delete(noteID) }
    next.then(forget, forget)
    return next
}

async function tickInlineLine(drawn, checked, patched){
    var noteID = drawn.noteID
    var result: any = null
    try {
        var twin = { rank: drawn.rank, count: drawn.count, lines: drawn.lines }
        result = await setInlineLineChecked(noteID, drawn.n, checked, drawn.text, twin)
    } catch (error) {
        console.error("Cockpit: could not set the inline line's box", error)
        result = { ok: false, reason: "failed" }
    }
    if (result && result.ok && result.via === "editor"){
        await refreshPanelData({ fast: true })
        return result
    }
    if (result && result.ok){
        if (result.written && result.storePath && await showOwnWrite([noteID])) return result
        await refreshPanelFastThenFill()
        return result
    }
    // Nothing was written. The early patch goes back (unless a re-read already replaced the line), and the repaint is forced past the equality
    // guard: the markup it draws can equal the last one painted while the box in the webview still shows the user's click.
    if (patched && inlineIndex().linesOf(noteID).indexOf(patched) >= 0){
        try { inlineIndex().patchBox(noteID, drawn.n, !checked) } catch (error) {}
    }
    notifyPanel(result && result.reason === "line-changed" ? "That line has changed in the note" : "Could not change that line in the note")
    lastRenderedHtml = null
    await refreshPanelFastThenFill()
    return result
}

/** completedBucketOf *******************************************************************************************************************************
 * Which completed-period switch governs a to-do (mirrors BaseFormat.getCompletedBucket), used to decide whether a completed to-do is visible in the   *
 * active view when evaluating an optimistic insert locally. Its answer names a key of completedSwitches' answer (formats.ts).                      *
 ***************************************************************************************************************************************************/
function completedBucketOf(record){
    if (!record.todo_due || record.todo_due <= 0) return "nodue"
    var startOfToday = new Date(); startOfToday.setHours(0, 0, 0, 0)
    var endOfToday = new Date(); endOfToday.setHours(23, 59, 59, 999)
    if (record.todo_due < startOfToday.getTime()) return "past"
    if (record.todo_due <= endOfToday.getTime()) return "today"
    return "future"
}

/** isLocallyEvaluableView **************************************************************************************************************************
 * Whether the active view's membership can be decided on the plugin side without a search. It cannot when the profile carries its own search criteria  *
 * or the user has typed extra search text, because those are arbitrary Joplin queries (tag:, title:, free words, any:1 ...). The notebook filter,      *
 * type visibility and completed switches ARE locally evaluable (see noteMatchesView), so a view with no search text can be reasoned about directly.    *
 ***************************************************************************************************************************************************/
function isLocallyEvaluableView(profile){
    // The rest of the typed text (2.12): inline terms are answered from the index, which noteMatchesView reads, so they leave a view evaluable.
    return !String(profile.searchCriteria || "").trim() && !String(getPanelSearchRest() || "").trim()
}

/** noteMatchesView *********************************************************************************************************************************
 * Whether a note/to-do record belongs in the active view, judged only by the locally-evaluable constraints: the notebook filter (including its sub-   *
 * notebooks), whether the profile lists notes, the no-due switch, and the completed-period switches. The caller must have confirmed the view is        *
 * locally evaluable (no search text) first.                                                                                                          *
 *                                                                                                                                                    *
 * filter is the notebook filter to judge against, and is a PARAMETER rather than a read of the module-level notebookFilter on purpose: every caller    *
 * decides membership for a view it has already keyed an overlay entry with (viewKeyFor(profileID, filter)), and each of them awaits at least one host  *
 * round-trip in between. Reading the live global here would let a notebook chip clicked during that await judge one view's entries by another view's    *
 * filter - deleting an insert the keyed view legitimately shows. The snapshot the caller keyed with is therefore the only correct answer.              *
 *                                                                                                                                                  *
 * viewFilters are the quick filters (2.10), snapshotted by the caller for the same reason. The completed switches are completedSwitches' answer, and   *
 * with a checkbox filter released an item is judged by the counts the ring cache holds for it: one whose body was never read is NOT decided here - it   *
 * answers false, so no entry puts it on screen unjudged, and the reconcile lane brings it in once the scan has read it.                                *
 ***************************************************************************************************************************************************/
function noteMatchesView(record, profile, notebooks, excludedSet, filter, viewFilters){
    // An excluded notebook's notes must never surface, not even optimistically, so a create/change inside one
    // is treated as not belonging to the view (which suppresses it, matching the search-side filtering).
    if (excludedSet && excludedSet.has(record.parent_id)) return false
    if (filter){
        var allowed = notebookWithDescendants(notebooks, filter)
        if (!allowed.has(record.parent_id)) return false
    }
    if (checkboxFilterActive(viewFilters)){
        var known = knownCheckboxCounts(record.id)
        if (!known || !checkboxCategoryShown(viewFilters, known)) return false
    }
    // An inline filter typed (2.12): the note must hold a line the filter accepts, as the index knows it. A note the index has not read holds no
    // line here, so it answers false - no entry puts it on screen unjudged - and the store's render brings it in once it has been read.
    var inlineFilter = getPanelInlineFilter()
    if (inlineFilter && !inlineLinesMatching(record.id, inlineViewFor(profile, { inlineFilter: inlineFilter, quickFilters: viewFilters })).length) return false
    if (record.is_todo){
        if ((!record.todo_due || record.todo_due <= 0) && !profile.showNoDue) return false
        if (record.todo_completed && record.todo_completed > 0) return !!completedSwitches(profile, viewFilters)[completedBucketOf(record)]
        return true
    }
    // A regular note appears only when the profile shows notes alongside the to-dos.
    return !!profile.showNotes
}

/** checkboxCountsUnknown / withoutCheckboxFilter (2.10) ********************************************************************************************
 * Whether a checkbox filter is released and the counts the ring cache holds for the record cannot judge it: its body has never been read, or it    *
 * was read for another version of the note (the stamp is the user_updated_time the counts were read at, and the record carries the note's current  *
 * one - an external change is usually an edit, and an edit may have added or ticked the checkboxes). A create is then simply not inserted           *
 * (noteMatchesView answers false); an external change or a type flip that leaves the item in the view by everything else writes no entry either    *
 * way - neither an insert nor a suppress, which would splice the row out by its old counts until the reconcile lane's next rung - and leaves the    *
 * item to the search, whose render reads its body.                                                                                                 *
 *                                                                                                                                                  *
 * withoutCheckboxFilter is the same view with the three checkbox buttons pressed: what the other constraints alone decide. An item it does not      *
 * match (moved out of the notebook, flipped to a note in a to-dos-only profile) is out of the view whatever its checkboxes say, and is suppressed   *
 * at once, as before 2.10.                                                                                                                         *
 ***************************************************************************************************************************************************/
function checkboxCountsUnknown(record, viewFilters){
    if (!checkboxFilterActive(viewFilters)) return false
    var known = knownCheckboxCounts(record.id)
    return !known || known.stamp !== record.user_updated_time
}

function withoutCheckboxFilter(viewFilters){
    return viewFilters ? { ...viewFilters, openCheckboxes: true, doneCheckboxes: true, noCheckboxes: true } : viewFilters
}

/** inlineLinesUnknown (2.12) ***********************************************************************************************************************
 * The same question for an inline filter: one is typed and the index holds the note's lines for another version of it (its stamp is the            *
 * user_updated_time it read the body at), or none at all. An edit may have added or removed the very line the filter asks for, so such a change    *
 * writes no entry either way and is left to the render that follows, which reads the index once the note has been read again.                      *
 ***************************************************************************************************************************************************/
function inlineLinesUnknown(record){
    if (!getPanelInlineFilter()) return false
    return inlineIndex().stampOf(record.id) !== record.user_updated_time
}

/** insertCreatedItemOptimistically *****************************************************************************************************************
 * After Cockpit creates a note/to-do, put it into the current view at once from the POST response, so the user does not wait for the search index. It  *
 * is inserted only when the active view is locally evaluable AND the fresh item satisfies it; otherwise the reconcile lane reconciles it via a search. *
 ***************************************************************************************************************************************************/
async function insertCreatedItemOptimistically(newItem, isTodo, folderID){
    // Returns whether it inserted an overlay entry, so the caller can tell the reconcile lane this arm is
    // optimistic; a create that could not be evaluated locally (or did not match the view) returns false and
    // the lane runs its offsets out until the search finds the created item.
    try {
        var profileID = await getCurrentProfileID()
        // One snapshot of the notebook filter for the whole judgement, so the view this is decided for is the
        // view the entry is keyed with even if a chip is clicked during the awaits below.
        var viewFilter = notebookFilter
        var viewQuickFilters = quickFilters
        var profile = await getProfile(profileID)
        if (!profile || !isLocallyEvaluableView(profile)) return false
        var record = {
            id: newItem.id,
            title: String(newItem.title || ""),
            parent_id: folderID,
            is_todo: isTodo ? 1 : 0,
            todo_completed: 0,
            todo_due: 0,
            user_updated_time: Date.now(),
            user_created_time: Date.now(),
        }
        var notebooks = await getNotebookMap()
        if (!noteMatchesView(record, profile, notebooks, await getExcludedNotebookIdSet(), viewFilter, viewQuickFilters)) return false
        // Scope the entry to the view it was evaluated against, so it shows in THIS profile/notebook view
        // only and never leaks into another profile's panel or overview note.
        upsertOptimisticItem(record, viewKeyFor(profileID, viewFilter))
        await refreshPanelData({ optimistic: true })
        return true
    } catch (error) {
        console.warn("Cockpit: could not optimistically insert the new item", error)
        return false
    }
}

/** reconcileExternalNoteChange *********************************************************************************************************************
 * A single external note change (onNoteChange, not one Cockpit itself is mid-flight on): fetch that one note and upsert or suppress it in the current  *
 * view under the same locally-evaluable rule, so an externally created / moved / trashed note shows or disappears without waiting for the periodic     *
 * timer. Search stays the eventual authority - the overlay entry retires as soon as a real search agrees. The single GET is the caller's cost; the     *
 * caller (timer.ts) skips it entirely while a sync is running, where hundreds of notes change and the post-sync reconciliation covers them instead.    *
 * Returns whether it left a host-held optimistic entry (an insert or a suppress), so the caller can tell the reconcile lane this arm is optimistic (it  *
 * may stop early once the index agrees) rather than a blind change that must run its offsets out; a cleared / no-op / errored reconcile returns false.  *
 ***************************************************************************************************************************************************/
export async function reconcileExternalNoteChange(noteID){
    if (!noteID) return false
    // Captured before the GET so the scope is known even on the Not-Found path in the catch below. Every
    // overlay entry this function writes is scoped to the CURRENT view, so an external change judged against
    // this profile never suppresses or inserts the note in another profile's panel or overview note.
    var profileID = await getCurrentProfileID()
    var viewFilter = notebookFilter
    var viewQuickFilters = quickFilters
    var viewKey = viewKeyFor(profileID, viewFilter)
    try {
        var profile = await getProfile(profileID)
        if (!profile) return false
        if (!isLocallyEvaluableView(profile)){
            // The view needs a search to decide membership; drop any stale overlay entry and let search rule.
            clearOptimisticItem(noteID)
            return false
        }
        var note = await joplin.data.get(['notes', noteID], {
            fields: ['id', 'title', 'parent_id', 'is_todo', 'todo_completed', 'todo_due', 'deleted_time', 'user_updated_time', 'user_created_time'],
        })
        if (!note){ clearTodoCompletionOverride(noteID); removeOptimisticItem(noteID, undefined, viewKey); return true }
        var trashed = note.deleted_time && note.deleted_time > 0
        // The mirror of applyTypeFlipOptimistically's clear, for a change made ANYWHERE ELSE (the Joplin editor,
        // another plugin's PUT): two states leave a pending tick with no row that could ever retire it - the id
        // stopped being a to-do (a note has no completion, and getTodos drops the row on the is_todo re-check
        // before the overrides are applied), and the note was TRASHED (search never returns a trashed note at
        // all, in either list). Left behind, the override outlives its 60s TTL holding the optimistic layer
        // "pending" (so the reconcile burst runs every rung instead of stopping when the index agrees) and
        // re-applies a stale tick if the item is converted back - or restored from the trash - inside the window.
        if (trashed || !note.is_todo) clearTodoCompletionOverride(noteID)
        var notebooks = await getNotebookMap()
        if (trashed){
            // Gone, not merely out of view: the record is deliberately NOT carried, since noteMatchesView cannot
            // see a trash flag and re-judging the entry by it would put the trashed row back on screen.
            removeOptimisticItem(noteID, !!note.is_todo, viewKey)
        } else if (inlineLinesUnknown(note)){
            // Under an inline filter (2.12), lines the index holds for another version of the note: not judged here, any stale entry goes.
            clearOptimisticItem(noteID)
            return false
        } else if (checkboxCountsUnknown(note, viewQuickFilters) && noteMatchesView(note, profile, notebooks, await getExcludedNotebookIdSet(), viewFilter, withoutCheckboxFilter(viewQuickFilters))){
            // In the view by everything but its checkboxes, which are not known for this version (2.10): not judged here - as on a view that
            // needs a search, any stale entry goes and the search rules.
            clearOptimisticItem(noteID)
            return false
        } else if (!noteMatchesView(note, profile, notebooks, await getExcludedNotebookIdSet(), viewFilter, viewQuickFilters)){
            removeOptimisticItem(noteID, !!note.is_todo, viewKey, note)
        } else {
            upsertOptimisticItem(note, viewKey)
        }
        // An optimistic repaint (no search) so a newly appearing / disappearing item shows at once; the
        // equality guard suppresses it when nothing visible changed, so a mere content edit does not churn.
        await refreshPanelData({ optimistic: true })
        return true
    } catch (error) {
        if (error && error.message === "Not Found"){
            clearTodoCompletionOverride(noteID)   // the note is gone; a pending tick of it can never be confirmed
            removeOptimisticItem(noteID, undefined, viewKey)
            return true
        }
        console.warn("Cockpit: could not reconcile the changed note", error)
        return false
    }
}

/** applyTypeFlipOptimistically *********************************************************************************************************************
 * Captures a type flip Cockpit itself just wrote (note <-> to-do) into the host-held overlay, so the item moves to its new section on the next paint   *
 * instead of waiting for the search index: the panel's two sections are two separate searches, and until the index catches up the to-do search still   *
 * lists a fresh note (and vice versa). The record is the POST-flip one, built from the GET the action already made, so this costs no round-trip. It     *
 * asks the same questions of it as an external change does (reconcileExternalNoteChange: trashed first, then noteMatchesView, on a locally-evaluable    *
 * view) and writes the same kinds of entry, so the onNoteChange Joplin fires for our own PUT re-derives an identical entry - the two are idempotent.    *
 * The trash question is not academic here: the flipped row may be the stale row of a note trashed elsewhere (a trash arriving mid-sync is deliberately  *
 * not reconciled per note), and no search can ever retire an insert for a trashed id, since search never returns one. Returns whether an entry was      *
 * written, so the caller can pick the optimistic repaint and tell the reconcile lane its arm may stop early.                                            *
 ***************************************************************************************************************************************************/
async function applyTypeFlipOptimistically(record){
    if (!record || !record.id) return false
    // A note has no completion, so a tick this id may still be holding is now meaningless - and being global by
    // id, nothing else would ever retire it (no to-do search can carry it any more), which would keep the
    // optimistic layer "pending" and cost the reconcile burst its early stop for the whole TTL.
    if (!record.is_todo) clearTodoCompletionOverride(record.id)
    try {
        var profileID = await getCurrentProfileID()
        var viewFilter = notebookFilter
        var viewQuickFilters = quickFilters
        var viewKey = viewKeyFor(profileID, viewFilter)
        var profile = await getProfile(profileID)
        if (!profile || !isLocallyEvaluableView(profile)) return false
        if (record.deleted_time && record.deleted_time > 0){
            // The row was the stale row of an already-trashed note: suppress it (with no record to re-judge by,
            // for the reason given in removeOptimisticItem) rather than pinning a trashed note in the panel.
            removeOptimisticItem(record.id, !!record.is_todo, viewKey)
        } else if (inlineLinesUnknown(record)){
            // Under an inline filter (2.12), lines the index holds for another version of the note: no entry, the caller's repaint decides.
            return false
        } else if (checkboxCountsUnknown(record, viewQuickFilters) && noteMatchesView(record, profile, await getNotebookMap(), await getExcludedNotebookIdSet(), viewFilter, withoutCheckboxFilter(viewQuickFilters))){
            // In the view by everything but its checkboxes, which are not known for this version (2.10): not judged here - no entry, so the
            // caller's ordinary repaint and the search decide.
            return false
        } else if (noteMatchesView(record, profile, await getNotebookMap(), await getExcludedNotebookIdSet(), viewFilter, viewQuickFilters)){
            upsertOptimisticItem(record, viewKey)
        } else {
            // The item's new type puts it outside this view (a note in a to-dos-only profile, an undated to-do
            // in a hide-undated one), so it is suppressed - from BOTH lists, since the stale index still has it.
            // The record rides along so re-enabling that very switch can take the suppression back again.
            removeOptimisticItem(record.id, !!record.is_todo, viewKey, record)
        }
        return true
    } catch (error) {
        console.warn("Cockpit: could not optimistically apply the type change", error)
        return false
    }
}

/** togglePanelVisibility ***************************************************************************************************************************
 * Toggles the main panel between shown and hidden. On mobile the panel is a tab in Joplin's own plugin panel dialog, which the user opens and       *
 * closes from the app itself, so hiding it here would leave no way of getting it back.                                                             *
 ***************************************************************************************************************************************************/
export async function togglePanelVisibility() {
    if (await isMobile()) return
    var visibility = await joplin.views.panels.visible(panel);
    await joplin.views.panels.show(panel, !visibility);
    // refreshPanelData skips its work while the panel is hidden, so a refresh is forced here when the
    // panel is being shown, otherwise it would display whatever markup it last held (or nothing).
    if (!visibility) await refreshPanelData();
}

/** creatableNotebookID *****************************************************************************************************************************
 * THE ONE RULE BEHIND THE NOTEBOOK FILTER: it must never point at a notebook the panel cannot show. Answers the given id when it is a notebook this  *
 * panel is allowed to list - present in the notebook map, and not excluded (getExcludedNotebookIdSet already carries the descendants of every        *
 * excluded notebook) - and "" otherwise.                                                                                                             *
 *                                                                                                                                                     *
 * The bug it exists to kill, reported from a real vault: with a note open in an excluded "Archive", the filter could be pointed AT Archive - by the    *
 * Whereabouts chip, by a reveal, or by a profile saved before the notebook was excluded. Nothing then agreed with anything else. The dropdown builds   *
 * its rows from the excluded-filtered list, so it could not find that id among them and fell back to its "All notebooks" label; the search WAS         *
 * narrowed to Archive, which the exclusion then emptied, so the panel showed nothing; and New note / New to-do saw a non-empty filter and created      *
 * straight into Archive without asking. Three wrong answers, one cause. Every writer of notebookFilter now goes through this, and createItem checks it *
 * again on the way out, so no path can leave the filter pointing somewhere the panel will not list.                                                    *
 ***************************************************************************************************************************************************/
function creatableNotebookID(id, notebooks, excludedSet){
    var wanted = String(id || "")
    if (!wanted) return ""
    if (!notebooks || !notebooks.has(wanted)) return ""
    if (excludedSet && excludedSet.has(wanted)) return ""
    return wanted
}

/** resolveCreatableNotebookID **********************************************************************************************************************
 * creatableNotebookID against the live notebook map and exclusion set, for the callers that do not already hold both.                                *
 ***************************************************************************************************************************************************/
async function resolveCreatableNotebookID(id){
    if (!id) return ""
    return creatableNotebookID(id, await getNotebookMap(), await getExcludedNotebookIdSet())
}

/** dropUnshowableNotebookFilter ********************************************************************************************************************
 * Clears the notebook filter when the notebook it points at has stopped being one the panel may show. Two things do that to a filter the user is      *
 * already working in, and neither is a write to the filter, so neither could be caught by the writers above: the user adds that notebook to the       *
 * Excluded notebooks setting (the resolver in settings.ts calls this), and the notebook is DELETED elsewhere in Joplin (the folder poll calls it, on   *
 * the pass where it notices and drops the cached map). Both call it just before their own repaint, so the render that follows already lists            *
 * everything. Answers whether it changed anything.                                                                                                     *
 ***************************************************************************************************************************************************/
export async function dropUnshowableNotebookFilter(){
    if (!notebookFilter) return false
    if (await resolveCreatableNotebookID(notebookFilter)) return false
    notebookFilter = ""
    lastScrollTop = 0
    return true
}

/** setNotebookFilter *******************************************************************************************************************************
 * Points the panel at one notebook (or at all of them, for "" / undefined) and repaints. THE single state write behind both routes into the notebook  *
 * filter: the panel's own dropdown (the notebookFilterChanged message) and the cockpit.filterByNotebook command another plugin executes. They share    *
 * this function rather than each writing the state, so the two can never drift - the command is the dropdown, without the dropdown.                    *
 *                                                                                                                                                     *
 * It writes the SESSION state only: the saved profile is untouched (its stored notebook is where a profile switch starts from, not where the user has  *
 * navigated to since), exactly as clicking the dropdown has always behaved. lastScrollTop is zeroed because this is a deliberate view change, and any  *
 * note pinned by an earlier reveal is dropped, since the user has just asked a different question of the panel.                                        *
 ***************************************************************************************************************************************************/
export async function setNotebookFilter(folderID){
    clearReveal()
    // The last gate on the rule above. Both routes in offer only notebooks the panel may show, so this normally
    // passes the id through untouched; what it catches is a stale one - a mobile webview reloaded from a snapshot
    // taken before the notebook was excluded, say - which would otherwise aim the panel at a notebook it will not
    // list. Falling back to "all notebooks" is the honest answer there: it is what the panel is about to show.
    notebookFilter = await resolveCreatableNotebookID(String(folderID || ""))
    lastScrollTop = 0
    // A notebook view read from the note store (2.7) shows outside writes the store has not drained yet only after this one drain.
    await catchUpNoteStore()
    await refreshPanelData()
}

/** filterByNotebook (cockpit.filterByNotebook) *****************************************************************************************************
 * The command half of the notebook filter, and half of the contract the Whereabouts plugin calls (see commands.ts). The argument is a plain notebook  *
 * id string; "" or a missing argument means "all notebooks", which is the same clear the dropdown's own "All notebooks" row performs.                  *
 *                                                                                                                                                     *
 * An id the notebook map does not hold is a NO-OP - not a clear: a caller that has lost track of a notebook (a deleted one, a stale chip) must not     *
 * silently blank the user's filter, and the panel must not be repainted for it either. The caller's execute() never throws whatever it passes, which   *
 * matters because Whereabouts fires this and forgets it.                                                                                              *
 *                                                                                                                                                     *
 * Both platforms: this is pure state plus one refresh, with no panel show/hide of any kind, so it behaves identically on the mobile panel tab.         *
 ***************************************************************************************************************************************************/
export async function filterByNotebook(folderID?){
    var id = String(folderID == null ? "" : folderID)
    if (id){
        var notebooks = await getNotebookMap()
        if (!notebooks.has(id)){
            console.warn("Cockpit: filterByNotebook was given a notebook id that does not exist", id)
            return
        }
        // An EXCLUDED notebook is a no-op for the same reason an unknown one is - the caller's filter must not be
        // blanked on its behalf - but it is not the caller's mistake, it is a setting the user made and has
        // probably forgotten, so unlike the unknown id this one says so. A chip click that silently did nothing
        // is exactly how the reported confusion started.
        if (!creatableNotebookID(id, notebooks, await getExcludedNotebookIdSet())){
            console.warn("Cockpit: filterByNotebook was given a notebook that is excluded in Cockpit's settings", id)
            notifyPanel("Cockpit: that notebook is excluded in Cockpit's settings")
            return
        }
    }
    await setNotebookFilter(id)
}

/** renderedRowIsListed *****************************************************************************************************************************
 * Whether the markup the panel has just rendered actually holds a row for this note, of either kind. This is how revealNote decides whether the note   *
 * "would render" in the current view: it asks the render itself instead of re-deriving the answer from the filters. The alternative - re-implementing  *
 * the profile's search criteria, the typed search text, the notebook filter, the exclusion boundary and the completed switches - is exactly the        *
 * duplicate that would rot. lastRenderedHtml is the content of the last paint (refreshPanelData leaves it holding the current markup whether it        *
 * painted or was suppressed by its equality guard), so it is the honest answer to "is that row on screen".                                             *
 ***************************************************************************************************************************************************/
function renderedRowIsListed(noteID){
    if (!lastRenderedHtml || !noteID) return false
    return lastRenderedHtml.includes(`data-todo-id="${noteID}"`) || lastRenderedHtml.includes(`data-note-id="${noteID}"`)
}

/** revealNote (cockpit.revealNote) *****************************************************************************************************************
 * Show the user a particular note IN THE PANEL, wherever it is: the other half of the Whereabouts contract (a double click on its notebook chip). The  *
 * argument is a plain note id string.                                                                                                                 *
 *                                                                                                                                                     *
 * DESKTOP ONLY, and for the same reason togglePanelVisibility is: on mobile the panel is a tab inside Joplin's own plugin-panel dialog, which the user  *
 * opens and closes themselves, so a plugin that shows or hides it there is fighting the app. A mobile reveal therefore does nothing at all - no show,   *
 * no filter change, no flash - rather than half of it.                                                                                                 *
 *                                                                                                                                                     *
 * The cascade, cheapest step first, stopping at the first one that puts the row on screen:                                                             *
 *   (a) the note already renders in the current view - nothing about the view changes;                                                                 *
 *   (b) it does not, so the filter switches to the note's own notebook and the typed search is cleared (the same two live states the panel's own       *
 *       controls write; the stored profile is never touched and no profile is ever switched);                                                          *
 *   (c) it STILL cannot be listed - a plain note under a to-dos-only profile, a completed to-do the completed switches hide, an item the profile's own  *
 *       searchCriteria excludes, a note inside an excluded notebook - so it is PINNED below the list as a read-only peek row. The owner's call: doing   *
 *       nothing leaves the user staring at a panel that did not answer, and a toast tells them about a note instead of showing it; the peek is the      *
 *       shape this panel already uses for "here is a note your filters hide".                                                                          *
 * Each step ends in one render, and the step's own verdict is read off that render (renderedRowIsListed) rather than re-derived from the filters.       *
 *                                                                                                                                                     *
 * The flash marker is armed BEFORE the first render, so whichever render finally lists the row carries it; the webview consumes it on that render and   *
 * ignores the ones without the row (see reconcile in panelWebview.js). The open note's own persistent highlight is untouched - Whereabouts' left click   *
 * opens the note, which reaches the panel through trackEditorNoteSelection as it always has.                                                            *
 ***************************************************************************************************************************************************/
export async function revealNote(noteID){
    if (await isMobile()) return
    if (!panel) return
    var id = String(noteID || "")
    if (!id){
        console.warn("Cockpit: revealNote was called without a note id")
        return
    }
    // Read the note BEFORE anything is shown or changed, so an id that does not resolve leaves the panel exactly
    // as it was. The field list is the whole of what the reveal needs: where the note lives (the filter switch),
    // which kind of row it would be and whether it is completed (the pinned peek row), and its title - and the version of it (user_updated_time),
    // which the checkbox filters need (below).
    var note = null
    try {
        note = await joplin.data.get(['notes', id], { fields: ['id', 'parent_id', 'is_todo', 'todo_completed', 'title', 'user_updated_time'] })
    } catch (error) {
        note = null
    }
    if (!note || !note.id){
        console.warn("Cockpit: revealNote was given a note id that does not exist", id)
        return
    }
    // With a checkbox filter released (2.10) a row is drawn only once its counts are known, and a scan still under way may not have reached this
    // note: the steps below would take it for "not listed" and move the view, or pin it, for a row the scan was about to list. Its counts are read
    // now, one body through the ring cache (nothing when they are known for this version), so each step judges it as the scan would.
    if (checkboxFilterActive(quickFilters)) await readCheckboxCounts(note)
    // This reveal supersedes any earlier one, pin and flash alike.
    clearReveal()
    revealSeq++
    revealID = String(revealSeq)
    revealNoteID = id
    // A hidden panel is shown first, exactly as togglePanelVisibility does it - refreshPanelData does no work
    // while the panel is hidden, so the renders below would otherwise paint nothing.
    var visibility = await joplin.views.panels.visible(panel)
    if (!visibility) await joplin.views.panels.show(panel, true)
    // (a) Does the current view already list it?
    await refreshPanelData()
    if (renderedRowIsListed(id)) return
    // (b) Point the panel at the note's own notebook and drop the typed search. The three state writes are
    // setNotebookFilter's, spelled out here rather than called, for two reasons: that function ends in a render
    // of its own (this step needs exactly one, and (c) may still follow) and it CLEARS the reveal, which is
    // right for every other caller and would undo the marker this reveal has just armed.
    // A note living in an EXCLUDED notebook (or in one this device cannot see) skips this step entirely: pointing
    // the filter there would aim the panel at a notebook it is not allowed to list, which is how the filter came
    // to disagree with its own dropdown. There is nothing to lose by skipping - the row could not appear either
    // way - and (c) below is the step that actually answers the reveal, by pinning the note.
    var revealFolderID = await resolveCreatableNotebookID(String(note.parent_id || ""))
    if (revealFolderID){
        notebookFilter = revealFolderID
        searchFilter = ""
        lastScrollTop = 0
        await refreshPanelData()
        if (renderedRowIsListed(id)) return
    }
    // (c) The profile itself hides it: pin it below the list instead.
    revealedNote = { id: String(note.id), parent_id: String(note.parent_id || ""), is_todo: note.is_todo, todo_completed: note.todo_completed, title: String(note.title || "") }
    await refreshPanelData()
}

/** pinNotes (cockpit.pinNotes) *********************************************************************************************************************
 * The third entry of the cross-plugin contract (2.11.1, docs/BRIEF-2.11-dates-pins-drag.md section 8): another plugin - Jot, for the note it has  *
 * just created - pins notes in Cockpit's Pinned section. Cockpit's pins are its own private per-device setting, so a command is the only way in.  *
 * The argument is an array of note ids; a bare string is taken as one id.                                                                         *
 *                                                                                                                                                 *
 * COCKPIT'S SECTION ONLY, whatever the pinTarget setting says: that setting is what the row menu's Pin does, and the caller has already decided   *
 * where it pins (Jot calls Note Tabs itself when its own setting says so). The write is the row menu's (pinInCockpit in core/pinned.ts): appended *
 * in the order given, an id already pinned left where it is, no own-write bracket since no note is written. The note need not be in the store or  *
 * even exist yet - the Pinned section's own pruning drops an id whose note is gone or trashed on a later render.                                  *
 *                                                                                                                                                 *
 * Total on its input, like the other two: an empty or malformed argument (not a string or an array of non-empty strings) warns and resolves       *
 * nothing, so nothing is pinned and nothing thrown back into the caller. Otherwise it resolves { pinned }, the ids now in the list, after one     *
 * refresh when the list changed. Both platforms: the section exists on mobile too, and nothing here shows or hides the panel.                     *
 ***************************************************************************************************************************************************/
export async function pinNotes(noteIDs?){
    var ids = typeof noteIDs === "string" ? [noteIDs] : noteIDs
    if (!Array.isArray(ids) || !ids.length || ids.some(id => typeof id !== "string" || !id.trim())){
        console.warn("Cockpit: pinNotes takes a note id or an array of note ids, and was given", noteIDs)
        return
    }
    var result = await pinInCockpit(ids.map(id => id.trim()))
    if (result.changed) await refreshPanelData()
    return { pinned: result.pinned }
}

/** refreshPanelData ********************************************************************************************************************************
 * Displays all todos in the panel, according to the formatting specified by the profile and format. The panel is only updated when the markup has  *
 * actually changed, as replacing it resets the scroll position and any in progress interaction.                                                    *
 *                                                                                                                                                  *
 * Each render counts as one in flight from its entry to its end, early returns included (asOneRender, 2.10), so the checkbox scan's next pass      *
 * never reads beside it; renderPanelData below is the render itself.                                                                               *
 ***************************************************************************************************************************************************/
export async function refreshPanelData(options?){
    return asOneRender(() => renderPanelData(options))
}

async function renderPanelData(options?){
    if (!panel) return
    // Instrumentation: bracket this refresh so the API calls it makes (search / GET / PUT / bodies) and its
    // wall time can be logged, gated behind instrument.ts's DEBUG (a no-op when off). The snapshot is taken
    // before any data work; the delta is logged just before the paint, so guarded no-paint returns cost
    // nothing but a snapshot read.
    var instrumentStart = Date.now()
    var instrumentBefore = snapshot()
    var mobile = await isMobile()
    // Fast first-paint (both platforms): render the checkbox rings from whatever is already cached WITHOUT
    // fetching note bodies, so a profile switch / startup / full refresh paints the whole row list after one
    // search instead of waiting on up to ~600 body GETs. An uncached ring renders empty (no layout shift -
    // the disc keeps its box), and the follow-up fillCounts pass below fills it. The switch/create handlers
    // and refreshInterfaces pair this fast paint with the fill so the rings arrive a beat later.
    var fast = !!(options && options.fast)
    // Background count-fill: the follow-up render after a fast paint. It reuses the fast paint's cached search
    // (no new round-trip) but fetches the note bodies (viewport first) so the rings fill, then paints once.
    // The lastRenderedHtml guard makes it a no-op when nothing changed (a warm cache / a switch back).
    var fillCounts = !!(options && options.fillCounts)
    // Optimistic render: reuse the last search for the active query and layer the host-held overlay/overrides
    // on top (getTodos/getNotes via the viewState flag below), so a tick/create/external-change shows at once
    // without another search. Any-platform; the equality guard still suppresses a render that changes nothing.
    var optimistic = !!(options && options.optimistic)
    // The note store's render of a drain (2.7, renderStoreChange in timer.ts): its fill reads only the changed rings - those read before whose note
    // changed since, and those of the notes the drain fetched (the Set this carries).
    var ringsChangedOnly = options && options.ringsChangedOnly ? options.ringsChangedOnly : null
    // Dialog guard (mobile only): while a Cockpit dialog is open, a panel refresh calls setHtml, which
    // re-asserts the panel viewer's native React Native Modal on top of the dialog's Modal - the "the
    // dialog popped up behind the panel" bug. Skipping the refresh keeps the dialog on top. The guard
    // clears in openPluginDialog's finally once the dialog is dismissed, and every dialog site issues a
    // refresh afterwards on mobile (including the alarm and styler cancel paths, which refresh only on
    // mobile precisely so a skipped refresh is not lost), so nothing is left stale. Gated to mobile:
    // desktop has no such Modal stacking limitation, so its refresh timing stays byte-for-byte unchanged.
    if (mobile && isDialogOpen()) return
    // Mobile only: hold the refresh while the search field has focus. A setHtml on mobile is a full webview
    // reload that would wipe the search input, caret, suggestion list and soft keyboard mid-typing; the held
    // refresh runs when the field blurs (searchFocusChanged). Gated to mobile: on desktop setHtml keeps the
    // field's module-state draft, which restoreSearchDraft paints back, so its refresh timing is unchanged.
    if (mobile && searchFocused && !(options && options.renderWhileSearchFocused)) return
    // Building the markup runs the full search / notes / body query cycle, so it is skipped while the
    // panel is hidden (a closed desktop panel, or a plugin dialog the user has not opened on mobile),
    // which otherwise happens on every 60s timer tick and its follow-ups for no visible effect. The
    // equality guard below still holds the last rendered markup, so the panel renders fresh the moment
    // it is shown again (togglePanelVisibility forces a refresh on show). Any panels.visible() oddity
    // defaults to "visible" so the current behaviour is preserved.
    // On mobile the visibility skip is not applied: the panel is a tab in Joplin's plugin-panel
    // dialog, which the user opens themselves, and togglePanelVisibility (the only forced refresh on
    // show) early-returns on mobile. If panels.visible() reports the not-yet-opened tab as hidden
    // (UNKNOWN #6 in docs/MOBILE.md), skipping here would leave the tab empty on first open with
    // nothing to force a render. Always rendering on mobile restores the pre-batch behaviour that kept
    // the panel current; the skip stays on desktop, where togglePanelVisibility forces a refresh on show.
    var panelVisible = true
    try {
        panelVisible = mobile || await joplin.views.panels.visible(panel)
    } catch (error) {
        console.warn("Cockpit: could not read panel visibility; assuming visible", error)
    }
    if (!panelVisible) return
    // Claim a generation for this run BEFORE any of the awaited data work below. A later run started while
    // this one is still awaiting will claim a higher number; this run then discards itself at the paint
    // guard rather than clobbering the newer paint. Claimed after the early no-paint returns above so those
    // do not needlessly supersede an in-flight run.
    var myGeneration = ++refreshGeneration
    // Whether this render is still the current one (2.10): a scan's reads stop between chunks once a newer render has claimed a generation, since
    // this one's paint would be discarded at the guard below (see the checkbox scan's continuation). Handed only to a render that scans.
    var scanIsCurrent = () => myGeneration === refreshGeneration
    // This render's scan pass (2.10): one time budget for the reads of both its sections, started by its first chunk (checkboxScanPassMs).
    var scanPass = { deadline: 0 }
    // The redraw stamp (2.7): what this render is drawn from, taken before any of it is read, so a change that lands while it runs leaves the
    // stamp older than the markup and the next tick draws again - never the other way round. Taken only for a render that can finish complete:
    // not a fast paint (rings from the cache), not an optimistic one (the cached answer and the overlay). A render under way means the panel is
    // not known to be current, so the last stamp is dropped first; only a render that finishes complete puts one back (recordPanelRedraw).
    var redrawnFrom = !fast && !optimistic ? await redrawStamp() : null
    beginPanelRedraw()
    var ringsDeferredBefore = ringBodiesDeferred()
    var profileID = await getCurrentProfileID()
    var profile = await getProfile(profileID)
    if (!profile) return
    // Re-validate the optimistic INSERT overlay against the CURRENT view before it is folded into this render.
    // An overlay entry is scoped by viewKey (profileID + notebookFilter), which does NOT capture the profile's
    // visibility switches - so editing e.g. showNoDue or a completed-bucket switch after an item was inserted
    // leaves the viewKey unchanged and a now-hidden item's insert still matching it. The item's own search can
    // never retire that entry (the server filter it was hidden by - due:19700201 / iscompleted:0 - keeps excluding
    // it), so it would otherwise leak into the edited view until the TTL: the CI-caught "undated to-do in a
    // hide-undated profile" regression. Re-running noteMatchesView here drops exactly those stale inserts; a
    // still-matching entry is kept so a profile that still shows the item goes on showing it promptly (no
    // over-fix). When the view can no longer be decided locally (the profile gained searchCriteria, or the user
    // typed search text) no insert may be carried at all, so they are all dropped and the search rules. The same
    // pass takes back a suppress the view now contradicts - one written because a flip pushed the item out of a
    // switch the user has since turned back ON, which nothing else could ever retire. Gated on a pending overlay,
    // so an ordinary render (nothing overlaid) pays only a size check.
    var locallyEvaluable = isLocallyEvaluableView(profile)
    // ONE snapshot of the notebook filter for this whole render: the key below, the predicate that judges the
    // entries against it, the view state the two merges consume, and the finalize that closes the cycle all use
    // it. Read live, they could disagree - the excluded-notebook read alone is a host round-trip a chip click can
    // land inside - and an entry keyed for this view would be judged by the next view's filter and dropped.
    var viewNotebookFilter = notebookFilter
    // The quick filters (2.10), snapshotted with the notebook filter for the same reason, and whether this render runs the checkbox scan: with a
    // checkbox filter released, the sections report the rows they could not judge yet into checkboxScan (see continueCheckboxScan).
    var viewQuickFilters = quickFilters
    var checkboxScan = checkboxFilterActive(viewQuickFilters) ? { unread: 0 } : null
    if (hasPendingItemOverlay()){
        var revalidationKey = viewKeyFor(profileID, viewNotebookFilter)
        if (locallyEvaluable){
            var revalidationNotebooks = await getNotebookMap()
            var revalidationExcluded = await getExcludedNotebookIdSet()
            revalidateOptimisticInserts(revalidationKey, record => noteMatchesView(record, profile, revalidationNotebooks, revalidationExcluded, viewNotebookFilter, viewQuickFilters))
        } else {
            revalidateOptimisticInserts(revalidationKey, () => false)
        }
    }
    // isMobile is carried into the view state so the row HTML generators (renderTodoRow / renderNotesSection)
    // can omit the desktop-only action tooltips on mobile, where hover does not exist and the row already has
    // its long-press flows. Every other platform branch in those generators keys off the same flag.
    // keepMistypedRows: on a view whose membership only a search can decide, the overlay carries nothing, so a
    // search row whose is_todo contradicts its list is all the panel has of that item - dropping it would blank
    // the row from BOTH sections for the whole index lag (the user's own type flip would look like a delete).
    // Such a view therefore keeps the row where the index still files it, exactly as before the re-check existed;
    // the two lists can never both hold it, since the index answers type:todo and type:note from one stale value.
    // The typed search as this render reads it (2.12, searchParts): searchFilter is what the fetches send to Joplin - the rest, which is the typed
    // text itself while inline tags are off or none is typed - and inlineFilter the inline terms the formats narrow the rows by (null for none).
    var viewSearch = searchParts()
    var panelViewState = { ...calendarViewState, notebookFilter: viewNotebookFilter, searchFilter: viewSearch.rest, inlineFilter: viewSearch.filter, inlineDated: inlineLinesPressed(), sort: { field: sortField, direction: sortDirection }, fastCheckboxCounts: fast, fillCounts: fillCounts, priorityStart: estimateFirstVisibleIndex(), optimistic: optimistic, isMobile: mobile, keepMistypedRows: !locallyEvaluable, notesLimit: notesLimit, todoLimits: new Map(todoSectionLimits), todoBudget: todoDrawBudget, ringsChangedOnly: ringsChangedOnly, quickFilters: viewQuickFilters, checkboxScan: checkboxScan, scanIsCurrent: checkboxScan ? scanIsCurrent : null, scanPass: checkboxScan ? scanPass : null }
    // The selected-day setting (2.11) makes the list and week views' day headings select a day on a click; the formats read it from here.
    ;(panelViewState as any).selectableDays = await isNewTodoDueOnSelectedDay()
    // Notes on dates (2.11): a profile that shows its notes on the day they were created or last updated (notesOnDates) has the Notes section's
    // own set read once, here, by the section's fetch, and handed to the formatter in the view state, which draws each note on its day among the
    // to-dos; the Notes section is then not drawn. Every other profile takes the old path below, untouched.
    // The week planner and the month read every note of the days they draw (drawnRange, section 7 of the 2.11 brief) when the note store serves
    // the view; worked out here, once, from the calendarViewState.anchor this render's view state copied, which is the one the formatter draws by
    // (a step the user takes mid-render belongs to the next render). null for the other formats.
    var datedRange = notesOnDates(profile) ? drawnRange(profile, panelViewState.anchor) : null
    var datedNotes = notesOnDates(profile) ? await fetchSectionNotes(profile, panelViewState, datedRange) : null
    // Inline-tag lines (2.12, brief section 7): when the view draws them (an inline filter typed, or the header button pressed), the notes that
    // bring their lines along are read once (fetchInlineNotes) and handed to the formatter, which places every line under a row or a carrier;
    // the lines it could hang under no row go to the Notes section below. One budget counts the lines of the whole render (inlineDraw).
    // Without such a view none of this exists and the render is the one it was.
    var inlineView = inlineViewFor(profile, panelViewState)
    var inlineNotes = inlineView ? await fetchInlineNotes(profile, panelViewState) : null
    var inlineDraw = inlineView ? { left: INLINE_LINES_PER_RENDER, cut: 0 } : null
    var formatterState: any = datedNotes ? { ...panelViewState, datedNotes: datedNotes } : panelViewState
    if (inlineView) formatterState = { ...formatterState, inlineNotes: inlineNotes ? inlineNotes.notes : [], inlineDraw: inlineDraw }
    var formatter = getFormatter(profile, 'html', formatterState)
    var todosHtml = await formatter.renderHtml()
    var notesHtml = ""
    var inlineSection = inlineView ? formatter.getInlineSection() : null
    if (profile.showNotes && !datedNotes){
        notesHtml = await renderNotesSection(profile, inlineSection ? { ...panelViewState, inlineSection: inlineSection, inlineDraw: inlineDraw } : panelViewState)
        todosHtml = profile.notesPosition === "before" ? notesHtml + todosHtml : todosHtml + notesHtml
    } else if (inlineSection && inlineSection.lines.size){
        // No Notes section of the profile's own (notes hidden, or drawn on their days): one for the carriers of the notes whose lines found no row.
        notesHtml = renderInlineNotesSection(null, inlineSection, { ...panelViewState, inlineDraw: inlineDraw })
        todosHtml = profile.notesPosition === "before" ? notesHtml + todosHtml : todosHtml + notesHtml
    }
    // More lines than one render draws: said once, after the list and the Notes section.
    if (inlineDraw && inlineDraw.cut > 0) todosHtml += renderInlineLinesCapFooter()
    // While the scan has rows left to read, one line above the list says how many are still being read (they are left out until they are).
    if (checkboxScan && checkboxScan.unread) todosHtml = renderCheckboxScanLine(checkboxScan.unread) + todosHtml
    // Likewise while the inline-tag index still has notes to read (2.12) under a view that draws from it: the rows narrowed so far are what is
    // known, and the line says the rest is coming. The index's own render brings the rest in as it reads (brief section 5).
    var inlinePending = inlineView ? inlineIndexPending() : 0
    if (inlinePending > 0) todosHtml = renderInlineTagScanLine(inlinePending) + todosHtml
    // Both of the view's lists have now consulted the overlay, so a suppress can be judged against the pair of
    // them and retired once neither returns the id (a single merge only ever sees half the answer). The profile's
    // own showNotes is passed on: with no notes section there is no second merge, and nothing that list could
    // render, so its verdict counts as absent rather than leaving the entry to the TTL. The key comes from the
    // SNAPSHOT the two merges used, never the live notebookFilter: a chip clicked mid-render would otherwise
    // finalize a different view than the one just merged, leaving this render's verdicts unconsumed.
    finalizeOverlay(viewKeyFor(profileID, panelViewState.notebookFilter), !!profile.showNotes)
    // Results outside current filters (read-only peek). Trigger: the search box holds non-empty text AND the
    // fully-filtered view - the to-dos the formatter just rendered (getRenderedTodoCount, recorded by its own
    // fetchTodos) plus the notes section when the profile shows one - came out with zero rows. renderNotesSection
    // returns "" for zero notes, so this decision needs no extra query. Only in that case is ONE unfiltered
    // search run (renderOutsideResultsSection); with any visible row, or an empty search box, nothing extra runs
    // and the markup stays byte-for-byte as before. This is a pure read - no profile, notebook-picker or setting
    // is touched - and it honours the fast option, which is carried in panelViewState for the checkbox rings.
    // A view the scan is still reading is not empty yet (2.10): the peek waits for the scan to say so.
    // The peek searches what Joplin reads (2.12): the rest of the typed text, so a search of inline terms alone runs no peek at all, and an
    // index still reading is not an empty view yet, as a scan still reading is not.
    var outsideSearchText = String(viewSearch.rest || "").trim()
    var filteredViewIsEmpty = formatter.getRenderedTodoCount() === 0 && notesHtml === "" && !formatter.drewDatedNotes() && !formatter.drewInlineLines() && !(checkboxScan && checkboxScan.unread) && !(inlinePending > 0)
    // While an inline filter is typed there is no peek at all: it would search the rest alone and offer notes without a matching line.
    if (outsideSearchText && filteredViewIsEmpty && !viewSearch.filter){
        todosHtml += await renderOutsideResultsSection(profile, panelViewState, outsideSearchText)
    }
    // The revealed pin (revealNote's step (c)): a note the active profile cannot list, kept below the list as
    // a read-only peek row until the user moves on. It is re-emitted by EVERY render, which is what carries it
    // through the background refreshes, and it runs no search of its own - the record is already in hand, so
    // the section costs one (TTL-cached) notebook-map read and the exclusion set the heading picks its wording
    // from. The two peeks cannot collide in practice: a reveal clears the typed search, which is the ordinary
    // peek's own trigger, and committing a search clears the pin.
    if (revealedNote) todosHtml += await renderRevealedNoteSection(revealedNote, panelViewState)
    // The Pinned section (2.11): first in the list in every format, drawn from Cockpit's pins alone and so in every profile, and every row of a
    // pinned note marked for the row menu. Added after the empty-view decision above, which it therefore never counts as content.
    todosHtml = await withPinnedSection(todosHtml, profile, panelViewState)
    var controlsHtml = await getControlsHTML(profileID)
    // The theme block is rebuilt on every render (never memoised) so that a theme-setting change
    // alters the markup and gets past the equality guard below. It sits before the custom CSS, which
    // is injected last and still overrides it.
    var themeCss = await buildThemeCss()
    var customCss = sanitizeCss(await getCustomCss())
    // A hidden marker element carried in the rendered markup on mobile. panelWebview.js reads it on
    // every re-render and adds the cockpit-mobile class to the persistent #joplin-plugin-content
    // wrapper, so mobile-only CSS/JS can branch off it. Empty on desktop, so the desktop markup and DOM
    // are unchanged.
    var rootMarker = mobile ? '<div id="cockpitPlatform" hidden></div>' : ''
    // Overlay reload-survival (mobile): embed the open-overlay descriptor as a JSON data island so a
    // host-reloaded webview can reconstruct the overlay (see openOverlayState). It is part of the
    // equality-compared content below on purpose: openOverlayState is null in every ordinary render (an
    // open overlay guards refreshes, so no render happens while it is up), leaving the island empty and
    // the equality guard untouched; the ONE render where it is non-null is the reconstruct render, whose
    // differing content is exactly what must get past the guard to reach setHtml. "</" is neutralised so a
    // note id/title inside the descriptor cannot close the script element early. Empty on desktop.
    var overlayStateIsland = (mobile && openOverlayState)
        ? `<script id="cockpitOverlayState" type="application/json">${JSON.stringify(openOverlayState).replace(/</g, "\\u003c")}</script>`
        : ''
    // Search reload-survival (mobile): the in-progress search state, embedded the same way and for the same
    // reason. It is non-null only while the user is actually working in the field - and on mobile every render
    // is held while that field has focus - so an ordinary render embeds nothing and the equality guard below is
    // untouched; the ONE render where it is non-null is the reconstruct render, whose differing content is
    // exactly what must get past the guard. "</" is neutralised so a tag/notebook name inside the typed draft
    // cannot close the script element early. Empty on desktop.
    var searchStateIsland = (mobile && openSearchState)
        ? `<script id="cockpitSearchState" type="application/json">${JSON.stringify(openSearchState).replace(/</g, "\\u003c")}</script>`
        : ''
    // The one-shot reveal marker, embedded in the markup rather than pushed as a message (see revealedNote /
    // revealID). It is part of the equality-compared content on purpose: a NEW reveal has to get past the guard
    // even when the view it lands in is otherwise byte-identical to the one on screen, while an UNCHANGED marker
    // leaves the guard exactly as strict as it was. The webview consumes it once, on the render that holds the row.
    var revealAttributes = revealID ? ` data-reveal-id="${escapeHtml(revealID)}" data-reveal-note="${escapeHtml(revealNoteID)}"` : ''
    // The pin target, for the row menu's Pin labels (2.11): nothing for the default, so the default list is the one before 2.11.
    var pinTarget = await pinTargetAttribute(mobile)
    var contentHtml = panelTemplate
        .replace("<<REVEAL>>", () => revealAttributes + pinTarget)
        .replace("<<THEME_CSS>>", () => themeCss)
        .replace("<<CUSTOM_CSS>>", () => customCss)
        .replace("<<ROOT_MARKER>>", () => rootMarker)
        .replace("<<CONTROLS>>", () => controlsHtml)
        .replace("<<TODOS>>", () => todosHtml)
        .replace("<<OVERLAY_STATE>>", () => overlayStateIsland)
        .replace("<<SEARCH_STATE>>", () => searchStateIsland)
    // The markup has been computed, which is the cost the per-tick record counts as a render (instrument.ts), painted or not.
    countRender()
    // Out-of-order guard: if a newer run has started while this one was awaiting its data, discard this run
    // now - BEFORE touching lastRenderedHtml or painting - so a slow older run cannot overwrite the newer
    // paint (nor corrupt the equality baseline with markup that never reached the panel). The newer run owns
    // the paint. Any note bodies this run fetched already warmed the shared cache, so nothing is wasted.
    if (myGeneration !== refreshGeneration) return
    // What each to-do group drew under the cap and the budget, for the next "show more" to widen from (see todoSectionLimits).
    lastDrawnTodoLimits = formatter.getDrawnTodoLimits()
    // The panel now shows this markup (painted below, or already on screen). It is COMPLETE when nothing about it is provisional: a stamp was
    // taken (neither fast nor optimistic), and no ring was left unread (the per-refresh body cap, or a changed-only fill). Only then may the
    // periodic tick take it as current until one of its inputs moves.
    recordPanelRedraw(redrawnFrom && ringBodiesDeferred() === ringsDeferredBefore ? redrawnFrom : null)
    // The checkbox scan's next batch (2.10), owed while rows are left unread - by a render that read some (the batch ran out), or by one that
    // reads none by design (a fast paint, an optimistic repaint, a store drain's changed-only fill). A render that could read and read nothing
    // with rows still unread has nothing it can read for them (an overlay row, which the search brings in), so it does not loop. Asked of the
    // render that is still current, before the equality guard, so an unchanged repaint goes on scanning too. Any other current render ends
    // whatever pass an older one left pending: its view has nothing more to read, or is not scanning at all.
    if (checkboxScan && checkboxScan.unread && (snapshot().bodies > instrumentBefore.bodies || fast || optimistic || !!ringsChangedOnly)) scheduleCheckboxScan(myGeneration)
    else cancelCheckboxScan()
    // The equality guard compares content only: the scroll-top and render-nonce placeholders are still
    // present here and are filled in below. Comparing before they are stamped keeps the guard working -
    // otherwise the ever-incrementing nonce would defeat it, forcing a setHtml (a full webview reload on
    // mobile) on every 60s timer tick when nothing has actually changed.
    if (contentHtml === lastRenderedHtml) return
    lastRenderedHtml = contentHtml
    // A real render is happening: bump the nonce and stamp it plus the current scroll position into the
    // markup, so the (re)loaded webview restores the position and tags its scroll posts with this nonce.
    renderNonce++
    var htmlString = contentHtml
        .replace("<<SCROLL_TOP>>", () => String(lastScrollTop))
        .replace("<<RENDER_NONCE>>", () => String(renderNonce))
    countPaint()
    await joplin.views.panels.setHtml(panel, htmlString);
    logRefresh(fast ? "fast" : fillCounts ? "fill" : optimistic ? "optimistic" : "full", instrumentBefore, instrumentStart)
}

/** refreshPanelFastThenFill ***********************************************************************************************************************
 * The interactive first-paint path. It paints the whole row list at once WITHOUT any note-body fetches (empty rings), then runs the background pass    *
 * that fetches the bodies (nearest the viewport first) and repaints once with the real rings. A profile switch / create / save uses it so the panel    *
 * appears after a single search instead of stalling on up to ~600 body GETs. options carries the render flags: a switch passes optimistic so a         *
 * previously viewed profile paints straight from the cached result set (zero searches) with the host-held override map layered on. The generation      *
 * guard inside refreshPanelData discards either paint if a newer refresh has superseded it, and the equality guard makes the fill a no-op when the     *
 * rings did not actually change (a warm cache, a switch back).                                                                                         *
 ***************************************************************************************************************************************************/
async function refreshPanelFastThenFill(options?){
    var base = options || {}
    // One render as far as the checkbox scan is concerned (asOneRender): a pass the fast paint owes waits for the fill, which reads that batch itself.
    await asOneRender(async () => {
        await refreshPanelData({ ...base, fast: true })
        await refreshPanelData({ ...base, fillCounts: true })
    })
}

/** The checkbox scan's continuation (2.10) *********************************************************************************************************
 * With a checkbox filter released, a row can only be drawn once its body has been read, and a render reads bodies for at most one pass's time      *
 * budget before it paints (checkboxScanPassMs in joplin.ts, shared by its two sections through scanPass in the view state). The rest is read by    *
 * continuation passes the host schedules itself, one after another, each a fill render: it reuses the list the render before it fetched (no        *
 * search, no listing), reads for the next budget, and repaints - which the equality guard turns into nothing when the pass changed nothing on      *
 * screen. The periodic tick would get there too, but only once per refresh interval (60 s by default).                                             *
 *                                                                                                                                                  *
 * A pass is scheduled on a zero timer by the render that left rows unread (refreshPanelData decides when one is owed), and it carries that         *
 * render's refreshGeneration: by the time it fires, any newer render - a profile switch, a notebook or search change, a filter toggle, a tick -    *
 * has claimed a newer one, and the pass is dropped. That newer render schedules a pass of its own if its view still has rows to read, so the scan  *
 * follows the view it is for and never outlives it. One timer at most is pending (a new one replaces it). Nothing is scheduled, held or listened   *
 * to while no checkbox filter is released, and the scan ends when no unread row is left.                                                           *
 *                                                                                                                                                  *
 * A pass never reads beside a render. The timer is armed before the render that armed it paints, and in Joplin a zero timer fires during any host  *
 * round-trip - that render's setHtml, the panels.visible of the fill that follows a fast paint - before the next render has claimed its            *
 * generation, so the generation alone cannot keep the two from reading the same rows. So every render is counted from its entry to its end         *
 * (panelRendersInFlight, through asOneRender), and so is a sequence of renders that belong together: a fast paint and its fill                     *
 * (refreshPanelFastThenFill, renderStoreChange, showOwnWrite), the startup's fast paint, overview pass and fill (refreshInterfaces), a profile     *
 * switch's paints and its truth refresh (switchToProfile). A pass that fires while any is in flight leaves itself owed, and the last one out       *
 * re-arms it if its generation is still current; otherwise the render that superseded it has decided for itself. And a pass already reading when a *
 * newer render starts stops between chunks of 20 (scanIsCurrent, handed to attachCheckboxCounts in joplin.ts through the view state), since its    *
 * paint would be discarded: at most the chunk in flight is read after the view changed.                                                            *
 ***************************************************************************************************************************************************/
var checkboxScanTimer = null
var checkboxScanOwed = 0
var panelRendersInFlight = 0

/** asOneRender (2.10) ******************************************************************************************************************************
 * Runs work - one render, or a sequence of them that belongs together - as one render in flight for the checkbox scan (see above), and re-arms the  *
 * pass owed meanwhile once nothing is in flight any more. Returns what work returns.                                                               *
 ***************************************************************************************************************************************************/
export async function asOneRender(work){
    panelRendersInFlight++
    try {
        return await work()
    } finally {
        panelRendersInFlight--
        if (!panelRendersInFlight) rearmOwedCheckboxScan()
    }
}

function cancelCheckboxScan(){
    checkboxScanOwed = 0
    if (!checkboxScanTimer) return
    clearTimeout(checkboxScanTimer)
    checkboxScanTimer = null
}

function scheduleCheckboxScan(generation){
    cancelCheckboxScan()
    // The callback returns the promise so the pass is awaitable (harnessable); setTimeout ignores it.
    checkboxScanTimer = setTimeout(() => {
        checkboxScanTimer = null
        return continueCheckboxScan(generation)
    }, 0)
}

async function continueCheckboxScan(generation){
    if (generation !== refreshGeneration) return
    if (panelRendersInFlight){
        checkboxScanOwed = generation
        return
    }
    try {
        await refreshPanelData({ fillCounts: true })
    } catch (error) {
        console.warn("Cockpit: could not read the checkboxes of the next batch", error)
    }
}

// The last render out: a pass owed while renders were in flight runs now, on a zero timer of its own, unless a newer render has claimed the view.
function rearmOwedCheckboxScan(){
    var owed = checkboxScanOwed
    checkboxScanOwed = 0
    if (owed && owed === refreshGeneration) scheduleCheckboxScan(owed)
}

/** syncButtonTooltip *******************************************************************************************************************************
 * The tooltip for the Synchronize button. While a sync runs it says so and hints that clicking cancels (Joplin's command is a toggle); otherwise it  *
 * shows when the last sync finished, how long it took, and whether it had errors, as far as those are known.                                         *
 ***************************************************************************************************************************************************/
function syncButtonTooltip(sync){
    if (sync.syncing) return "Syncing… (click to cancel)"
    var text = "Synchronize"
    if (sync.lastCompletedAt){
        var time = new Date(sync.lastCompletedAt)
        var hh = String(time.getHours()).padStart(2, "0")
        var mm = String(time.getMinutes()).padStart(2, "0")
        text += ` — Last sync: ${hh}:${mm}`
        if (sync.lastDurationMs != null) text += ` (${Math.round(sync.lastDurationMs / 1000)}s)`
        if (sync.lastWithErrors) text += " — with errors"
    }
    return text
}

/** getControlsHTML *********************************************************************************************************************************
 * The three control rows at the top of the panel: the profile picker with the create buttons, the notebook filter with the quick filters and the   *
 * synchronize button, and the search field. Profile management lives inside the profile dropdown as its last entries.                              *
 ***************************************************************************************************************************************************/
async function getControlsHTML(currentProfileID){
    // The notebook filter offers every notebook, not only the ones the current to-dos live in, so a
    // notebook can be picked even when the active profile's filter hides its to-dos. getNotebookMap
    // is TTL-cached, so this is cheap. Excluded notebooks (and their descendants) are dropped, so the
    // feature hides them from the filter dropdown and the mobile picker too, not only from the results.
    var excludedSet = await getExcludedNotebookIdSet()
    var notebooks = [...(await getNotebookMap()).values()]
        .filter(notebook => !excludedSet.has(notebook.id))
        .sort((first, second) => String(first.path).localeCompare(String(second.path)))
    var mobile = await isMobile()
    var sync = getSyncStatus()
    // The create buttons are labelled on desktop; on mobile they become icon-only (the icon and the title
    // tooltip are kept) so the narrow header gives its width to the profile dropdown instead. Custom panel
    // CSS stays a desktop-only feature reached from the Tools menu, so there is no mobile styler button.
    // The desktop button carries BOTH label wordings - the full one and the short one - and panel.css shows
    // exactly one of them (or neither) for the panel's current width, so the row degrades in two stages and
    // never wraps to a second line. The title/aria-label stay the full wording at every stage, so the
    // icon-only state is still named for a tooltip and for assistive tech. Only the desktop buttons take a
    // right-click (2.8, runCreateButton); the mobile markup is the one it has always been.
    // The desktop tooltip tells both routes (2.8): a button that does one thing on a click and another on a
    // right-click cannot be explained by its name alone, and the settings are two screens away. The accessible
    // name stays the plain wording, which is also what the e2e specs locate the buttons by. Neither setting is
    // read on mobile, whose buttons do one thing.
    var clickRoute = mobile ? null : await getCreateButtonClickRoute()
    var rightClickRoute = mobile ? null : await getCreateButtonRightClickRoute()
    var createButtons = mobile
        ? iconButton("note", "New note", "onNewNoteClicked()") + iconButton("todo", "New to-do", "onNewTodoClicked()")
        : `<button type="button" class="create-button" title="${createButtonTooltip("New note", clickRoute, rightClickRoute)}" aria-label="New note" onclick="onNewNoteClicked()" oncontextmenu="onNewNoteRightClicked(event)">${icons["note"]}<span class="create-label -long">New note</span><span class="create-label -short">Note</span></button>
            <button type="button" class="create-button" title="${createButtonTooltip("New to-do", clickRoute, rightClickRoute)}" aria-label="New to-do" onclick="onNewTodoClicked()" oncontextmenu="onNewTodoRightClicked(event)">${icons["todo"]}<span class="create-label -long">New to-do</span><span class="create-label -short">To-do</span></button>`
    // The "-sync" class gives the button a stable selector for the mobile long-press adapter (which
    // shows its status tooltip as a toast, since touch has no hover). It has no CSS of its own, so it is
    // inert on desktop; "-syncing" still drives the spin animation while a sync runs.
    var syncButton = iconButton("refresh", syncButtonTooltip(sync), "onSynchronizeClicked()", (sync.syncing ? "-syncing " : "") + "-sync")
    // The tag and notebook names that feed the search field's autocomplete, embedded as a JSON
    // island the webview reads. It is user content, so "</" is neutralised (as <) to keep a
    // name from closing the script element early, and the webview builds the dropdown with
    // textContent so nothing here is interpreted as markup.
    var tags = await getAllTags()
    // The notebook id is carried alongside title/path so the mobile in-panel notebook overlay can be
    // built straight from this island (the same list the autocomplete reads), and notebookFilter lets the
    // webview know whether "All notebooks" is active when deciding if a New note needs the notebook
    // overlay. The autocomplete only reads title/path, so the extra fields are inert there and on desktop.
    // The mobile gesture-trace diagnostic (off by default) rides in the island the webview already reads, so
    // it costs no extra round-trip and no new plumbing. The build's own switch comes FIRST and short-circuits the
    // read: a shipping build never even asks for the stored value, so a profile that still has a stale true from
    // the days the toggle was public (see resetUnavailableGestureTrace) cannot put the strip on the panel - not
    // even on the first render, before that startup reset has landed.
    var gestureTrace = gestureTraceAvailable && !!(await joplin.settings.value(gestureTraceSettingKey))
    // Inline tags (2.12): the switch rides in the island as `inlineTags: true` while it is on, and is absent otherwise, so the island of a panel
    // without the feature is byte for byte the 2.11.1 one. The webview opens the @ / + / # / from: / to: / box: lists only while it is there; the
    // names themselves come by message (inlineTagSuggestions), never in every render's markup. The field's placeholder names the terms likewise.
    var inlineTagsOn = isInlineTagsEnabled()
    var searchData = JSON.stringify({
        gestureTrace: gestureTrace,
        tags: tags.map(tag => tag.title),
        notebooks: notebooks.map(notebook => ({ id: notebook.id, title: notebook.title, path: notebook.path })),
        notebookFilter: notebookFilter,
        ...(inlineTagsOn ? { inlineTags: true } : {}),
    }).replace(/</g, "\\u003c")
    var searchPlaceholder = inlineTagsOn ? "Search... tag: notebook: title: @ + # from: to: box: — any:1 = OR" : "Search... tag: notebook: title: — any:1 = OR"
    return `
        <section id="profileControls">
            ${getProfileDropdownHTML(await getAllProfiles(), currentProfileID)}
            ${createButtons}
        </section>
        <section id="filterRow">
            ${getNotebookDropdownHTML(notebooks)}
            ${getQuickFiltersHTML()}
            ${syncButton}
        </section>
        <section id="searchRow">
            <input id="searchFilter" type="search" placeholder="${searchPlaceholder}"
                title="Joplin search syntax, applied with Enter. AND by default; start with any:1 to match ANY term (OR). Also tag:, notebook:, title:, -tag:, plain words."
                value="${escapeHtml(searchFilter)}"
                oninput="onSearchInput(this)" onkeydown="onSearchKeyDown(event)"
                onfocus="onSearchFocus()" onblur="onSearchBlur(event)"
                onchange="onSearchFieldChanged(this.value)" onsearch="onSearchFieldChanged(this.value)">
            <script id="cockpitSearchData" type="application/json">${searchData}</script>
        </section>
    `
}

/** getProfileDropdownHTML **************************************************************************************************************************
 * The profile picker, drawn by the panel rather than as a native select so that every row can carry its own always visible edit and delete buttons  *
 * - which also work by tap on mobile, where there is no hover.                                                                                      *
 ***************************************************************************************************************************************************/
function getProfileDropdownHTML(profiles, currentProfileID){
    var currentName = "Profiles"
    var currentFound = false
    var itemsHtml = ""
    for (var profile of profiles){
        var isCurrent = currentProfileID && currentProfileID == profile.id
        if (isCurrent){ currentName = profile.name; currentFound = true }
        itemsHtml += `
            <div class="dropdown-item${isCurrent ? " -current" : ""}" onclick="onDropdownItemClicked(event, 'profilesDropdownChanged', '${profile.id}')">
                <span class="dropdown-label">${escapeHtml(profile.name)}</span>
                <button type="button" class="row-action" title="Edit profile" onclick="onDropdownActionClicked(event, 'editProfileClicked', '${profile.id}')">${icons["edit"]}</button>
                <button type="button" class="row-action" title="Delete profile" onclick="onDropdownActionClicked(event, 'deleteProfileClicked', '${profile.id}')">${icons["trash"]}</button>
            </div>
        `
    }
    // While the header has moved away from the profile's applied state (headerDiffersFromProfile), the toggle - and only the
    // toggle; the rows name stored profiles - says so with an asterisk after the name, and its tooltip says what that means.
    // The plain toggle keeps no title, as before. The menu then also offers to write the view into the profile
    // (saveViewIntoCurrentProfile), right above "+ New profile...", the other way to keep it.
    var modified = currentFound && headerDiffersFromProfile()
    itemsHtml += `
        <div class="dropdown-separator"></div>
    `
    if (modified) itemsHtml += `
        <div class="dropdown-item" data-save-view onclick="onDropdownItemClicked(event, 'saveViewIntoProfileClicked', null)">
            <span class="dropdown-label">Save view into ${escapeHtml(currentName)}</span>
        </div>
    `
    itemsHtml += `
        <div class="dropdown-item" onclick="onDropdownItemClicked(event, 'createProfileClicked', null)">
            <span class="dropdown-label">+ New profile...</span>
        </div>
    `
    if (!modified) return dropdownHTML("profileMenu", currentName, itemsHtml)
    var modifiedTitle = `${escapeHtml(currentName)}*&#10;The notebook, search or filters changed since the profile was selected&#10;Pick it again to drop the changes, or save the view into it`
    return dropdownHTML("profileMenu", currentName, itemsHtml, "*", modifiedTitle)
}

/** getNotebookDropdownHTML *************************************************************************************************************************
 * The notebook filter, with rename, move and delete buttons on every notebook row                                                                  *
 ***************************************************************************************************************************************************/
function getNotebookDropdownHTML(notebooks){
    var currentLabel = "All notebooks"
    // A filter box pinned at the top of the open menu (see panel.css .notebook-filter). Its behaviour lives
    // in panelWebview.js (onNotebookFilterInput / onNotebookFilterKeyDown, wired here as inline handlers so
    // it survives the panel's innerHTML swaps like every other control). "All notebooks" carries no
    // data-notebook-row marker, so it is never filtered out and Enter never lands on it; every real notebook
    // row does, which is what the live filter narrows and what Enter-selects-first walks.
    var itemsHtml = `
        <div class="notebook-filter">
            <input type="text" class="notebook-filter-input" placeholder="Filter notebooks..." aria-label="Filter notebooks"
                autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false"
                oninput="onNotebookFilterInput(event)" onkeydown="onNotebookFilterKeyDown(event)">
        </div>
        <div class="dropdown-item${notebookFilter ? "" : " -current"}" data-notebook-all onclick="onDropdownItemClicked(event, 'notebookFilterChanged', '')">
            <span class="dropdown-label">All notebooks</span>
        </div>
    `
    for (var notebook of notebooks){
        var isCurrent = notebook.id === notebookFilter
        if (isCurrent) currentLabel = notebook.path
        itemsHtml += `
            <div class="dropdown-item${isCurrent ? " -current" : ""}" data-notebook-row onclick="onDropdownItemClicked(event, 'notebookFilterChanged', '${escapeHtml(notebook.id)}')">
                <span class="dropdown-label">${escapeHtml(notebook.path)}</span>
                <button type="button" class="row-action" title="Rename notebook" onclick="onDropdownActionClicked(event, 'renameNotebookClicked', '${escapeHtml(notebook.id)}')">${icons["edit"]}</button>
                <button type="button" class="row-action" title="Move notebook" onclick="onDropdownActionClicked(event, 'moveNotebookClicked', '${escapeHtml(notebook.id)}')">${icons["chevronRight"]}</button>
                <button type="button" class="row-action" title="Delete notebook" onclick="onDropdownActionClicked(event, 'deleteNotebookClicked', '${escapeHtml(notebook.id)}')">${icons["trash"]}</button>
            </div>
        `
    }
    itemsHtml += `
        <div class="dropdown-separator"></div>
        <div class="dropdown-item" onclick="onDropdownItemClicked(event, 'createNotebookClicked', null)">
            <span class="dropdown-label">+ New notebook...</span>
        </div>
    `
    return dropdownHTML("notebookMenu", currentLabel, itemsHtml)
}

/** getQuickFiltersHTML (2.10) **********************************************************************************************************************
 * The quick-filter group that took the sort picker's place in the second header row: a segmented control of four square buttons (panel.css draws   *
 * the pill and the hairlines), one per QUICK_FILTERS entry. aria-pressed carries the state, and the tooltip is two lines in the rows' &#10; shape: *
 * what the button governs and whether it is shown, then what a click does. A press posts quickFilterToggled with the button's name                 *
 * (onQuickFilterClicked in panelWebview.js). Static labels only, so nothing here needs escaping.                                                   *
 ***************************************************************************************************************************************************/
function getQuickFiltersHTML(){
    var buttons = QUICK_FILTERS.map(filter => {
        var pressed = !!quickFilters[filter.name]
        var title = `${filter.label}: ${pressed ? "shown" : "hidden"}&#10;Click to ${pressed ? "hide" : "show"} them`
        return `
                <button type="button" class="quick-filter" data-filter="${filter.name}" aria-pressed="${pressed ? "true" : "false"}"
                    aria-label="${filter.label}" title="${title}"
                    onclick="onQuickFilterClicked('${filter.name}')">${icons[filter.icon]}</button>`
    }).join("") + getInlineLinesButtonHTML()
    return `
        <div id="quickFilters" class="quick-filters" role="group" aria-label="Quick filters">${buttons}
        </div>
    `
}

/** getInlineLinesButtonHTML (2.12, brief section 8) ***********************************************************************************************
 * The header button "Dated inline tag lines": the FIFTH button of the quick-filter group, after the four, in their very markup - the same class, *
 * so the same width, glyph, hairline, pressed and released look, hover and focus. The owner, on the first build that drew it in a pill of its own: *
 * "Better to combine these buttons in one row, like it done with first 4 buttons. And the same size for all 5 buttons." Its state is its own      *
 * (inlineLinesShown), not a QUICK_FILTERS entry, which the checkbox logic iterates; a press posts inlineLinesToggled (onInlineLinesToggled). Only  *
 * while the Inline tags setting is on; "" otherwise, so the group of a panel without the feature is byte for byte the four buttons it was.         *
 ***************************************************************************************************************************************************/
function getInlineLinesButtonHTML(){
    if (!isInlineTagsEnabled()) return ""
    var pressed = inlineLinesShown
    var title = `Dated inline tag lines: ${pressed ? "shown" : "hidden"}&#10;Click to ${pressed ? "hide" : "show"} them`
    return `
                <button type="button" class="quick-filter" data-filter="inlineLines" aria-pressed="${pressed ? "true" : "false"}"
                    aria-label="Dated inline tag lines" title="${title}"
                    onclick="onInlineLinesToggled()">${icons["inlineTag"]}</button>`
}

/** dropdownHTML ************************************************************************************************************************************
 * A header dropdown: the toggle (its label, then the caret) and the hidden menu. toggleMark is a short suffix drawn right after the label but as   *
 * an element of its own, so a label long enough to be cut off with an ellipsis never takes the mark with it (the profile picker's "*", 2.9);       *
 * toggleTitle is the toggle's tooltip, already escaped by the caller. Both are left out when empty, which is what every other dropdown passes.     *
 ***************************************************************************************************************************************************/
function dropdownHTML(menuID, toggleLabel, itemsHtml, toggleMark = "", toggleTitle = ""){
    var titleAttribute = toggleTitle ? ` title="${toggleTitle}"` : ""
    var markHtml = toggleMark ? `<span class="dropdown-toggle-mark">${escapeHtml(toggleMark)}</span>` : ""
    return `
        <div class="dropdown">
            <button type="button" class="dropdown-toggle"${titleAttribute} onclick="onDropdownToggle(event, '${menuID}')">
                <span class="dropdown-toggle-label">${escapeHtml(toggleLabel)}</span>${markHtml}
                <span class="dropdown-caret">&#9662;</span>
            </button>
            <div class="dropdown-menu" id="${menuID}" hidden>${itemsHtml}</div>
        </div>
    `
}

/** createButtonTooltip (2.8) ***********************************************************************************************************************
 * The desktop create button's tooltip, in the shape of the rows' own ("Left click to show / Right click to options", formats.ts): the button's   *
 * name, then one line per gesture saying what it does, in the words of the two settings' routes. The same route on both is one line ("Left or    *
 * right click to ..."), so the tooltip never repeats itself. The lines are joined with the entity the row tooltip uses, since a title attribute   *
 * breaks lines on it. Static phrases only, so nothing here is HTML-escaped.                                                                        *
 ***************************************************************************************************************************************************/
var CREATE_ROUTE_PHRASES = {
    editor: "create and open in the editor",
    newWindow: "create and open in a new window",
    jot: "open Jot's form",
}

function createButtonTooltip(name, clickRoute, rightClickRoute){
    var click = CREATE_ROUTE_PHRASES[clickRoute] || CREATE_ROUTE_PHRASES.editor
    var right = CREATE_ROUTE_PHRASES[rightClickRoute] || CREATE_ROUTE_PHRASES.jot
    if (click === right) return `${name}&#10;Left or right click to ${click}`
    return `${name}&#10;Left click to ${click}&#10;Right click to ${right}`
}

/** runCreateButton (2.8) ***************************************************************************************************************************
 * New note / New to-do, clicked or right-clicked, by the route the per-device setting gives that trigger on desktop (settings.ts): "editor" is      *
 * today's create and open, "newWindow" the same create opened in a window of its own, "jot" the Jot plugin's form (createWithJot). On mobile the    *
 * click is today's create whatever the setting holds - it is never even read - and a right-click message, which only the desktop markup can send,   *
 * does nothing.                                                                                                                                     *
 * A to-do is due on the selected day (2.11) when the "New to-do: due on the selected day" setting is on (newTodoDue), on every route: in the POST   *
 * of the create, or as Jot's `due` preset. A note never has a due, and with the setting off a to-do has none either, as before.                     *
 ***************************************************************************************************************************************************/
async function runCreateButton(isTodo, rightClick){
    var due = isTodo ? await newTodoDue() : 0
    if (await isMobile()){
        if (!rightClick) await createItem(isTodo, { due: due })
        return
    }
    var route = rightClick ? await getCreateButtonRightClickRoute() : await getCreateButtonClickRoute()
    if (route === "jot") await createWithJot(isTodo, due)
    else await createItem(isTodo, { inNewWindow: route === "newWindow", due: due })
}

/** newTodoDue / dueOnDay (2.11) ********************************************************************************************************************
 * The due a new to-do gets from the New to-do button: with the selected-day setting on, the day selected in the panel - the month's picked day, or   *
 * the heading clicked in the list and week views (calendarViewState.selectedDate) - else today, at the day start time; with it off 0, no due at all.*
 * dueOnDay is the day start of a YYYY-MM-DD day in local time, the time a to-do dropped onto a day without a time of its own gets (todosDropped).    *
 ***************************************************************************************************************************************************/
async function newTodoDue(){
    if (!(await isNewTodoDueOnSelectedDay())) return 0
    return await dueOnDay(calendarViewState.selectedDate || toISODate(new Date()))
}

async function dueOnDay(isoDate){
    var dayStart = await getDayStartTime()
    var date = fromISODate(isoDate)
    date.setHours(dayStart.hours, dayStart.minutes, 0, 0)
    return date.getTime()
}

/** runHeadingNewTodo (2.11) ************************************************************************************************************************
 * The heading menu's "New to-do due <day>…": a right-click (desktop) or long press (mobile) on a heading that names a day, a week-day heading or a    *
 * month day cell. The to-do is due on that day at the day start time, whatever the selected-day setting says - the menu named the day. On desktop it *
 * is Jot's form, as the owner asked ("create a new todo in the Jot with this date selected"), falling back to today's create and open with the due  *
 * when Jot is absent. On mobile it is the ordinary create in the filtered notebook; under All notebooks the webview asks with its notebook overlay   *
 * first and the answer comes back through applyNotebookPicked, so this is only reached with a notebook filtered there.                             *
 ***************************************************************************************************************************************************/
async function runHeadingNewTodo(isoDate){
    if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return
    var due = await dueOnDay(isoDate)
    if (await isMobile()) await createItem(true, { due: due })
    else await createWithJot(true, due)
}

/** createWithJot (2.8) *****************************************************************************************************************************
 * Opens Jot's create form with the button's type and the panel's notebook. The notebook is the filter as createItem checks it, and nothing more:    *
 * under "All notebooks" no notebookId is passed at all, so Jot's own default notebook applies - the picker is never asked, since Jot's form has a   *
 * notebook field of its own. Without Jot installed, today's create runs instead, every time (callJot tells the user once per session).             *
 * `due` (2.11, ms) presets the form's date for a to-do; a Jot older than 0.5.0 ignores it and opens without one. The fallback create carries it.   *
 ***************************************************************************************************************************************************/
async function createWithJot(isTodo, due = 0){
    var folderID = await resolveCreatableNotebookID(notebookFilter)
    var args: any = { mode: "new", type: isTodo ? "todo" : "note" }
    if (folderID) args.notebookId = folderID
    if (isTodo && due) args.due = due
    if ((await callJot(args)) === "absent") await createItem(isTodo, { due: due })
}

/** createItem **************************************************************************************************************************************
 * Creates a note or a to-do and opens it. It goes into the notebook the panel is filtered to; with "All notebooks" selected, a dialog asks where.   *
 * The options (2.11): inNewWindow (2.8) opens it in a window of its own instead of the editor, and due (ms) makes a to-do due then; see          *
 * createItemInFolder.                                                                                                                              *
 ***************************************************************************************************************************************************/
async function createItem(isTodo, options: { inNewWindow?: boolean, due?: number } = {}){
    // The filter is re-checked here rather than trusted, whatever wrote it: creating silently into a notebook the
    // panel is not showing is the worst of the three symptoms this guards against, because it puts a note
    // somewhere the user cannot see and did not choose. A filter that does not survive the check is treated as no
    // filter at all, so the user is asked - which is what "All notebooks" was telling them all along.
    var folderID = await resolveCreatableNotebookID(notebookFilter)
    if (!folderID){
        // With "All notebooks" selected the user is asked where. Desktop asks with the native notebook
        // picker dialog; mobile asks with the in-panel notebook overlay, which the webview shows itself
        // before posting notebookPicked (createNote/createTodo), so createItem is only reached with a
        // notebook already filtered - nothing to do here on mobile without one.
        if (await isMobile()) return
        folderID = await pickNotebook(isTodo ? "Create to-do in notebook" : "Create note in notebook")
    }
    if (!folderID) return
    await createItemInFolder(isTodo, folderID, options)
}

/** createItemInFolder ******************************************************************************************************************************
 * Creates a note or to-do in the given notebook and opens it. Shared by createItem (desktop picker / active filter) and the mobile notebook overlay's *
 * createNote / createTodo result. With inNewWindow (2.8, desktop) the note opens in a new window (openInNewWindowQuietly) and the editor's focus     *
 * step is skipped, since the editor did not move; an app without that command gets the editor, focus and all.                                      *
 * With options.due (2.11) a to-do is posted with that todo_due, so it is born on its day; without one the POST is exactly what it was.              *
 ***************************************************************************************************************************************************/
async function createItemInFolder(isTodo, folderID, options: { inNewWindow?: boolean, due?: number } = {}){
    if (!folderID) return
    var inNewWindow = !!options.inNewWindow
    var fields: any = { parent_id: folderID, is_todo: isTodo ? 1 : 0, title: "" }
    if (isTodo && options.due) fields.todo_due = options.due
    // Whether the create can rely on the note store (2.7 phase 5): asked before the POST, as every action asks it at its start.
    var storePath = await startOwnWrite([])
    var newItem = await joplin.data.post(['notes'], null, fields)
    // The note store (2.7) takes the saved note from the answer at once, like every write the panel makes through joplin.data (see the
    // "Cockpit's own writes" banner in joplin.ts): the feed's row lands after the save returns, and the follow-up poll this arms brings it.
    applyLocalCreate(newItem)
    if (!(inNewWindow && await openInNewWindowQuietly(newItem.id))){
        await openTodo(newItem.id)
        // Honour Joplin's own "When creating a new note/to-do" setting (title vs body). A data-API note is not
        // provisional, so the app's own auto-focus never fires for it; this applies the same choice. Desktop-only
        // in effect (the setting and the focus commands are desktop-only, guarded to a no-op on mobile), so this
        // also covers the mobile notebook-overlay create path (applyNotebookPicked -> createItemInFolder) safely.
        await focusNewItemEditor(isTodo)
    }
    // On the store path the store already holds the note (applyLocalCreate above), so the row is drawn from there, with no overlay entry
    // and no ladder behind it (showOwnWrite); a view the new note does not belong to simply does not draw it.
    if (storePath && await showOwnWrite([newItem.id])){
        scheduleOverview()
        return
    }
    // Show the new row at once from the POST response (the record is already in hand) when the active view
    // can be evaluated locally; otherwise the reconcile lane reconciles it via a search once the index has it,
    // and the overview lane rewrites the notes. The insert result tells the lane whether this arm is
    // optimistic (early-stoppable) or a blind create it must poll the search for.
    var insertedOptimistically = await insertCreatedItemOptimistically(newItem, isTodo, folderID)
    scheduleReconcile(insertedOptimistically)
    scheduleOverview()
}

/** applyNotebookPicked *****************************************************************************************************************************
 * Applies the result of the in-panel notebook overlay (mobile). The purpose says which flow opened it, and each branch runs the same data-API logic  *
 * its desktop counterpart does: move notes into a notebook, re-parent a notebook (folderId "" means top level, as the overlay's "(top level)" row     *
 * sends), or create a note/to-do in the chosen notebook.                                                                                            *
 ***************************************************************************************************************************************************/
async function applyNotebookPicked(purpose, folderId, extra){
    if (purpose === 'moveNotes'){
        var moveIDs = Array.isArray(extra) ? extra : []
        var moveStorePath = await startOwnWrite(moveIDs)
        for (var id of moveIDs){
            await joplin.data.put(['notes', id], null, { parent_id: folderId })
            applyLocalWrite(id, { parent_id: folderId })
        }
        await afterOwnWrite(moveStorePath)
    } else if (purpose === 'moveNotebookUnder'){
        var sourceID = String(extra || "")
        if (!sourceID) return
        var folderStorePath = await startOwnWrite([])
        // A cancelled/absent redraw would leave the tree stale, so force one and drop the notebook cache.
        lastRenderedHtml = null
        invalidateNotebookMap()
        try {
            await joplin.data.put(['folders', sourceID], null, { parent_id: folderId })
        } catch (error) {
            await joplin.views.dialogs.showMessageBox(`Cockpit: the notebook could not be moved (${error.message}).`)
        }
        await afterOwnWrite(folderStorePath)
    } else if (purpose === 'createNote' || purpose === 'createTodo'){
        // A to-do's due (2.11): the heading menu's day when the overlay was opened from a heading (extra.dueDay), else the button's rule - the
        // selected day or today with the setting on, none with it off. The setting is per device, so the host decides, as on desktop.
        var dueDay = extra && typeof extra.dueDay === "string" ? extra.dueDay : ""
        var due = purpose !== 'createTodo' ? 0 : (/^\d{4}-\d{2}-\d{2}$/.test(dueDay) ? await dueOnDay(dueDay) : await newTodoDue())
        await createItemInFolder(purpose === 'createTodo', folderId, { due: due })
    }
}

/** runNotebookAction *******************************************************************************************************************************
 * Applies an action from the notebook dropdown's last entries. Apart from creating a notebook, the actions work on the notebook the panel is        *
 * currently filtered to.                                                                                                                           *
 ***************************************************************************************************************************************************/
async function runNotebookAction(action, folderID){
    if (!folderID) return
    // A notebook action writes no note of its own (a trashed notebook's notes reach the store through the drain below), so the store path (2.7
    // phase 5) has nothing to settle here.
    var storePath = await startOwnWrite([])
    // A cancelled dialog leaves the markup unchanged, so force a redraw
    lastRenderedHtml = null
    invalidateNotebookMap()
    if (action == 'rename'){
        await runAppCommand('renameFolder', folderID)
    } else if (action == 'move'){
        var target = await pickNotebook("Move notebook under...", true)
        if (target !== null){
            try {
                await joplin.data.put(['folders', folderID], null, { parent_id: target })
            } catch (error) {
                await joplin.views.dialogs.showMessageBox(`Cockpit: the notebook could not be moved (${error.message}).`)
            }
        }
    } else if (action == 'delete'){
        var folder = (await getNotebookMap()).get(folderID)
        var answer = await joplin.views.dialogs.showMessageBox(`Move the notebook "${folder ? folder.path : folderID}" and its notes to the trash?`)
        if (answer === 0){
            await joplin.data.delete(['folders', folderID])
            if (notebookFilter === folderID) notebookFilter = ""
            // Joplin trashed the notebook's notes itself, so the note store (2.7) hears of them only through the feed (see pollStoreAfterAppWrite).
            await pollStoreAfterAppWrite()
        }
    }
    await afterOwnWrite(storePath)
}

/** pickNotebook ************************************************************************************************************************************
 * Asks the user to choose a notebook and returns its ID, or null when cancelled. With includeRoot, "(top level)" is offered and returned as an      *
 * empty string.                                                                                                                                    *
 *                                                                                                                                                   *
 * A LIST THIS FILE DRAWS, NOT A <select>. The dialog used to hold a native dropdown, which cost it two things on a vault with a hundred notebooks:  *
 * the open popup is a PLATFORM window, so its scrollbar stayed white over a dark theme and no stylesheet could reach it, and there was no way to     *
 * narrow the list. Ordinary divs fix both - the scrollbar is themed here like the mobile overlay's, and a filter box sits above the rows, with the   *
 * SAME behaviour the panel's notebook dropdown has (case-insensitive substring of the full path, Enter picks, Escape clears then cancels). The       *
 * keyboard and filter decisions live in the pure notebookPickerModel.js; notebookPickerWebview.js is the glue. The answer still travels back as       *
 * formData.picker.folderId - now from a hidden input the script rewrites - so every caller and the harness see the unchanged shape.                  *
 *                                                                                                                                                    *
 * EVERY ROW IS EMITTED HERE. Joplin sizes a fit-to-content dialog from the content it can see, and the FIRST measurement is taken from this markup,   *
 * before any dialog script has run - it then keeps a ResizeObserver on the content box, so a later change resizes a dialog that is already on screen.  *
 * A list built from script would therefore open at the height of an empty dialog and then jump. The absence of any @media rule follows from the same   *
 * shape: a webview sized from its own content cannot sensibly answer a viewport query.                                                                 *
 *                                                                                                                                                      *
 * THE HEIGHT IS FIXED, AND THAT IS THE POINT. The frame is centred by the app's own stylesheet and a plugin cannot move it; what a plugin CAN set is    *
 * the content's size, and the frame follows. So the dialog is given one height in pixels, derived from the panel's reported viewport                    *
 * (pickerDialogHeight above), and it keeps it for its whole life. That answers both halves of the owner's report: the list no longer shrinks as rows    *
 * are filtered, so the re-centring that made the dialog jump has nothing to react to, and a tall dialog's top edge sits near the top of the window.     *
 ***************************************************************************************************************************************************/
async function pickNotebook(promptTitle, includeRoot = false){
    var excludedSet = await getExcludedNotebookIdSet()
    var notebooks = [...(await getNotebookMap()).values()]
        .filter(notebook => !excludedSet.has(notebook.id))
        .sort((first, second) => String(first.path).localeCompare(String(second.path)))
    var choices = notebooks.map(notebook => ({ id: String(notebook.id), path: String(notebook.path) }))
    if (includeRoot) choices.unshift({ id: "__root", path: "(top level)" })
    // The notebook the app is currently showing is by far the likeliest target, so its row starts selected (and
    // is what OK commits without any further input). Wrapped because selectedFolder() rejects when nothing is
    // selected, and absent from older hosts; either way the first row takes over below.
    //
    // NOT for "Move notebook under...", the one flow with includeRoot: there the notebook the app is showing is
    // very often the very notebook being moved, so pre-selecting it would offer to make it its own parent. That
    // flow starts on "(top level)" - its first row, and what the old dropdown defaulted to. The host is not even
    // asked which notebook is open.
    var currentFolderID = ""
    if (!includeRoot){
        try {
            currentFolderID = String(((await joplin.workspace.selectedFolder()) || {}).id || "")
        } catch (error) {
            currentFolderID = ""
        }
    }
    var selectedIndex = includeRoot ? 0 : choices.findIndex(choice => choice.id === currentFolderID)
    if (selectedIndex < 0 && choices.length) selectedIndex = 0
    var rows = choices.map((choice, index) =>
        `<div class="picker-row${index === selectedIndex ? " -selected" : ""}" data-id="${escapeHtml(choice.id)}">${escapeHtml(choice.path)}</div>`).join("")
    var selectedValue = selectedIndex >= 0 ? choices[selectedIndex].id : ""
    await joplin.views.dialogs.setHtml(notebookPickerDialog, `
        <style>
            /* The paths are long ("Parent / Child / Grandchild"), so the dialog is wider than the old two-line one -
             * and its height is FIXED for the life of the dialog, in pixels, at a fraction of the panel's own
             * viewport. Both halves of the owner's complaint come from the same place: Joplin watches this element
             * with a ResizeObserver and re-centres the frame on every change, so a list that shrank as rows were
             * filtered made the whole dialog jump, and a short dialog centred vertically sits too low. A height that
             * never changes cannot jump, and a tall one puts the top edge near the top of the window - which is the
             * only lever a plugin has, the frame's own position being set by the app's stylesheet.
             *
             * display:flex is Joplin's own rule on this element, restated here so the form below can be told to fill
             * the fixed height rather than depending on a default we do not own. */
            #joplin-plugin-content {
                width: 380px; height: ${pickerDialogHeight()}px;
                display: flex; flex-direction: column;
                box-sizing: border-box;
            }
            .picker-form {
                flex: 1 1 auto; min-height: 0;
                display: flex; flex-direction: column; gap: 10px; padding: 14px;
                box-sizing: border-box;
            }
            .picker-filter {
                flex: 0 0 auto;
                padding: 4px 6px;
                font-family: inherit; font-size: inherit; color: inherit; background: inherit;
                border: 1px solid var(--joplin-divider-color, #888); border-radius: 3px;
            }
            .picker-filter:focus { outline: none; border-color: var(--joplin-url-color, #2D6BDC); }
            /* The list takes whatever the fixed height leaves and scrolls inside it. min-height:0 because a flex
             * item's default min-height:auto refuses to shrink below its content, which would push the list past
             * the dialog and give the rows their own height back - the very shrinking this is here to stop. */
            .picker-list {
                flex: 1 1 auto; min-height: 0; overflow-y: auto;
                border: 1px solid var(--joplin-divider-color, #888); border-radius: 3px;
                background-color: var(--joplin-background-color, #ffffff);
            }
            /* The whole point of dropping the native dropdown: its open popup was a platform window whose
             * scrollbar stayed white on a dark theme and could not be styled. An ordinary element can be, so
             * the thumb follows the theme here exactly as .cockpit-overlay-body's does in the panel. */
            .picker-list::-webkit-scrollbar { width: 6px; }
            .picker-list::-webkit-scrollbar-track { background: transparent; }
            .picker-list::-webkit-scrollbar-thumb {
                border-radius: 3px;
                background: var(--joplin-color-faded, rgba(127, 127, 127, 0.5));
            }
            .picker-row {
                display: block; box-sizing: border-box;
                height: 28px; line-height: 20px; padding: 4px 8px;
                white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
                color: var(--joplin-color, #000000);
                cursor: pointer;
            }
            .picker-row:hover { background-color: rgba(127, 127, 127, 0.2); }
            .picker-row.-selected { background-color: var(--joplin-selected-color, rgba(127, 127, 127, 0.35)); }
            /* A filtered-out row must actually vanish: the rule above sets display, which would otherwise beat
             * the user agent's [hidden] rule. */
            .picker-row[hidden] { display: none; }
        </style>
        <form name="picker" class="picker-form">
            <strong>${escapeHtml(promptTitle)}</strong>
            <input type="text" class="picker-filter" placeholder="Filter notebooks..." autofocus
                inputmode="text" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false">
            <div class="picker-list">${rows}</div>
            <input type="hidden" name="folderId" value="${escapeHtml(selectedValue)}">
        </form>
    `)
    var result = await openPluginDialog(notebookPickerDialog)
    if (!result || result.id !== 'ok' || !result.formData || !result.formData.picker) return null
    var picked = result.formData.picker.folderId
    if (picked === "__root") return ""
    return picked || null
}

/** runAppCommand ***********************************************************************************************************************************
 * Runs one of Joplin's own commands, telling the user when the current platform does not have it (several desktop commands do not exist on mobile)  *
 ***************************************************************************************************************************************************/
async function runAppCommand(commandName, args?){
    try {
        await (args === undefined ? joplin.commands.execute(commandName) : joplin.commands.execute(commandName, args))
    } catch (error) {
        console.warn(`Cockpit: the command ${commandName} could not be run`, error)
        await joplin.views.dialogs.showMessageBox(`Cockpit: "${commandName}" is not available here.`)
    }
}

/** openInNewWindowQuietly (2.8) ********************************************************************************************************************
 * The new-window create's open: Joplin's openNoteInNewWindow, called directly rather than through runAppCommand, whose "is not available here" box  *
 * is the wrong answer to a button press that has already created the note. An app without the command (an older desktop) gets the editor instead,  *
 * in silence. Answers whether the window opened.                                                                                                    *
 ***************************************************************************************************************************************************/
async function openInNewWindowQuietly(noteID){
    try {
        await joplin.commands.execute('openNoteInNewWindow', noteID)
        return true
    } catch (error) {
        console.warn("Cockpit: openNoteInNewWindow could not be run, so the new note opens in the editor", error)
        return false
    }
}

/** callJot (2.8) ***********************************************************************************************************************************
 * One call of the Jot plugin's jot.open (docs/BRIEF-2.8-jot-integration.md section 2): { mode: "new", type, notebookId? } or { mode: "edit",       *
 * noteId }, answering { id, ... } when the form saved and null on Cancel. Jot writes the note itself, so none of this is an own write: no           *
 * startOwnWrite bracket, no applyLocalCreate. Jot's save reaches the note store through the change feed like any outside edit, so an answer drains  *
 * the feed at once (pollStoreAfterAppWrite: the drain now, and the follow-up half a second on for a row written after the save returned), and the   *
 * row appears or changes without waiting for the idle poll. Cancel does nothing at all.                                                            *
 *                                                                                                                                                  *
 * On an app without Jot, Joplin's CommandService throws "Command not found: jot.open ..." ("No such command" is the other wording Joplin uses).  *
 * Only THOSE wordings mean absence: a data-API "Not Found" thrown out of Jot's own save (a note deleted while its form was open) is Jot's failure,  *
 * not Jot's absence. The user is told ONCE per session - the box is a native modal on desktop, too heavy to repeat on every press - and the caller  *
 * falls back ("absent"). Any other failure is Jot's own: logged, nothing else.                                                                     *
 ***************************************************************************************************************************************************/
var jotMissingTold = false

async function callJot(args){
    var answer
    try {
        answer = await joplin.commands.execute('jot.open', args)
    } catch (error) {
        if (/command not found|no such command/i.test(String((error && error.message) || error))){
            if (!jotMissingTold){
                jotMissingTold = true
                await joplin.views.dialogs.showMessageBox(`Cockpit: this needs the Jot plugin, which is not installed. Install "Jot" from Settings › Plugins, or change the "New note and New to-do" settings.`)
            }
            return "absent"
        }
        console.warn("Cockpit: the Jot plugin's jot.open failed", error)
        return "failed"
    }
    if (answer) await pollStoreAfterAppWrite()
    return answer ? "saved" : "cancelled"
}

/** tryAppCommandWithFallback ***********************************************************************************************************************
 * Like runAppCommand, but with a mobile-only data-API fallback. moveToFolder / setTags / duplicateNote are registered only on desktop, so on mobile *
 * they throw and hit the "not available here" message box. This runs the native command first: on desktop it exists and succeeds, so the native      *
 * dialog (tag autocomplete, move, duplicate) is preserved exactly. On mobile it throws, and the fallback runs the equivalent through joplin.data.     *
 * If a command is ever added to mobile, the try simply succeeds and the native one is used automatically. Without a fallback (or on desktop) the      *
 * behaviour is identical to runAppCommand. Answers whether Joplin's own command ran, which runMoveCommand needs (2.7 phase 5): a write Joplin made  *
 * is one the note store has not been told about.                                                                                                    *
 ***************************************************************************************************************************************************/
async function tryAppCommandWithFallback(commandName, args, fallback){
    try {
        await (args === undefined ? joplin.commands.execute(commandName) : joplin.commands.execute(commandName, args))
        return true
    } catch (error) {
        if ((await isMobile()) && fallback){
            await fallback()
        } else {
            console.warn(`Cockpit: the command ${commandName} could not be run`, error)
            await joplin.views.dialogs.showMessageBox(`Cockpit: "${commandName}" is not available here.`)
        }
        return false
    }
}

/** runMoveCommand (2.7 phase 5) ********************************************************************************************************************
 * "Move to notebook" for the given notes through Joplin's own moveToFolder command - desktop only; mobile has none and falls back to the notebook  *
 * picker and a parent_id PUT per note, which tells the note store itself (moveNotesFallback) - followed by the refresh every action ends with      *
 * (afterOwnWrite in timer.ts). Before Joplin 3.5.9, the one panel action that keeps the reconcile ladder on the store path, because the write is   *
 * Joplin's, not Cockpit's:                                                                                                                         *
 *  - Cockpit never learns the target notebook - the command asks for it and makes the move - so there is nothing it could write into the store     *
 *    itself, and a read-back cannot tell a moved note from one whose dialog is still open.                                                         *
 *  - In 3.6.14 the command awaits its folder prompt and every Note.moveToFolder before it answers (read in the bundle: showFolderPicker awaits the *
 *    window's showPrompt, which resolves when the prompt closes), so the notes have moved by the time execute returns. A drain of the store then   *
 *    (pollStoreAfterAppWrite, as for duplicateNote) shows the move in the action's own render, and the follow-up it arms repaints half a second on *
 *    when the feed's row lands a beat after the save.                                                                                              *
 *  - Older desktop apps - 2.9.17 and 3.0.15 were read - ran the moves from the prompt's onClose, after execute had returned, and Cockpit supports  *
 *    2.9 and later. Nothing announces that write (onNoteChange fires for the selected note only), so for them the ladder stays armed, blind, as    *
 *    before phase 5: each rung drains the store and renders from it, with no search, and the move shows at the first rung after the dialog closes. *
 *  - The release that changed it is 3.5.9 (2.7.1, read on GitHub): Joplin's commit d94d057f1d of 2025-11-29 moved the prompt into                  *
 *    showFolderPicker, which awaits the window's showPrompt, and the command awaits it and then each Note.moveToFolder. 3.5.7 is the last release  *
 *    without it (there is no 3.5.8 tag). So on 3.5.9 and later the drain after the command already holds the move, and the ladder is not armed.    *
 ***************************************************************************************************************************************************/
const MOVE_COMMAND_AWAITS_FROM = [3, 5, 9]

async function runMoveCommand(noteIDs){
    var storePath = await startOwnWrite(noteIDs)
    var ranCommand = await tryAppCommandWithFallback('moveToFolder', noteIDs, () => moveNotesFallback(noteIDs))
    if (storePath && ranCommand) await pollStoreAfterAppWrite()
    await afterOwnWrite(storePath && (!ranCommand || await appVersionAtLeast(MOVE_COMMAND_AWAITS_FROM)))
}

/** moveNotesFallback *******************************************************************************************************************************
 * The mobile fallback for moveToFolder: pick a target notebook and PUT parent_id on each note. No includeRoot - a note must live in a notebook, so   *
 * only notebooks are offered. Uses the same pickNotebook dialog and the same parent_id PUT shape as setTodoDueDates.                                 *
 ***************************************************************************************************************************************************/
async function moveNotesFallback(noteIDs){
    var target = await pickNotebook("Move to notebook")
    if (target === null) return                              // cancelled
    for (var id of noteIDs){
        await joplin.data.put(['notes', id], null, { parent_id: target })
        applyLocalWrite(id, { parent_id: target })               // the note store (2.7), as createItemInFolder explains
    }
}

/** duplicateNoteFallback ***************************************************************************************************************************
 * The mobile fallback for duplicateNote: GET the note's copyable fields and POST a fresh copy in the same notebook. Matches desktop's behaviour -    *
 * the title is not renamed, a duplicated task is left open (todo_completed 0), and id / timestamps / order are left for Joplin to assign. The body's  *
 * :/resourceId links resolve to the same shared resources, so no resource duplication is needed (desktop behaves identically).                       *
 ***************************************************************************************************************************************************/
async function duplicateNoteFallback(noteID){
    var note = await joplin.data.get(['notes', noteID], { fields:
        ['title', 'body', 'parent_id', 'is_todo', 'todo_due', 'markup_language', 'source_url', 'author', 'latitude', 'longitude', 'altitude'] })
    var duplicate = await joplin.data.post(['notes'], null, {
        title: note.title, body: note.body, parent_id: note.parent_id,
        is_todo: note.is_todo, todo_due: note.todo_due, todo_completed: 0,
        markup_language: note.markup_language, source_url: note.source_url, author: note.author,
        latitude: note.latitude, longitude: note.longitude, altitude: note.altitude,
    })
    applyLocalCreate(duplicate)                                  // the note store (2.7), as createItemInFolder explains
}

/** setTagsFallback *********************************************************************************************************************************
 * The mobile fallback for setTags: a single comma-separated tag input prefilled with the note's current tags. On OK the desired titles are diffed    *
 * against the current ones - missing tags are attached (reusing an existing tag id, or creating one), and removed tags are detached. Joplin stores    *
 * tag titles lowercased, so titles are compared case-insensitively.                                                                                  *
 ***************************************************************************************************************************************************/
async function setTagsFallback(noteID){
    var currentTitles = String(await currentTagsCsv(noteID)).split(",").map(part => part.trim()).filter(Boolean)

    await joplin.views.dialogs.setHtml(tagPickerDialog, `
        <style>
            #joplin-plugin-content { width: 300px; }
        </style>
        <form name="tagpicker" style="display: flex; flex-direction: column; gap: 10px; padding: 14px;">
            <strong>Tags (comma separated)</strong>
            <input name="tags" value="${escapeHtml(currentTitles.join(", "))}"
                inputmode="text" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false"
                style="padding: 4px 6px; font-family: inherit; font-size: inherit; color: inherit; background: inherit; border: 1px solid var(--joplin-divider-color, #888); border-radius: 3px;">
        </form>
    `)
    var result = await openPluginDialog(tagPickerDialog)
    if (!result || result.id !== 'ok' || !result.formData || !result.formData.tagpicker) return
    await setNoteTagsFromCsv(noteID, result.formData.tagpicker.tags)
}

/** currentTagsCsv **********************************************************************************************************************************
 * The note's current tag titles as a comma-separated string, in the order Joplin returns them. Used to prefill both the desktop tag dialog and the    *
 * mobile tag overlay (via the getNoteTags round-trip).                                                                                              *
 ***************************************************************************************************************************************************/
async function currentTagsCsv(noteID){
    if (!noteID) return ""
    var currentTags = await joplin.data.get(['notes', noteID, 'tags'], { fields: ['id', 'title'] })
    return (currentTags.items || []).map(tag => String(tag.title || "")).filter(Boolean).join(", ")
}

/** setNoteTagsFromCsv ******************************************************************************************************************************
 * Applies a comma-separated list of desired tag titles to a note: the desired titles are diffed against the current ones - missing tags are attached  *
 * (reusing an existing tag id, or creating one), removed tags are detached. Joplin stores tag titles lowercased, so titles are compared case-         *
 * insensitively. Shared by the desktop tag dialog (setTagsFallback) and the mobile tag overlay (the tagsPicked message).                             *
 ***************************************************************************************************************************************************/
async function setNoteTagsFromCsv(noteID, csv){
    if (!noteID) return
    var currentTags = await joplin.data.get(['notes', noteID, 'tags'], { fields: ['id', 'title'] })
    var currentByTitle = new Map()
    for (var tag of (currentTags.items || [])) currentByTitle.set(String(tag.title || "").toLowerCase(), tag.id)

    // Parse desired titles: trim, lowercase (Joplin stores lowercase), drop blanks and duplicates.
    var desired = new Set()
    for (var raw of String(csv || "").split(",")){
        var title = raw.trim().toLowerCase()
        if (title) desired.add(title)
    }

    // Title -> id over every existing tag, so a desired-but-absent tag reuses its id rather than creating a duplicate.
    var allByTitle = new Map()
    for (var existing of await getAllTags()) allByTitle.set(String(existing.title || "").toLowerCase(), existing.id)

    var createdAny = false
    // Attach every desired tag the note does not already carry.
    for (var wantTitle of desired){
        if (currentByTitle.has(wantTitle)) continue
        var tagID = allByTitle.get(wantTitle)
        if (!tagID){
            var created = await joplin.data.post(['tags'], null, { title: wantTitle })
            tagID = created.id
            createdAny = true
        }
        await joplin.data.post(['tags', tagID, 'notes'], null, { id: noteID })
    }
    // Detach every current tag the user removed.
    for (var [haveTitle, haveID] of currentByTitle){
        if (!desired.has(haveTitle)) await joplin.data.delete(['tags', haveID, 'notes', noteID])
    }
    // A freshly created tag should show up in the search field's tag: autocomplete without waiting for the TTL.
    if (createdAny) invalidateTagsCache()
}

/** notifyPanel *************************************************************************************************************************************
 * Surfaces a short message in the panel's own toast rather than a plugin dialog, for the reasons given in copyToClipboard. Fire and forget: the      *
 * webview cannot answer, and nothing here depends on the notice being seen. Safe before the panel exists.                                            *
 *                                                                                                                                                   *
 * postMessage is asynchronous, so the try/catch below can only ever see a synchronous throw: a REJECTED push would escape it and surface as an       *
 * unhandled rejection. Hence the .catch on what the call RETURNS - an ordinary promise, not the sandbox proxy, so reading .catch off it is safe;     *
 * the proxy rule binds the joplin.* chain, and that stays one uninterrupted read-and-call. The API types the call as void even though the proxy      *
 * always answers with a promise, so the result is taken as any and guarded rather than trusted.                                                      *
 ***************************************************************************************************************************************************/
function notifyPanel(text){
    if (!panel) return
    try {
        var posted: any = joplin.views.panels.postMessage(panel, ['panelToast', String(text)])
        if (posted && posted.catch) posted.catch(function(){})
    } catch (error){}
}

/** markdownNoteLink ********************************************************************************************************************************
 * Builds the Markdown link for a note, byte-identical to Joplin's own Note.markdownTag: the title's square brackets are backslash-escaped, or a      *
 * title containing ] closes the label early and the link stops parsing. Parentheses need no escaping - they sit inside the label, and the URL is     *
 * ":/" plus a 32-character hex id, so the app's escapeLinkUrl (which %-encodes parens and spaces) would be a no-op here.                             *
 ***************************************************************************************************************************************************/
function markdownNoteLink(title, noteID){
    return `[${String(title || "").replace(/(\[|\])/g, '\\$1')}](:/${noteID})`
}

/** copyToClipboard *********************************************************************************************************************************
 * Writes text to the clipboard. `joplin` is a sandbox PROXY, not an object: every member read is recorded on the pending call path and only the      *
 * call itself unwinds one segment, so probing `typeof joplin.clipboard.writeText` leaves the path at clipboard.writeText and the real call then      *
 * arrives at the host as clipboard.writeText.writeText, which it rejects. The API can never be inspected, only called and caught - which is also     *
 * the only way to learn that a runtime has no clipboard at all (iOS refuses one by App Store rule). Hence one uninterrupted expression, no guard.    *
 *                                                                                                                                                    *
 * The failure notice is the panel's own toast on BOTH platforms, never a plugin dialog: on mobile a dialog renders BEHIND the panel overlay, and on   *
 * desktop showMessageBox is showMessageBoxSync, a native modal that blocks the whole app until dismissed - a hostile price for a failed copy.        *
 ***************************************************************************************************************************************************/
async function copyToClipboard(text){
    try {
        await (joplin as any).clipboard.writeText(text)
    } catch (error) {
        console.warn("Cockpit: could not write to the clipboard", error)
        notifyPanel("Cockpit: could not copy to the clipboard.")
    }
}

/** pollStoreAfterAppWrite **************************************************************************************************************************
 * After a write Joplin itself made for the panel - a command (duplicateNote) or a notebook moved to the trash with its notes - the note store      *
 * (2.7) hears of it only through the feed, and the repaint that follows would still draw the old rows. So the store is polled first, as a trigger: *
 * the drain now, and the follow-up half a second later, whose notification repaints if the feed's row (written after the save returns) was not     *
 * there yet. Only a ready store is polled: otherwise the views read live anyway, and the poll would be a whole build the repaint would wait for.   *
 ***************************************************************************************************************************************************/
async function pollStoreAfterAppWrite(){
    if (isStoreReady()) await pollNow()
}

/** removeFromStoreIfTrashed ************************************************************************************************************************
 * The same for the desktop's own Delete, the deleteNote command: the note is read back and taken out of the note store (2.7) at once, but only     *
 * when the read says it IS gone - trashed (deleted_time set), or Not Found after a permanent delete. A command can also end without deleting (a    *
 * dialog the user cancelled), and an unverified removal would hide a live note until the next rebuild. Only while the store is ready, for the      *
 * reason given above; while it is building, the replay sees the trash itself. Never throws, so the caller's fallback cannot mistake a failed read  *
 * for a failed delete.                                                                                                                             *
 ***************************************************************************************************************************************************/
async function removeFromStoreIfTrashed(noteID){
    if (!isStoreReady()) return
    try {
        var note = await joplin.data.get(['notes', noteID], { fields: ['id', 'deleted_time'] })
        if (note && Number(note.deleted_time) > 0) applyLocalRemoval(noteID)
    } catch (error) {
        if (String((error && error.message) || error).indexOf("Not Found") >= 0) applyLocalRemoval(noteID)
    }
}

/** runNoteMenuAction *******************************************************************************************************************************
 * Applies an action from the panel's context menu to the given note. Actions with no matching command on all platforms are done through the data    *
 * API instead.                                                                                                                                     *
 *                                                                                                                                                   *
 * Each action that writes asks at its start whether it can rely on the note store (startOwnWrite in timer.ts, 2.7 phase 5). On the store path the   *
 * type flip writes no overlay entry and renders through showOwnWrite, and every other action keeps its full repaint without the reconcile ladder    *
 * (afterOwnWrite); the move is runMoveCommand's, the one that keeps the ladder. Off it, everything is as it always was.                             *
 ***************************************************************************************************************************************************/
async function runNoteMenuAction(action, noteID){
    if (!action || !noteID) return
    // Whether the type flip below was captured optimistically, which decides the post-mutation refresh: see the trio.
    var flipCaptured = false
    // Whether the action started on the store path, and the flip's post-flip record, kept for the fallback (see showOwnWrite).
    var storePath = false
    var flipRecord = null
    if (action == 'open'){
        await openTodo(noteID)
        return
    } else if (action == 'quickEdit'){
        // Jot's edit form (2.8, callJot): Jot writes, so there is no own-write bracket. Desktop only - the mobile menu does not draw the item.
        if (await isMobile()) return
        await callJot({ mode: "edit", noteId: noteID })
        return
    } else if (action == 'toggleType'){
        storePath = await startOwnWrite([noteID])
        // The same fields the external reconcile reads - deleted_time included, since the row may be the stale
        // row of a note trashed elsewhere - so the post-flip record can be judged against the view without a
        // second GET; this is the one round-trip the action always made, only wider.
        var note = await joplin.data.get(['notes', noteID], { fields: ['id', 'title', 'parent_id', 'is_todo', 'todo_completed', 'todo_due', 'deleted_time', 'user_updated_time', 'user_created_time'] })
        var flipped = note.is_todo ? 0 : 1
        await joplin.data.put(['notes', noteID], null, { is_todo: flipped })
        // The note store (2.7) moves the item to its new section at once, as createItemInFolder explains: a store-served view shows the flip
        // on the very next render, with no index to wait for.
        applyLocalWrite(noteID, { is_todo: flipped })
        flipRecord = { ...note, id: noteID, is_todo: flipped }
        if (storePath) forgetTrashedRow(flipRecord)
        else flipCaptured = await applyTypeFlipOptimistically(flipRecord)
    } else if (action == 'tags'){
        storePath = await startOwnWrite([])
        // Desktop opens its native tag-autocomplete dialog; mobile (no such command) falls back to a
        // comma-separated tag input applied through the data API.
        await tryAppCommandWithFallback('setTags', [noteID], () => setTagsFallback(noteID))
    } else if (action == 'moveToFolder'){
        await runMoveCommand([noteID])
        return
    } else if (action == 'duplicate'){
        storePath = await startOwnWrite([])
        await tryAppCommandWithFallback('duplicateNote', [noteID], () => duplicateNoteFallback(noteID))
        await pollStoreAfterAppWrite()
    } else if (action == 'copyMarkdownLink'){
        var linkNote = await joplin.data.get(['notes', noteID], { fields: ['title'] })
        await copyToClipboard(markdownNoteLink(linkNote.title, noteID))
        return
    } else if (action == 'copyNoteID'){
        await copyToClipboard(noteID)
        return
    } else if (action == 'delete'){
        storePath = await startOwnWrite([noteID])
        try {
            await joplin.commands.execute('deleteNote', [noteID])
            await removeFromStoreIfTrashed(noteID)
        } catch (error) {
            // The command is desktop only; the data API delete moves the note to the trash
            await joplin.data.delete(['notes', noteID])
            applyLocalRemoval(noteID)                            // the note store (2.7), as createItemInFolder explains
        }
    } else {
        return
    }
    if (!flipRecord){
        await afterOwnWrite(storePath)
        return
    }
    if (storePath){
        if (await showOwnWrite([noteID])){
            scheduleOverview()
            return
        }
        // The gate went while the action ran: the flip is captured now, and today's repaint and arm follow.
        flipCaptured = await applyTypeFlipOptimistically(flipRecord)
    }
    // A captured type flip repaints from the overlay at once (the index still has the item in its old section,
    // so the full refresh would only repaint that stale placement) and arms the lane as optimistic, so the burst
    // stops the moment the index agrees. Everything else - and a flip on a view only a search can decide - keeps
    // the full refresh and a blind arm.
    if (flipCaptured){
        await refreshPanelData({ optimistic: true })
        scheduleReconcile(true)
    } else {
        await refreshInterfaces()
        scheduleReconcile()
    }
    scheduleOverview()
}

/** forgetTrashedRow ********************************************************************************************************************************
 * The store path's answer to the flip of a stale row (2.7 phase 5). The row on screen may belong to a note trashed where no trigger has drained yet  *
 * - over REST, or by another device while a sync ran - and the flip's own read then says deleted_time. Today's path suppresses such a row in the   *
 * overlay (applyTypeFlipOptimistically); here the store itself lets the note go, as the desktop Delete does after its read-back                  *
 * (removeFromStoreIfTrashed), so the flip cannot put a trashed note back on screen under its new type.                                             *
 ***************************************************************************************************************************************************/
function forgetTrashedRow(record){
    if (Number(record.deleted_time) > 0) applyLocalRemoval(record.id)
}

/** runNoteMenuActionMulti **************************************************************************************************************************
 * The batch version of runNoteMenuAction: applies a context-menu action to EVERY selected note in one go, with a SINGLE post-mutation refresh for   *
 * the whole batch (the trio below runs once, after the loop, NOT once per note). Desktop only - the webview only posts this when several rows are    *
 * Ctrl/Shift-selected, which cannot happen on mobile - and the single-only 'open' and 'quickEdit' never reach here (they render greyed in the menu; *
 * a stray one falls through to the final else and does nothing).                                                                                   *
 *                                                                                                                                                    *
 * The destructive per-id writes go through the data API so the batch is atomic per note, goes to the trash reversibly (delete), and is observable:   *
 *   - toggleType: each note flips its OWN type (a mixed note+to-do selection toggles each individually), one is_todo PUT per id.                      *
 *   - moveToFolder: one notebook picker, then a parent_id PUT per note (the existing move fallback, which already loops over an id array).            *
 *   - delete: one DELETE per note to the trash - parity with the single-note delete's data-API path, no extra confirmation dialog.                    *
 * setTags and duplicateNote natively accept an id array and carry the desktop's own multi-note behaviour (setTags seeds the picker with the tags     *
 * COMMON to the selection and applies the add/remove delta to every note; duplicateNote appends " - Copy" to each), so those run as one command with  *
 * the whole set. The copy actions build one newline-joined list.                                                                                     *
 *                                                                                                                                                     *
 * The store path (2.7 phase 5) is runNoteMenuAction's: asked at the start, one showOwnWrite for a whole batch of flips, afterOwnWrite for the rest.   *
 ***************************************************************************************************************************************************/
async function runNoteMenuActionMulti(action, ids){
    if (!action || !Array.isArray(ids) || !ids.length) return
    // Whether EVERY flipped id was captured optimistically; only then can the batch repaint from the overlay alone.
    var flipCaptured = false
    // Whether the batch started on the store path, and the post-flip records, kept for the fallback (see showOwnWrite).
    var storePath = false
    var flipRecords = null
    if (action == 'toggleType'){
        storePath = await startOwnWrite(ids)
        flipRecords = []
        var flipsCaptured = 0
        for (var toggleID of ids){
            var toggleNote = await joplin.data.get(['notes', toggleID], { fields: ['id', 'title', 'parent_id', 'is_todo', 'todo_completed', 'todo_due', 'deleted_time', 'user_updated_time', 'user_created_time'] })
            var toggleFlipped = toggleNote.is_todo ? 0 : 1
            await joplin.data.put(['notes', toggleID], null, { is_todo: toggleFlipped })
            applyLocalWrite(toggleID, { is_todo: toggleFlipped })   // the note store (2.7), as createItemInFolder explains
            var toggleRecord = { ...toggleNote, id: toggleID, is_todo: toggleFlipped }
            flipRecords.push(toggleRecord)
            // Overlay only - the single paint happens after the loop, so a batch still repaints once, not N times.
            if (storePath) forgetTrashedRow(toggleRecord)
            else if (await applyTypeFlipOptimistically(toggleRecord)) flipsCaptured++
        }
        if (!storePath) flipCaptured = flipsCaptured === ids.length
    } else if (action == 'tags'){
        storePath = await startOwnWrite([])
        // Desktop's setTags natively takes an id array (common-tags picker + per-note add/remove delta).
        await runAppCommand('setTags', ids)
    } else if (action == 'moveToFolder'){
        storePath = await startOwnWrite(ids)
        // One notebook picker, then a parent_id PUT per note (moveNotesFallback loops over the array).
        await moveNotesFallback(ids)
    } else if (action == 'duplicate'){
        storePath = await startOwnWrite([])
        // duplicateNote natively takes an id array and appends " - Copy" to each title.
        await runAppCommand('duplicateNote', ids)
        await pollStoreAfterAppWrite()
    } else if (action == 'copyMarkdownLink'){
        var links = []
        for (var linkID of ids){
            var linkNote = await joplin.data.get(['notes', linkID], { fields: ['title'] })
            links.push(markdownNoteLink(linkNote.title, linkID))
        }
        await copyToClipboard(links.join("\n"))
        return
    } else if (action == 'copyNoteID'){
        await copyToClipboard(ids.join("\n"))
        return
    } else if (action == 'delete'){
        storePath = await startOwnWrite(ids)
        // Batch delete to the trash (reversible), a DELETE per note, each one taken out of the note store (2.7) at once.
        for (var deleteID of ids){
            await joplin.data.delete(['notes', deleteID])
            applyLocalRemoval(deleteID)
        }
    } else {
        return
    }
    if (!flipRecords){
        await afterOwnWrite(storePath)
        return
    }
    if (storePath){
        if (await showOwnWrite(ids)){
            scheduleOverview()
            return
        }
        // The gate went while the batch ran: every flip is captured now, and today's repaint and arm follow.
        for (var flipRecord of flipRecords) if (await applyTypeFlipOptimistically(flipRecord)) flipsCaptured++
        flipCaptured = flipsCaptured === ids.length
    }
    // One paint for the whole batch either way; a fully captured type flip takes the overlay repaint and the
    // optimistic arm, for the reasons given in runNoteMenuAction.
    if (flipCaptured){
        await refreshPanelData({ optimistic: true })
        scheduleReconcile(true)
    } else {
        await refreshInterfaces()
        scheduleReconcile()
    }
    scheduleOverview()
}

/** sanitizeCss *************************************************************************************************************************************
 * Prevents the user's custom CSS from closing the style element it is placed in                                                                    *
 ***************************************************************************************************************************************************/
function sanitizeCss(customCss){
    return String(customCss || "").replace(/<\/(style)/gi, "<\\/$1")
}
