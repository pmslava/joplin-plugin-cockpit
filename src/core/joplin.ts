/** README *****************************************************************************************************************************************
 * This file handles misc calls to the joplin plugin api                                                                                           *
 **************************************************************************************************************************************************/

/* Imports *****************************************************************************************************************************************/
import joplin from 'api';
import { applyTodoCompletionOverrides, mergeOptimisticNotes, mergeOptimisticTodos } from './optimistic';
import { EXCLUDED_NOTEBOOK_IDS_KEY, buildExclusionClauses, excludedDescendantIdSet, parseExcludedIds } from './exclusion';
import { countData } from './instrument';
import { applyLocalWrite, ensureBuilt as ensureStoreBuilt, getModel as getStoreModel, isAvailable as isStoreAvailable, isReady as isStoreReady } from './noteStore';
import { isInlineTagsEnabled, offerBody } from './inlineTagIndex';

/** Excluded notebooks *****************************************************************************************************************************
 * The "Excluded notebooks" feature evaluates exclusion by notebook ID (the hidden excludedNotebookIds setting is the single source of truth). Two      *
 * things are derived from it at query time, both from the CURRENT notebook map so a later rename/move or a newly created sub-notebook is honoured:      *
 *  - a set of every excluded id AND its descendants, used to filter results client-side (the authority);                                               *
 *  - "-notebook:\"Title\"" clauses appended to the search query as a server-side optimisation, omitting any title shared with a kept notebook.          *
 * When nothing is excluded the whole thing short-circuits to a no-op with no extra work (empty = feature off).                                          *
 ***************************************************************************************************************************************************/
async function excludedContext(){
    var ids = parseExcludedIds(await joplin.settings.value(EXCLUDED_NOTEBOOK_IDS_KEY))
    if (!ids.length) return { set: null, clauses: "" }
    var map = await getNotebookMap()
    return { set: excludedDescendantIdSet(map, ids), clauses: buildExclusionClauses(map, ids) }
}

/** getExcludedNotebookIdSet ************************************************************************************************************************
 * The set of every excluded notebook id and its descendants, from the current map, for callers outside the search paths - the notebook picker/filter   *
 * (which must not offer an excluded notebook) and the optimistic-insert guards (which must not surface a note that lives in one). Empty when the        *
 * feature is off.                                                                                                                                       *
 ***************************************************************************************************************************************************/
export async function getExcludedNotebookIdSet(){
    var ids = parseExcludedIds(await joplin.settings.value(EXCLUDED_NOTEBOOK_IDS_KEY))
    if (!ids.length) return new Set()
    return excludedDescendantIdSet(await getNotebookMap(), ids)
}

/** filterExcluded *********************************************************************************************************************************
 * Drops every item that lives in an excluded notebook (or one of its descendants). A no-op when the feature is off (set is null).                      *
 ***************************************************************************************************************************************************/
function filterExcluded(items, set){
    return set ? items.filter(item => !set.has(item.parent_id)) : items
}

/** Result-set cache ********************************************************************************************************************************
 * The last search result for each distinct query, so an optimistic re-render (a tick, a Cockpit create, an external note change) can repaint from    *
 * the item already in hand without issuing another search. Keyed by the full query string and bounded, so the panel query is not evicted by the       *
 * overview-note queries that run in the same refresh cycle. Only read when the caller asks for the cache (useCache); an ordinary refresh always        *
 * searches and refreshes the entry, so the cache never serves stale data on its own - it is a fast lane for the optimistic paths, which layer the      *
 * host-held overlay/overrides on top so the just-changed item still shows.                                                                            *
 ***************************************************************************************************************************************************/
const resultCacheCap = 24
var todosResultCache = new Map()
var notesResultCache = new Map()
// Whether the capped notes set cached under the same key left notes out; kept beside the items because the cache stores bare arrays.
var notesMoreByKey = new Map()
// The unfiltered "results outside current filters" peek, keyed by the verbatim search text. Read only on the
// non-primary renders (optimistic / fill), so the fast-paint -> fill -> optimistic sequence of one logical
// refresh reuses a single outside search instead of issuing one per render; a primary (committed) search
// always refreshes the entry. Each entry keeps hasMore too, since it drives the peek's "+more" footer.
var peekResultCache = new Map()
// The deep last-resort tier's search (searchExcludedNotebooks), keyed by the verbatim search text, cached the
// same way as the peek so the fast-paint -> fill -> optimistic sequence of one refresh re-uses a single deep
// search instead of one per render. Separate from peekResultCache because the two run DIFFERENT queries for the
// same text (the peek appends the exclusion clauses, the deep tier does not), so a shared key would collide.
var excludedResultCache = new Map()

/** invalidateResultCaches **************************************************************************************************************************
 * Drops every cached search result. Called when a change makes the cached sets wrong for a reason other than a fresh search of their own query - the    *
 * "Excluded notebooks" setting changing is the case: the excluded id set and the query clauses both shift, so any previously cached (pre-exclusion)     *
 * result must not be reused by an optimistic repaint. The outside-results peek cache is dropped alongside them.                                          *
 ***************************************************************************************************************************************************/
export function invalidateResultCaches(){
    todosResultCache = new Map()
    notesResultCache = new Map()
    notesMoreByKey = new Map()
    peekResultCache = new Map()
    excludedResultCache = new Map()
}

function cloneItems(items){
    return items.map(item => ({ ...item }))
}

function cacheResult(cache, query, items){
    if (cache.has(query)) cache.delete(query)
    cache.set(query, cloneItems(items))
    while (cache.size > resultCacheCap) cache.delete(cache.keys().next().value)
}

// Like cacheResult, but stores the peek's { items, hasMore } wrapper (hasMore feeds the footer) with the same
// clone-on-write and bounded LRU eviction.
function cachePeek(query, items, hasMore){
    if (peekResultCache.has(query)) peekResultCache.delete(query)
    peekResultCache.set(query, { items: cloneItems(items), hasMore: hasMore })
    while (peekResultCache.size > resultCacheCap) peekResultCache.delete(peekResultCache.keys().next().value)
}

// The deep last-resort tier's equivalent of cachePeek, in its own map (see excludedResultCache above).
function cacheExcluded(query, items, hasMore){
    if (excludedResultCache.has(query)) excludedResultCache.delete(query)
    excludedResultCache.set(query, { items: cloneItems(items), hasMore: hasMore })
    while (excludedResultCache.size > resultCacheCap) excludedResultCache.delete(excludedResultCache.keys().next().value)
}

/** any:1 and Cockpit's own narrowing ***************************************************************************************************************
 * Joplin's `any:1` turns a query into an OR of its terms - and it does that to EVERY term in the string, not just the ones the user typed. Cockpit    *
 * builds its searches by concatenating its own narrowing onto the user's criteria (`type:todo`, `iscompleted:0`, `due:...`, the excluded-notebook     *
 * clauses), so under any:1 each of those became an ALTERNATIVE instead of a constraint. `type:todo` matches every to-do, so the whole filter          *
 * collapsed and the panel listed everything - the reported "any:1 shows notes with none of the tags".                                                  *
 *                                                                                                                                                     *
 * The fix keeps Cockpit's narrowing OUT of such a query and applies it to the results instead, so it stays a constraint whatever the user's terms do.  *
 * The user's own string is sent verbatim, so `any:1` means exactly what Joplin says it means across the terms the user wrote. `notebook:` is left in   *
 * the query on purpose: Joplin's query builder keeps notebook scope as AND even under any:1, so it is still a constraint there. The excluded-notebook  *
 * ids were always filtered client-side as the authority (filterExcluded), so dropping their query clauses costs nothing but a wider first page.        *
 *                                                                                                                                                     *
 * Detection is a whitespace-delimited any:1 token. A false positive (the text appearing inside a quoted phrase) only takes the client-side path, which *
 * returns the same rows - it is the safe direction to be wrong in.                                                                                     *
 ***************************************************************************************************************************************************/
const ANY_MODE_PATTERN = /(^|\s)any:1(\s|$)/i

export function usesAnyMode(criteria){
    return ANY_MODE_PATTERN.test(String(criteria || ""))
}

// The floor `due:19700201` encodes: a to-do with a real due date set. Mirrored here so the client-side path
// keeps the same boundary as the query it replaces.
const DUE_DATE_FLOOR = Date.UTC(1970, 1, 1)

/** applyTodoNarrowing *****************************************************************************************************************************
 * The client-side equivalent of the `type:todo` / `iscompleted:0` / `due:19700201` terms, for the any:1 path where they cannot be sent as query      *
 * terms. Same three questions, same order, asked of the returned rows instead of the index.                                                          *
 ***************************************************************************************************************************************************/
export function applyTodoNarrowing(items, showCompleted, showNoDue){
    return (items || []).filter(function(item){
        if (!item.is_todo) return false                                   // type:todo
        if (!showCompleted && item.todo_completed) return false            // iscompleted:0
        if (!showNoDue && !(item.todo_due >= DUE_DATE_FLOOR)) return false // due:19700201
        return true
    })
}

// The client-side equivalent of `type:note`: the notes format lists only regular notes.
export function applyNoteNarrowing(items){
    return (items || []).filter(function(item){ return !item.is_todo })
}

/** Large collections: the live listing instead of paging the search ********************************************************************************
 * Joplin's search route answers every page by running the WHOLE search again, loading and sorting every match, then slicing out one page of at most   *
 * 100 (verified in the 3.6 bundle). Paging through M matches therefore costs about M^2/100 row loads, and it runs in Joplin's main window. On a       *
 * 20,000-note collection one `type:note` page took ~1 s, the full walk ~3.5 minutes, and the 60 s timer started it again - the 2026-09-29 forum       *
 * report of Joplin freezing on Cockpit's first run. The plain notes listing (GET /notes) is paged in SQL instead: 10-30 ms a page at the same size.   *
 *                                                                                                                                                     *
 * So a query with nothing for the search engine to do - no criteria from the profile and nothing typed in the search box, which is exactly the fresh  *
 * install's "All todo and notes" view - reads the listing and narrows it here, with the same client-side terms the any:1 path already uses. Anything   *
 * the user asked for (a tag, a word, a notebook) still goes to the search, which is what understands it; the Notes section caps how much of either   *
 * it reads (see getNotes), and a to-do search that turns out to be huge moves to the listing for the rest of the session (see getTodos).               *
 ***************************************************************************************************************************************************/
// deleted_time rides along so a trashed note is dropped here whatever the listing itself does with the trash (the search always excludes it).
// Exported for the note store (2.7), which walks the same listing with the same fields plus is_conflict.
export const listingFields = ['id', 'title', 'is_todo', 'todo_completed', 'todo_due', 'parent_id', 'user_updated_time', 'user_created_time', 'deleted_time']
// When an UNFILTERED to-do search stops paging and leaves the rest to the listing walk (2.7.1): a question of TIME, which is what the user waits on.
// Joplin's search route re-runs the whole search for every page, so a page costs more the more to-dos match: 28 ms at 1,000, about a second at
// 10,000 (the perf run with 20,000 notes and 10,000 to-dos). The listing walk costs the same whatever matches. So the search pages on while each
// page is fast and the whole search is short, and stops at the first page slower than todoSearchPageSlowMs, or once the pages so far have taken
// longer than todoSearchTotalSlowMs, whichever comes first, provided more pages are to come (a slow LAST page is still the whole search). At 1,000
// to-dos the search runs to its end in about 0.3 s and no walk is needed; 2.7.0's budget of ten PAGES made exactly that set, ten full pages and one
// more answered "more", walk the listing - the boundary behind the first paint of about 8.5 s of the perf run at 1,000 to-dos. todoSearchPageCeiling
// is a safety only: no search whose pages are fast reaches it before the time cap does. The trade-off: when Joplin is busy at startup, a small to-do
// set's page can be slow too, and the view then walks the listing on every unfiltered refresh until the note store serves it. With the store
// available that walk is the store's own build (ensureStoreBuilt below), made once, which is the better outcome anyway; only with the store off does
// the walk repeat.
const todoSearchPageSlowMs = 200
const todoSearchTotalSlowMs = 2000
const todoSearchPageCeiling = 200
// Set once an unfiltered to-do search was slow, or ran into the ceiling: from then on that view reads the listing straight away. Per session - a
// collection that big does not shrink back between two refreshes, and a wrong "large" only costs a listing walk.
var preferTodoListing = false

function isUnfilteredQuery(criteria){
    return !usesAnyMode(criteria) && !String(criteria || "").trim()
}

/** viewCriteria ************************************************************************************************************************************
 * The criteria a view searches by, BEFORE the notebook clause: the profile's own criteria, with the text typed into the panel's search field after *
 * them. formats.ts builds every view's query from this (the to-dos, the Notes section, the calendar formats, the overview notes, which have no     *
 * typed text), and the refresh triggers in timer.ts ask storeServes the same question of the same string, so the views and the triggers can never  *
 * disagree about which views the note store answers.                                                                                               *
 ***************************************************************************************************************************************************/
export function viewCriteria(profileCriteria, typedText){
    return typedText ? `${profileCriteria} ${typedText}` : profileCriteria
}

/** The note store (2.7): the unfiltered views read the local mirror ********************************************************************************
 * Once the note store (noteStore.ts) is built and exact, a view with nothing for the search engine to do is computed from it with no data call at  *
 * all, and with no index lag: the mirror's is_todo, dates and notebooks are the live ones. "Nothing to do" is isUnfilteredQuery on the view's OWN  *
 * criteria - the profile's and the typed text - without the notebook: clause formats.ts appends for the search's sake (opts.storeView carries both *
 * halves). The notebook filter is an id set here, the notebook and its sub-notebooks: exactly the set the search path ends up with once formats.ts *
 * has filtered its answer, and the set the listing path narrows by for a title the query cannot name.                                              *
 *                                                                                                                                                  *
 * Everything the search and the listing did is done here, in the same order: the narrowing terms (applyTodoNarrowing / applyNoteNarrowing), the    *
 * excluded notebooks, the notebook filter, then the order the answer came in and, for the notes, the cap:                                          *
 *  - to-dos by todo_due, then by id. The search's own order_by: 'todo_due' is no order to copy - its comparator (collectionToPaginatedResults in   *
 *    the 3.6.14 bundle) never answers "greater", so its rows come back in no reliable order - and getTodos re-sorts every answer by todo_due and   *
 *    title anyway. The id only decides between rows whose due date AND title tie, where the search left the engine's own order.                    *
 *  - notes newest first by user_updated_time, then by id DESCENDING: the listing's ORDER BY user_updated_time DESC, id DESC (paginatedFeed appends *
 *    the id in the same direction), so the cap keeps exactly the notes the listing would, ties included. `more` is listRecentNotes' "one more note *
 *    past the cap", so the footer and "show more" behave as they do today - and the next batch costs no data call either.                          *
 *                                                                                                                                                  *
 * Both answers go into the same result caches the search fills, so useCache, fillCounts and the optimistic repaints downstream cannot tell them    *
 * apart. The key names the store's revision (storeCacheKey), so an entry is never served once the mirror has moved on, and the entries of an older *
 * revision are dropped (dropStaleStoreEntries) rather than left to crowd the search's entries out of the bounded caches.                           *
 *                                                                                                                                                  *
 * Before the store is ready, and for the whole session when it is off, every read takes its 2.6.3 path unchanged. That is deliberate: the first    *
 * paint at 20,000 notes keeps 2.6.3's timing, and the store takes over after its build.                                                            *
 *                                                                                                                                                  *
 * Exported since phase 4: the refresh triggers (allConsumersStoreServed in timer.ts) ask this very function about every view, so a trigger never   *
 * decides a view is store-served while the read itself goes to the search, or the other way round.                                                 *
 ***************************************************************************************************************************************************/
export function storeServes(criteria){
    return isUnfilteredQuery(criteria) && isStoreAvailable() && isStoreReady()
}

function storeCacheKey(revision, view){
    return `store|r${revision}|${view}`
}

function dropStaleStoreEntries(revision){
    var current = storeCacheKey(revision, "")
    for (var cache of [todosResultCache, notesResultCache, notesMoreByKey]){
        for (var key of Array.from(cache.keys())) if (key.startsWith("store|") && !key.startsWith(current)) cache.delete(key)
    }
}

function compareIds(first, second){
    return first < second ? -1 : first > second ? 1 : 0
}

function readStoreTodos(showCompleted, showNoDue, excludedSet, notebooks){
    var items = filterExcluded(applyTodoNarrowing(getStoreModel().todos(), showCompleted, showNoDue), excludedSet)
    if (notebooks) items = items.filter(item => notebooks.ids.has(item.parent_id))
    return items.sort((first, second) => (first.todo_due - second.todo_due) || compareIds(first.id, second.id))
}

function readStoreNotes(limit, excludedSet, notebooks, range?, ids?){
    var items = filterExcluded(applyNoteNarrowing(getStoreModel().notes()), excludedSet)
    if (notebooks) items = items.filter(item => notebooks.ids.has(item.parent_id))
    // An id set (getNotes' opts.inlineIds, 2.12): only these notes, taken before the cap, so the cap keeps the newest of THEM.
    if (ids) items = items.filter(item => ids.has(item.id))
    // A range read (getNotes' opts.range): the notes created and/or last updated inside the days on screen, every one of them (the caller passes no
    // limit, so `more` stays false).
    if (range) items = items.filter(item => inNoteRange(item, range))
    items.sort((first, second) => (second.user_updated_time - first.user_updated_time) || compareIds(second.id, first.id))
    var more = limit > 0 && items.length > limit
    return { items: more ? items.slice(0, limit) : items, more: more }
}

/** inNoteRange (2.11) ******************************************************************************************************************************
 * Whether a note belongs to a range read: its creation time inside the range when the range reads by creation, or its last update inside it when   *
 * it reads by update - either, with both switches on, since such a note is drawn on each of its days and one of them is on screen.                 *
 ***************************************************************************************************************************************************/
function inNoteRange(item, range){
    var inside = value => value >= range.fromMs && value <= range.toMs
    return (!!range.byCreated && inside(item.user_created_time)) || (!!range.byUpdated && inside(item.user_updated_time))
}

/** listAllNotes ***********************************************************************************************************************************
 * Every note and to-do (not trashed), from the live listing, deduplicated by id: a note updated while the walk runs can shift between two pages.    *
 ***************************************************************************************************************************************************/
async function listAllNotes(){
    var seen = new Set()
    var items = []
    var pageNum = 1
    var response
    do {
        countData('listing')
        response = await joplin.data.get(['notes'], { fields: listingFields, order_by: 'id', limit: 100, page: pageNum++ })
        for (var item of response.items){
            if (item.deleted_time || seen.has(item.id)) continue
            seen.add(item.id)
            items.push(item)
        }
    } while (response.has_more)
    return items
}

/** listRecentNotes ********************************************************************************************************************************
 * The most recently updated regular notes, at most `limit` of them, from the live listing, which is walked newest first and only as far as needed.   *
 * `keep` is the caller's own filter (the excluded notebooks), applied before counting so the cap counts rows that will be shown. `more` says whether *
 * one more qualifying note exists past the cap.                                                                                                     *
 ***************************************************************************************************************************************************/
async function listRecentNotes(limit, keep){
    var seen = new Set()
    var items = []
    var more = false
    var pageNum = 1
    var response
    do {
        countData('listing')
        response = await joplin.data.get(['notes'], { fields: listingFields, order_by: 'user_updated_time', order_dir: 'DESC', limit: 100, page: pageNum++ })
        for (var item of response.items){
            if (item.is_todo || item.deleted_time || seen.has(item.id) || !keep(item)) continue
            seen.add(item.id)
            if (items.length >= limit){
                more = true
                break
            }
            items.push(item)
        }
    } while (!more && response.has_more)
    return { items: items, more: more }
}

/** getTodos ****************************************************************************************************************************************
 * Returns the list of todos, sorted by due date. If show completed is true, it will include completed todos. If show no due is true, it will       *
 * include todos without due dates. Once the note store (2.7) is ready, an unfiltered view is read from it instead (see readStoreTodos).            *
 ***************************************************************************************************************************************************/
 export async function getTodos(showCompleted, showNoDue, searchCritera, fast?, useCache?, opts?){
    const completed = showCompleted ? "" : "iscompleted:0"
    const noDue = showNoDue ? "" : "due:19700201"
    // Excluded notebooks: append the server-side "-notebook:" clauses (an optimisation) and keep the id set
    // for the authoritative client-side filter below. Both derive from the current map, so a rename/move or a
    // newly created sub-notebook is honoured at once. The clauses are part of the query, hence part of the
    // cache key, so a cached set is never reused across an exclusion change (the setting change also clears
    // the caches outright).
    var excluded = await excludedContext()
    // Under any:1 Cockpit's own terms would become OR alternatives (see usesAnyMode); send the user's string
    // alone and narrow the results instead. Without any:1 the query is byte-identical to what it always was.
    var anyMode = usesAnyMode(searchCritera)
    var query = anyMode
        ? String(searchCritera || "")
        : `type:todo ${completed} ${noDue} ${searchCritera}${excluded.clauses ? " " + excluded.clauses : ""}`
    // The ordinary query encodes the whole view (its narrowing terms ARE the query), so it doubles as the cache
    // key. An any:1 query does not: the narrowing moved out of it, while the value cached under it is the
    // NARROWED list. Two views differing only in "show completed" would then share one entry. Unreachable today
    // (the key is per-render and the flags cannot change within one), but a cache key that does not describe
    // what it caches is a trap for the next change, so the any-mode key carries the narrowing state.
    var cacheKey = anyMode
        ? `any|c${showCompleted ? 1 : 0}|d${showNoDue ? 1 : 0}|x${excluded.clauses}|${query}`
        : query
    // fillCounts is the background pass of the fast-first-paint flow: reuse the search the fast paint
    // already cached (no new round-trip) but this time DO fetch the note bodies so the checkbox rings
    // fill in. priorityStart is the estimated first-visible row, so the bodies nearest the viewport are
    // fetched before the rest of the (body-fetch-capped) set.
    var fillCounts = !!(opts && opts.fillCounts)
    var priorityStart = (opts && opts.priorityStart) || 0
    // The note store's render of a drain (2.7, timer.ts) fills only the changed rings: those read before whose note has changed since, and those of
    // the notes the drain fetched (the Set this carries), new ones included. A ring never read of a note the drain did not fetch is the tick's.
    var ringsChangedOnly = opts && opts.ringsChangedOnly ? opts.ringsChangedOnly : null
    // The panel's drawing cap (2.7.1, TODO_SECTION_BATCH in formats.ts): which of the rows about to have their rings read the drawing will leave out.
    // The caller answers it (fetchTodos narrows and groups the list as it will draw it), of a copy in the order this function returns the list in.
    var undrawn = undrawnRows(opts)
    // A view that keeps mistyped rows caches a DIFFERENT list under the same query as one that drops them, so
    // the flag belongs in the key - the same reason the any-mode key carries the narrowing it applied.
    var keepMistypedRows = !!(opts && opts.keepMistypedRows)
    if (keepMistypedRows) cacheKey += "|keepmistyped"
    // The note store answers an unfiltered view once it is ready (see storeServes), under a key of its own. keepMistypedRows plays no part in it:
    // the mirror's is_todo is live, so there are no mistyped rows to keep or drop.
    var storeView = opts && opts.storeView ? opts.storeView : null
    var fromStore = storeServes(storeView ? storeView.criteria : searchCritera)
    var storeNotebooks = fromStore && storeView ? storeView.notebooks : null
    if (fromStore){
        var revision = getStoreModel().revision
        dropStaleStoreEntries(revision)
        cacheKey = storeCacheKey(revision, `c${showCompleted ? 1 : 0}|d${showNoDue ? 1 : 0}|x${excluded.clauses}|nb${storeNotebooks ? storeNotebooks.key : ""}`)
    }
    var allTodos;
    if ((useCache || fillCounts) && todosResultCache.has(cacheKey)){
        // Optimistic / fill re-render: reuse the last search for this query instead of searching again.
        // The overlay/overrides below still layer the just-changed item on top, so the user's action shows
        // without waiting on the index.
        allTodos = cloneItems(todosResultCache.get(cacheKey))
        if (fillCounts){
            // The fast paint cached these with empty rings; fetch the bodies now (viewport first) and
            // refresh the cache so the follow-up render and any later optimistic paint show real counts.
            await attachCheckboxCounts(allTodos, false, priorityStart, ringsChangedOnly, undrawn, bodyFetchBudget(opts), scanIsCurrent(opts), scanPassOf(opts))
            cacheResult(todosResultCache, cacheKey, allTodos)
        }
    } else if (fromStore){
        // No search, no listing, no preferTodoListing walk: the mirror already holds every to-do, narrowed here exactly as the query would be.
        allTodos = readStoreTodos(showCompleted, showNoDue, excluded.set, storeNotebooks)
        // An optimistic repaint lands here whenever the revision moved (every own write moves it), and it must paint before any body is read, as it
        // does on the search path, where it is served from the cache: its rings come from the cache, and the fill or the next full render reads them.
        await attachCheckboxCounts(allTodos, fast || !!useCache, priorityStart, ringsChangedOnly, undrawn, bodyFetchBudget(opts), scanIsCurrent(opts), scanPassOf(opts))
        cacheResult(todosResultCache, cacheKey, allTodos)
    } else {
        // An unfiltered view (see isUnfilteredQuery) is answered by the search while the to-do set is small, and by the live
        // listing once it has proved large: a page slower than todoSearchPageSlowMs, or a search slower than todoSearchTotalSlowMs
        // (see there). The listing is narrowed with the same terms the query carries, so both paths return the same rows.
        var unfiltered = isUnfilteredQuery(searchCritera)
        var useListing = unfiltered && preferTodoListing
        allTodos = [];
        let pageNum = 1;
        var searchStartedAt = Date.now()
        while (!useListing) {
            if (unfiltered && pageNum > todoSearchPageCeiling){
                preferTodoListing = true
                useListing = true
                break
            }
            countData('search')
            var pageStartedAt = Date.now()
            var response = await joplin.data.get(['search'], {
                query: query,
                // is_todo rides along so the any:1 path can apply `type:todo` itself; it costs nothing on the
                // ordinary path, where the query already guarantees it.
                fields: ['id', 'title', 'is_todo', 'todo_completed', 'todo_due', 'parent_id', 'user_updated_time', 'user_created_time'],
                type: 'note',
                order_by: 'todo_due',
                page: pageNum++,
            })
            allTodos = allTodos.concat(response.items)
            if (!response.has_more) break
            // A slow page, or a slow search so far, with more to come is a large set: the rest is the listing's. A slow LAST page switches nothing,
            // since the search is already done.
            if (unfiltered && (Date.now() - pageStartedAt > todoSearchPageSlowMs || Date.now() - searchStartedAt > todoSearchTotalSlowMs)){
                preferTodoListing = true
                useListing = true
                break
            }
        }
        // The walk the fallback is about to make is the walk the note store's build makes (2.7.1): with the store available and not yet ready, it is
        // built now instead (ensureStoreBuilt, which joins a build already running), and this render reads it - the store path, exactly as once the
        // startup build had made it ready, and the startup build then has nothing left to do. A build that fails leaves the walk below as it was.
        if (useListing && isStoreAvailable() && !isStoreReady() && await ensureStoreBuilt() && storeServes(storeView ? storeView.criteria : searchCritera)){
            return getTodos(showCompleted, showNoDue, searchCritera, fast, useCache, opts)
        }
        if (useListing) allTodos = applyTodoNarrowing(await listAllNotes(), showCompleted, showNoDue)
        // The any:1 path asked for none of Cockpit's narrowing in the query, so it is applied here - in the
        // same place, and before the same body fetch and cache write, as the query terms it replaces.
        if (anyMode) allTodos = applyTodoNarrowing(allTodos, showCompleted, showNoDue)
        // The index answers `type:todo` from a row it may not have re-indexed since the item's is_todo changed,
        // so a note that was a to-do seconds ago still comes back here - and the notes query returns it too,
        // which is how one item rendered in two sections at once. The returned row carries the current is_todo
        // (it is a fetched field, not the index's own predicate), so it is asked directly and the contradicting
        // rows are dropped. Cheap, and on the settled index a no-op. The completed/no-due narrowing above stays
        // any-mode-only: those ARE query terms on the ordinary path. opts.keepMistypedRows switches the drop off
        // for the one caller that must not have it - a view no overlay entry can cover, where the row this drops
        // is the only trace of the item until the index catches up (see refreshPanelData).
        if (!keepMistypedRows) allTodos = allTodos.filter(item => !!item.is_todo)
        // Excluded rows are dropped BEFORE the checkbox-body fetch, so an excluded note never costs a body
        // GET, and BEFORE the cache is written, so the cache holds only kept rows.
        allTodos = filterExcluded(allTodos, excluded.set)
        await attachCheckboxCounts(allTodos, fast, priorityStart, null, undrawn, bodyFetchBudget(opts), scanIsCurrent(opts), scanPassOf(opts))
        cacheResult(todosResultCache, cacheKey, allTodos)
    }
    // Fold in the host-held optimistic layer: created/newly-matching to-dos the index has not returned
    // yet, then the completion overrides (applied last so they also correct an overlay record). The item
    // overlay is view-scoped: opts.viewKey identifies the consuming view so only ITS own entries apply
    // (the overview-note path passes none, so it folds in no inserts/removes). The completion overrides
    // stay global - they are id-keyed user intent and correct a to-do's state in every view.
    mergeOptimisticTodos(allTodos, opts && opts.viewKey)
    applyTodoCompletionOverrides(allTodos)
    // Re-apply the id filter after the merge so an optimistic overlay entry can never surface an excluded
    // notebook's note. The id set is the authority; the server clauses above are only an optimisation on top.
    allTodos = filterExcluded(allTodos, excluded.set)
    allTodos.sort(compareTodosByDue)
    return allTodos
}

/** compareTodosByDue *******************************************************************************************************************************
 * The order getTodos returns its list in. The search only orders by due date, which leaves to-dos sharing a due date - and the whole "No Due Date" *
 * group - in arbitrary order. Ties are broken by title, so that a naming scheme gives a deliberate order. The comparison is case insensitive and   *
 * number aware ("2" < "10").                                                                                                                       *
 ***************************************************************************************************************************************************/
function compareTodosByDue(first, second){
    return (first.todo_due - second.todo_due)
        || String(first.title).localeCompare(String(second.title), undefined, { numeric: true, sensitivity: "base" })
}

/** undrawnRows (2.7.1) *****************************************************************************************************************************
 * The caller's answer to "which of these rows will the drawing leave out" (opts.undrawn, given by fetchTodos for the panel), as a function the     *
 * ring fill can ask of the rows it is about to read bodies for: handed a copy in the order getTodos returns the list in, so the caller groups      *
 * exactly what it will draw. null when the caller asked nothing (the overview markdown, which reads no body at all).                               *
 ***************************************************************************************************************************************************/
function undrawnRows(opts){
    var undrawn = opts && typeof opts.undrawn === "function" ? opts.undrawn : null
    return undrawn ? (items) => undrawn(items.slice().sort(compareTodosByDue)) : null
}

/** searchTitleSuggestions **************************************************************************************************************************
 * Returns the distinct note titles for the search field's title: autocomplete, up to titleSuggestionLimit. Joplin's search wildcard is suffix only   *
 * and quoting a phrase with a trailing * is unreliable, so the query matches the LAST typed word with a suffix wildcard (title:word*) and the results  *
 * are then filtered case-insensitively against the whole typed partial. An empty partial (the bare "title:" state) has nothing to match on, so it      *
 * returns the most recently updated notes/to-dos instead, mirroring how tag:/notebook: list their whole set immediately after the colon.               *
 *                                                                                                                                                     *
 * The limit is well above the ~15 rows the dropdown shows at once because that dropdown is now MULTI-select: the user marks several titles across a    *
 * scrolled list, so a cap that stopped at what fits on screen would put the rest out of reach. It costs no extra round-trip - the same single request   *
 * simply asks for a bigger page.                                                                                                                       *
 ***************************************************************************************************************************************************/
const titleSuggestionLimit = 50

export async function searchTitleSuggestions(partial){
    var typed = String(partial || "").trim()
    if (!typed) {
        // Bare "title:" with nothing typed yet: offer the most recently updated notes/to-dos so the
        // list appears immediately after the colon, the same way tag:/notebook: do. A single ['notes']
        // fetch ordered by updated_time covers both regular notes and to-dos.
        var recent = await joplin.data.get(['notes'], {
            fields: ['id', 'title', 'deleted_time'],
            order_by: 'updated_time',
            order_dir: 'DESC',
            // Over-fetch a little: trashed and untitled notes are dropped below, so the page must be able to
            // yield titleSuggestionLimit survivors.
            limit: titleSuggestionLimit * 2,
        })
        var recentTitles = []
        var recentSeen = new Set()
        for (var r of (recent.items || [])) {
            // The ['notes'] endpoint returns trashed notes too, and trashing bumps updated_time so they
            // sort to the top. Search (which both the non-empty title: path and the applied query use)
            // excludes trash, so a trashed suggestion would find nothing when selected. Skip them here.
            if (r.deleted_time && r.deleted_time > 0) continue
            var recentTitle = String(r.title || "").trim()
            if (!recentTitle) continue                  // skip untitled notes (empty-title to-dos exist and would render as blank rows)
            var recentKey = recentTitle.toLowerCase()
            if (recentSeen.has(recentKey)) continue
            recentSeen.add(recentKey)
            recentTitles.push(recentTitle)
            if (recentTitles.length >= titleSuggestionLimit) break
        }
        return recentTitles
    }
    var words = typed.split(/\s+/)
    var lastWord = words[words.length - 1]
    // Escape the wildcard characters Joplin's search treats specially so a stray * or " in the typed
    // text cannot break the query; the field-scoped title: filter matches the last word as a prefix.
    var safeLastWord = lastWord.replace(/["*]/g, "")
    if (!safeLastWord) return []
    var response = await joplin.data.get(['search'], {
        // No type: filter, so both regular notes and to-dos are matched - the panel's primary content
        // is to-dos, which type:note would exclude (type:note and type:todo are mutually exclusive).
        query: `title:${safeLastWord}*`,
        fields: ['title'],
        type: 'note',
        limit: titleSuggestionLimit,
    })
    var needle = typed.toLowerCase()
    var seen = new Set()
    var titles = []
    for (var item of (response.items || [])){
        var title = String(item.title || "")
        if (title.toLowerCase().indexOf(needle) < 0) continue
        var key = title.toLowerCase()
        if (seen.has(key)) continue
        seen.add(key)
        titles.push(title)
        if (titles.length >= titleSuggestionLimit) break
    }
    return titles
}

/** getNotes ****************************************************************************************************************************************
 * Returns the regular (non to-do) notes matching the given search criteria, sorted by title, each with its checkbox counts. Used when a profile    *
 * shows notes alongside the to-dos.                                                                                                                *
 *                                                                                                                                                  *
 * opts.limit caps how many notes are read (absent or 0: all of them). Under a cap the most recently updated notes are the ones kept, read newest   *
 * first so a large collection is never walked to the end: an unfiltered view reads the live listing (see isUnfilteredQuery), anything else pages   *
 * the search - and once the note store (2.7) is ready, an unfiltered view reads the mirror instead (see readStoreNotes), capped the same way.      *
 * Returns { notes, more }, where more says whether the cap left a matching note out.                                                               *
 *                                                                                                                                                  *
 * opts.scan (2.10, a checkbox filter released; opts.scanFilters are the panel's quick filters): the cap moves behind the filter, which the caller  *
 * applies once the counts are read, so the rows handed back are the candidates rather than the newest `limit` - every one from the store and the   *
 * listing, and from the search as many pages as checkboxFilterSearchPageFactor allows - their rings read under the scan's time budget              *
 * (opts.scanPass, shared with the to-dos), and no further once opts.scanIsCurrent answers false. `more` then says only that the search was cut     *
 * short; the caller adds what its own cap leaves out. opts.undrawn (2.10) is a skip list for the ring reads, given only when the checkbox filters  *
 * can show nothing: every row.                                                                                                                     *
 *                                                                                                                                                  *
 * opts.range (2.11, { fromMs, toMs, byCreated, byUpdated }): the week planner and the month drawing notes on their days ask for the notes of the   *
 * days on screen rather than the newest `limit`, which on a large vault leave a past week or month all but empty. Honoured on the store path only: *
 * readStoreNotes narrows the mirror as it always does and keeps the notes created (byCreated) or last updated (byUpdated) inside the range, every  *
 * one of them, so `more` is false and the result says `ranged`; the scan and the caller's quick filters follow as today, and the key carries the   *
 * range, so a step to the next week never meets the last week's entry. A search-served view ignores the option and keeps its capped read: a        *
 * `created:` / `updated:` search could ask the same, but the search pages slowly, and a view narrow enough to need the search is usually whole     *
 * within its cap anyway.                                                                                                                           *
 ***************************************************************************************************************************************************/
export async function getNotes(searchCriteria, fast?, useCache?, opts?){
    var excluded = await excludedContext()
    // See usesAnyMode: under any:1 `type:note` would be an alternative, not a constraint.
    var anyMode = usesAnyMode(searchCriteria)
    var unfiltered = isUnfilteredQuery(searchCriteria)
    var limit = Math.max(0, Number(opts && opts.limit) || 0)
    var query = anyMode
        ? String(searchCriteria || "")
        : `type:note ${searchCriteria}${excluded.clauses ? " " + excluded.clauses : ""}`
    // Self-describing on the any-mode path, for the reason given in getTodos. The listing path runs no query at all, so its key names the
    // source and the exclusion state it was narrowed with; the cap is part of every key, since a capped set is a different set.
    var cacheKey = unfiltered ? `listing|x${excluded.clauses}` : anyMode ? `any|x${excluded.clauses}|${query}` : query
    if (limit) cacheKey += `|n${limit}`
    // A scan reads a different set under the same limit (the candidates, not the newest `limit`), so it keys apart - and a search's walk by the
    // filters it was cut by too (scanKeySuffix).
    var scan = !!(opts && opts.scan)
    var scanFilters = scan ? opts.scanFilters : null
    cacheKey += scanKeySuffix(opts)
    // opts.listingNotebooks narrows the listing path to one notebook and its sub-notebooks (see renderNotesSection), so it keys it too.
    var listingNotebooks = unfiltered && opts && opts.listingNotebooks ? opts.listingNotebooks : null
    if (listingNotebooks) cacheKey += `|nb${listingNotebooks.key}`
    var fillCounts = !!(opts && opts.fillCounts)
    var priorityStart = (opts && opts.priorityStart) || 0
    // See getTodos.
    var ringsChangedOnly = opts && opts.ringsChangedOnly ? opts.ringsChangedOnly : null
    // Keyed by the flag for the reason given in getTodos.
    var keepMistypedRows = !!(opts && opts.keepMistypedRows)
    if (keepMistypedRows) cacheKey += "|keepmistyped"
    // The note store's own key, for the reasons given in getTodos; the cap and the notebook filter are part of it, as they are of the listing's.
    var storeView = opts && opts.storeView ? opts.storeView : null
    var fromStore = storeServes(storeView ? storeView.criteria : searchCriteria)
    var storeNotebooks = fromStore && storeView ? storeView.notebooks : null
    // The range read (2.11) is a store read; off the store the option is ignored, the key left as it was.
    var range = fromStore && opts && opts.range ? opts.range : null
    // opts.inlineIds (2.12, { key, ids }): the ids of the notes whose inline-tag lines answer the panel's typed filter (fetchSectionNotes). On the
    // store the section reads exactly those, so a match older than the newest `limit` is found; the key names the filter and the index generation
    // the set was taken at. Off the store the option is ignored and the caller narrows the rows it gets.
    var inlineIds = fromStore && opts && opts.inlineIds ? opts.inlineIds : null
    if (fromStore){
        var revision = getStoreModel().revision
        dropStaleStoreEntries(revision)
        var rangeKey = range ? `|r${range.fromMs}-${range.toMs}${range.byCreated ? "c" : ""}${range.byUpdated ? "u" : ""}` : ""
        cacheKey = storeCacheKey(revision, `x${excluded.clauses}|nb${storeNotebooks ? storeNotebooks.key : ""}|n${limit}${scanKeySuffix(opts)}${rangeKey}`)
        if (inlineIds) cacheKey += `|il${inlineIds.key}`
    }
    var allNotes;
    var more = false
    if ((useCache || fillCounts) && notesResultCache.has(cacheKey)){
        allNotes = cloneItems(notesResultCache.get(cacheKey))
        more = !!notesMoreByKey.get(cacheKey)
        if (fillCounts){
            await attachCheckboxCounts(allNotes, false, priorityStart, ringsChangedOnly, noteSkips(opts), bodyFetchBudget(opts), scanIsCurrent(opts), scanPassOf(opts))
            cacheResult(notesResultCache, cacheKey, allNotes)
        }
    } else {
        if (fromStore){
            // The mirror, newest first and capped exactly as the listing would be (see readStoreNotes): no data call, "show more" included.
            // A scan takes every candidate; the caller caps what passes the filter. A range read takes every note of its days, uncapped.
            var stored = readStoreNotes(scan || range ? 0 : limit, excluded.set, storeNotebooks, range, inlineIds ? inlineIds.ids : null)
            allNotes = stored.items
            more = stored.more
        } else if (unfiltered){
            // A scan wants every note, which is the walk the note store's build makes: with the store available and not yet ready it is built
            // now and read instead, as getTodos does for its own walk.
            if (scan && isStoreAvailable() && !isStoreReady() && await ensureStoreBuilt() && storeServes(storeView ? storeView.criteria : searchCriteria)){
                return getNotes(searchCriteria, fast, useCache, opts)
            }
            // The listing carries every note's current is_todo, so there is no index lag to keep mistyped rows for.
            var recent = await listRecentNotes(scan ? Infinity : (limit || Infinity), item =>
                !(excluded.set && excluded.set.has(item.parent_id)) && (!listingNotebooks || listingNotebooks.ids.has(item.parent_id)))
            allNotes = recent.items
            more = recent.more
        } else {
            allNotes = [];
            let pageNum = 1;
            // A scan's search: the bound, and how many of the rows so far are KNOWN to pass the filter (see checkboxFilterSearchPageFactor).
            var scanPageBound = scan && limit ? Math.ceil(limit / 100) * checkboxFilterSearchPageFactor : Infinity
            var knownShown = 0
            do {
                countData('search')
                var response = await joplin.data.get(['search'], {
                    query: query,
                    fields: ['id', 'title', 'is_todo', 'parent_id', 'user_updated_time', 'user_created_time'],
                    type: 'note',
                    order_by: 'user_updated_time',
                    order_dir: 'DESC',
                    page: pageNum++,
                })
                var kept = response.items
                // The any:1 path applies `type:note` itself, for the same reason getTodos does.
                if (anyMode) kept = applyNoteNarrowing(kept)
                // The mirror of getTodos' re-check, with the same opts.keepMistypedRows escape: while the index lags a
                // type flip, `type:note` still returns a row that is now a to-do (and the to-do query returns it as
                // well). The row's own is_todo is current, so it decides, and the section keeps only genuine notes.
                if (!keepMistypedRows) kept = kept.filter(item => !item.is_todo)
                kept = filterExcluded(kept, excluded.set)
                allNotes = allNotes.concat(kept)
                if (scan){
                    for (var keptRow of kept){
                        var keptCounts = checkboxCounts.get(keptRow.id)
                        if (keptCounts && checkboxCategoryShown(scanFilters, keptCounts)) knownShown++
                    }
                    // More rows than the limit are known to pass, or the bound is reached: what lies further can only be "more".
                    if (response.has_more && ((limit && knownShown > limit) || pageNum > scanPageBound)){
                        more = true
                        break
                    }
                } else if (limit && allNotes.length > limit){
                    // Narrowed page by page, so the cap counts rows that will be shown; one kept row past it is the proof that more exist.
                    more = true
                    allNotes = allNotes.slice(0, limit)
                    break
                }
            } while (response.has_more)
        }
        // The store's optimistic repaints fetch no body, for the reason given in getTodos; the other two paths are unchanged.
        await attachCheckboxCounts(allNotes, fast || (fromStore && !!useCache), priorityStart, ringsChangedOnly, noteSkips(opts), bodyFetchBudget(opts), scanIsCurrent(opts), scanPassOf(opts))
        cacheResult(notesResultCache, cacheKey, allNotes)
        notesMoreByKey.set(cacheKey, more)
        for (var key of Array.from(notesMoreByKey.keys())) if (!notesResultCache.has(key)) notesMoreByKey.delete(key)
    }
    // A created regular note (is_todo 0) shows here before the index returns it; the overlay filters to
    // the notes list, so a created to-do never leaks into this section. View-scoped by opts.viewKey, so a
    // note created in one profile's view never surfaces in another's (the overview-note path passes none).
    mergeOptimisticNotes(allNotes, opts && opts.viewKey)
    allNotes = filterExcluded(allNotes, excluded.set)
    allNotes.sort((first, second) => String(first.title).localeCompare(String(second.title), undefined, { numeric: true, sensitivity: "base" }))
    return { notes: allNotes, more: more, ranged: !!range }
}

/** searchOutsideFilters ****************************************************************************************************************************
 * The read-only "results outside current filters" peek. When the panel's search box has text but nothing matches inside the active profile's        *
 * filters, this runs the user's search text VERBATIM - no profile searchCriteria, no notebook:"..." narrowing, no iscompleted:/type: tokens the       *
 * plugin would otherwise add - so it finds whatever that text matches anywhere in the vault. Tokens the user typed themselves (notebook:, tag:, ...)  *
 * are kept exactly as typed, since they are passed through untouched. Both regular notes and to-dos come back: type:'note' is the item type searched   *
 * (to-dos are notes), not a query filter, and no type: token is added. is_todo is fetched too, so the caller can tell the two apart and render each in  *
 * kind. The Joplin search API already excludes trashed notes. One page only, capped at 50, with the API's has_more surfaced so the caller can show a     *
 * "+more" hint. Checkbox rings fill from cache like the main lists (skipped under fast).                                                                 *
 *                                                                                                                                                        *
 * The item overlay is deliberately NOT consulted here: no viewKey is threaded and neither mergeOptimistic* runs, so a profile-scoped optimistic insert/  *
 * remove computed for another view can never leak into this unfiltered search. Like getTodos/getNotes it reuses a query-keyed cache on the optimistic /  *
 * fill re-renders (useCache / opts.fillCounts) so the fast-paint -> fill -> optimistic sequence of one refresh costs ONE outside search, not one each; a  *
 * primary (committed) search always issues the request and refreshes the entry, so the cache never serves stale data on its own.                         *
 ***************************************************************************************************************************************************/
export async function searchOutsideFilters(searchText, fast?, useCache?, opts?){
    // Excluded notebooks are a HARDER boundary than the profile filters this peek deliberately lifts: an
    // excluded notebook's notes must never surface, not even here. So the same exclusion the list paths apply
    // is wired in - the server-side "-notebook:" clauses appended to the query (an optimisation, part of the
    // cache key), and the recursive id set as the authority the client filter enforces below. Both derive from
    // the current map, so a rename/move or a newly created sub-notebook is honoured at once, and the setting
    // change clears the peek cache (invalidateResultCaches), so a pre-exclusion result is never reused.
    var excluded = await excludedContext()
    var query = String(searchText || "") + (excluded.clauses ? " " + excluded.clauses : "")
    var fillCounts = !!(opts && opts.fillCounts)
    var priorityStart = (opts && opts.priorityStart) || 0
    var items
    var hasMore
    if ((useCache || fillCounts) && peekResultCache.has(query)){
        // Optimistic / fill re-render: reuse the unfiltered search already run for this text this refresh. The
        // cached entry already holds only kept rows (the primary search below filtered before caching), and no
        // optimistic overlay runs here to reintroduce one, so no re-filter is needed on this lane.
        var cached = peekResultCache.get(query)
        items = cloneItems(cached.items)
        hasMore = cached.hasMore
        if (fillCounts){
            // The fast paint cached these with empty rings; fetch the bodies now and refresh the entry so the
            // follow-up render (and any later optimistic paint) shows the real counts.
            await attachCheckboxCounts(items, false, priorityStart)
            cachePeek(query, items, hasMore)
        }
    } else {
        var response = await joplin.data.get(['search'], {
            query: query,
            fields: ['id', 'title', 'is_todo', 'todo_completed', 'parent_id', 'user_updated_time'],
            type: 'note',
            limit: 50,
            page: 1,
        })
        items = response.items || []
        hasMore = !!response.has_more
        // Drop excluded rows BEFORE the checkbox-body fetch (so an excluded note never costs a body GET) and
        // BEFORE the cache write (so the cache holds only kept rows). This is the authority - the server clauses
        // above are only an optimisation - and because both the rendered rows and the peek's header/footer
        // counts are computed from this returned set, every count reflects the filtered result too.
        items = filterExcluded(items, excluded.set)
        await attachCheckboxCounts(items, fast, priorityStart)
        cachePeek(query, items, hasMore)
    }
    return { items: items, hasMore: hasMore }
}

/** searchExcludedNotebooks *************************************************************************************************************************
 * The deep, last-resort tier below the peek. It runs the user's search text VERBATIM with NEITHER the exclusion boundary the peek applies: no server-  *
 * side "-notebook:" clauses AND no client-side id filter - so it reaches into the excluded notebooks the peek deliberately skips. It exists only to     *
 * answer explicit name-hunting ("where is my note called X?") when everything else came up empty, so the caller runs it in ONE narrow cascade only:     *
 * committed search text -> zero in-filter rows -> zero peek rows (searchOutsideFilters, exclusions respected). Because that peek came out empty, no KEPT *
 * notebook's note matched the text (the peek's clauses/filter only ever drop excluded content), so every hit this returns necessarily lives in an       *
 * excluded notebook - which is what lets the caller head the section "Results in excluded notebooks" without re-filtering.                              *
 *                                                                                                                                                       *
 * Like searchOutsideFilters this is a pure read that consults no optimistic overlay, fetches one page capped at 50 with has_more surfaced for the        *
 * "+more" footer, fills checkbox rings from cache (skipped under fast), and reuses a query-keyed cache (its own map, cleared alongside the others by     *
 * invalidateResultCaches) on the optimistic / fill re-renders so the fast-paint -> fill -> optimistic sequence of one refresh costs ONE deep search.     *
 ***************************************************************************************************************************************************/
export async function searchExcludedNotebooks(searchText, fast?, useCache?, opts?){
    // When nothing is excluded, the ordinary peek already searched the WHOLE vault (no clauses, no client
    // filter), so its coming out empty means there is genuinely nothing to find and this tier would only re-run
    // the identical search. Short-circuit to empty so the cascade's one extra search is spent ONLY when an
    // exclusion is actually hiding something. A pure setting read, and no cache entry is written (there is no
    // result to cache), so a later exclusion being switched on is honoured at once.
    var excludedIds = parseExcludedIds(await joplin.settings.value(EXCLUDED_NOTEBOOK_IDS_KEY))
    if (!excludedIds.length) return { items: [], hasMore: false }
    // Verbatim text, no exclusion clauses - the whole point is to see past the exclusion the peek honours.
    var query = String(searchText || "")
    var fillCounts = !!(opts && opts.fillCounts)
    var priorityStart = (opts && opts.priorityStart) || 0
    var items
    var hasMore
    if ((useCache || fillCounts) && excludedResultCache.has(query)){
        // Optimistic / fill re-render: reuse the deep search already run for this text this refresh.
        var cached = excludedResultCache.get(query)
        items = cloneItems(cached.items)
        hasMore = cached.hasMore
        if (fillCounts){
            await attachCheckboxCounts(items, false, priorityStart)
            cacheExcluded(query, items, hasMore)
        }
    } else {
        var response = await joplin.data.get(['search'], {
            query: query,
            fields: ['id', 'title', 'is_todo', 'todo_completed', 'parent_id', 'user_updated_time'],
            type: 'note',
            limit: 50,
            page: 1,
        })
        items = response.items || []
        hasMore = !!response.has_more
        // No filterExcluded here (unlike the peek): the excluded rows are exactly what this tier exists to surface.
        await attachCheckboxCounts(items, fast, priorityStart)
        cacheExcluded(query, items, hasMore)
    }
    return { items: items, hasMore: hasMore }
}

/** attachCheckboxCounts ****************************************************************************************************************************
 * Fills in checkboxDone/checkboxTotal for each item. The counts need the note bodies, which are by far the heaviest thing to transfer, so they are  *
 * cached per note and a body is only re-fetched when the note's updated time has changed. A refresh therefore usually fetches no bodies at all.     *
 * On a cold start over a large set, at most maxBodyFetchesPerRefresh bodies are fetched per refresh and the rest fill in on following refreshes,    *
 * so the panel appears quickly instead of stalling.                                                                                                 *
 *                                                                                                                                                  *
 * fast (mobile first-paint after a profile switch/create): skip the body fetches entirely and render each row from whatever is already cached (an    *
 * uncached row shows an empty ring). The ring is display-only, so a momentarily-empty ring is harmless, and this keeps the interactive switch off    *
 * the up-to-300 serial bridge round-trips a fresh result set would otherwise need. It writes NOTHING to the cache, so the per-note stamp invariant    *
 * (a cache entry always matches the body it was computed from) is preserved and the follow-up background refresh fetches the still-stale rows.        *
 ***************************************************************************************************************************************************/
var checkboxCounts = new Map()
const bodyFetchChunk = 20
const maxBodyFetchesPerRefresh = 300
// How many stale rings a refresh has left for a later one, over the session: rows past the per-refresh cap, and never-read rings of notes the note
// store's changed-only fill was not told to read. A render that saw this move left rows with rings it did not read, so the panel is not finished
// with that view yet: the periodic tick (timer.ts) takes that as a reason to render again, which is how the rest fill in "on following refreshes"
// once a tick no longer repaints an unchanged panel.
var deferredRingBodies = 0

export function ringBodiesDeferred(){
    return deferredRingBodies
}

/** The checkbox filters' scan (2.10) ***************************************************************************************************************
 * With a quick filter on the checkboxes inside an item released (panel.ts), the panel can only decide which rows to draw once it knows the counts  *
 * of EVERY candidate row - an unread row cannot be judged - so the reads are no longer the rings of the drawn rows but a scan of the whole         *
 * candidate set. The callers say so with opts.scan, and four things change for that render only: the per-refresh body cap of                       *
 * maxBodyFetchesPerRefresh is lifted and a time budget (checkboxScanPassMs) bounds the reads instead, the rows the drawing cap leaves out are no   *
 * longer skipped (the caller's skip callback answers the rows the narrowing drops instead, since the cap cannot be computed before the filter),    *
 * and the reads stop between chunks once opts.scanIsCurrent says a newer render has superseded this one (scanIsCurrent in panel.ts). The panel     *
 * paints after each pass and schedules the next one itself (continueCheckboxScan in panel.ts) while unread rows remain.                            *
 *                                                                                                                                                  *
 * checkboxScanPassMs is how long one pass goes on reading, in chunks of 20 like every other read, before its render paints: it reads until no row  *
 * is left, its render is superseded, or this long has passed since its first chunk - one chunk always, and no count ceiling. One budget is shared  *
 * by the to-dos and the Notes section of a render (opts.scanPass, one per render), so a render never waits on more than one budget of reads. It is *
 * a time rather than a count because the cost that has to be bounded is not the reading but the repaint that follows each pass: the status line's  *
 * count moves with every pass, so the equality guard never skips one, and at 20,000 notes the render and repaint of the whole panel cost 1.5 to 2  *
 * s a pass. The 20k perf run read 19,000 bodies once each in 20 passes of 1,000 and took 41 to 48 s, most of it those repaints; two seconds of     *
 * reads there is about 4,000 to 5,000 bodies, so the scan takes four or five passes. On mobile a repaint is a webview reload and a body read costs *
 * more over the bridge, and the same budget simply reads fewer bodies per pass, so the panel stays as responsive as on desktop.                    *
 *                                                                                                                                                  *
 * Without a released checkbox filter nothing here is asked: every caller passes no opts.scan, and the reads are byte-for-byte the ones above.      *
 ***************************************************************************************************************************************************/
const checkboxScanPassMs = 2000

/** checkboxFilterSearchPageFactor (2.10) ***********************************************************************************************************
 * How far the Notes section pages a SEARCH while a checkbox filter is released: at most this many times the pages it reads without one (ten for    *
 * its first 1,000 notes, so thirty). The filter has to come before the section's limit - "show the 1,000 most recent notes with open checkboxes",  *
 * not "the open-checkbox notes among the 1,000 most recent" - and an unread row cannot be judged, so the section reads candidates past its limit.  *
 * The store and the listing hand over every candidate cheaply; the search cannot, since Joplin re-runs the whole query for every page (see the     *
 * listing note above getTodos), so a criteria matching 20,000 notes must not page to its end. The walk stops sooner once more rows than the limit  *
 * are KNOWN to match - every refresh after the scan has read them - and a walk cut by the bound reports more notes, which "show more" reaches by   *
 * raising the limit, and with it the bound.                                                                                                        *
 ***************************************************************************************************************************************************/
const checkboxFilterSearchPageFactor = 3

/** knownCheckboxCounts / checkboxCategoryShown (2.10) **********************************************************************************************
 * The counts the ring cache holds for an item - read before, stale or not - or null when its body was never read. A stale entry is judged by what  *
 * it holds: it is re-read in the same pass (its stamp moved), and the next paint judges it again, so a row is never hidden in between.             *
 *                                                                                                                                                  *
 * The three categories are the ring's own: open (at least one unticked checkbox: a partly filled ring), done (checkboxes, all ticked: a full       *
 * ring), none (no checkbox: a plain disc). Every item is in exactly one, so with the three filters pressed nothing is filtered at all.             *
 ***************************************************************************************************************************************************/
export function knownCheckboxCounts(id){
    var known = checkboxCounts.get(id)
    return known ? known : null
}

export function checkboxCategoryShown(filters, counts){
    var total = Number(counts && counts.total) || 0
    var done = Number(counts && counts.done) || 0
    if (total === 0) return !!filters.noCheckboxes
    if (total - done > 0) return !!filters.openCheckboxes
    return !!filters.doneCheckboxes
}

/** readCheckboxCounts (2.10) ***********************************************************************************************************************
 * Reads one item's checkbox counts into the ring cache now, through the path every ring read takes - one body GET - unless they are known for the  *
 * version the record names (its user_updated_time). revealNote (panel.ts) asks it for the note it looks for while a checkbox filter is released, so *
 * that a row the scan has not reached yet is judged as the scan would judge it rather than taken for "not listed".                                 *
 ***************************************************************************************************************************************************/
export async function readCheckboxCounts(record){
    if (!record || !record.id) return
    await attachCheckboxCounts([{ id: record.id, user_updated_time: record.user_updated_time }], false, 0, null, undefined, 1)
}

// The body cap a read is under: none while a checkbox filter is released, whose pass is bounded by time instead (scanPassOf), the rings' cap
// otherwise.
function bodyFetchBudget(opts){
    return opts && opts.scan ? Infinity : maxBodyFetchesPerRefresh
}

// The scan pass a read belongs to (checkboxScanPassMs): { deadline }, one object per render, handed down by the panel through the view state so
// that both sections of a render share one budget; a scan without one (no caller does that today) gets a pass of its own. Null off the scan.
function scanPassOf(opts){
    if (!(opts && opts.scan)) return null
    return opts.scanPass && typeof opts.scanPass === "object" ? opts.scanPass : { deadline: 0 }
}

// A scan's check that its render is still the current one (scanIsCurrent in panel.ts): once it answers false the reads stop between chunks, since
// that render's paint will be discarded. Only a scan carries one; every other read runs to its cap as it always did.
function scanIsCurrent(opts){
    return opts && opts.scan && typeof opts.scanIsCurrent === "function" ? opts.scanIsCurrent : null
}

// The Notes section's skip list, given only by a render whose checkbox filters can show nothing (checkboxFilterShowsNothing in formats.ts): every
// row, so no body is read for a view that draws none. Otherwise none, as before 2.10.
function noteSkips(opts){
    return opts && typeof opts.undrawn === "function" ? opts.undrawn : undefined
}

// What a scan's Notes walk is keyed by besides its query: the three checkbox filters, since a search's walk stops by how many known rows pass them
// (knownShown in getNotes), so the same query under other filters is a different walk.
function scanKeySuffix(opts){
    if (!(opts && opts.scan)) return ""
    var filters = opts.scanFilters || {}
    return `|scan${filters.openCheckboxes ? 1 : 0}${filters.doneCheckboxes ? 1 : 0}${filters.noCheckboxes ? 1 : 0}`
}

/** viewportRank ************************************************************************************************************************************
 * Orders a row for the background body-fetch pass by its distance from the viewport: rows at or below the estimated first-visible row rank first     *
 * (nearest first), then the rows above it (nearest-above next). So when the per-refresh cap truncates a large set, the on-screen rings fill before    *
 * the off-screen ones, which fill on the following refreshes.                                                                                        *
 ***************************************************************************************************************************************************/
function viewportRank(idx, start, total){
    return idx >= start ? idx - start : total + (start - idx)
}

export async function attachCheckboxCounts(items, fast?, priorityStart?, changedOnly?: Set<string>, undrawn?: (items) => Set<string>, budget = maxBodyFetchesPerRefresh, isCurrent?: () => boolean, pass?: { deadline: number }){
    if (!fast){
        // The rows the panel's drawing cap leaves out of this render (2.7.1) have no ring on screen: none is read and none is owed (a render is
        // complete without them), and they take no place in the viewport index, which counts the drawn rows only - priorityStart is estimated from
        // the drawn list's scroll offset, so a capped group above the viewport must not push the index past the rows the user is looking at. Asked
        // only when some ring is stale or unread (with every ring cached nothing is read or owed either way, and the grouping is not paid for);
        // with nothing left out, every row keeps its position and this is the pass it always was.
        var skipped = undrawn && items.some(item => { var known = checkboxCounts.get(item.id); return !known || known.stamp !== item.user_updated_time }) ? undrawn(items) : null
        // Collect the rows whose body needs (re)fetching, keeping each row's position in the rendered
        // list so the fetch order can be biased toward the viewport.
        var staleEntries = []
        var drawnCount = 0
        items.forEach((item) => {
            if (skipped && skipped.has(item.id)) return
            var idx = drawnCount++
            var cached = checkboxCounts.get(item.id)
            // changedOnly (the note store's render of a drain, 2.7: the Set of ids the drain fetched): a ring never read is left for a later
            // refresh - counted as deferred, like the rows past the cap - unless the drain fetched its note; a ring read before is read again when
            // its note has changed since, as always.
            if (changedOnly && !cached && !changedOnly.has(item.id)) deferredRingBodies++
            else if (!cached || cached.stamp !== item.user_updated_time) staleEntries.push({ item: item, idx: idx })
        })
        // Viewport-first: when the caller passed the estimated first-visible row (from the host-held
        // scroll position), fetch the rows at/after it before the rows above it, so what the user is
        // looking at fills its rings first when the per-refresh body-fetch cap truncates a large set.
        if (priorityStart && priorityStart > 0 && staleEntries.length){
            var total = drawnCount
            staleEntries.sort((first, second) => viewportRank(first.idx, priorityStart, total) - viewportRank(second.idx, priorityStart, total))
        }
        var stale = staleEntries.slice(0, budget).map(entry => entry.item)
        deferredRingBodies += staleEntries.length - stale.length
        for (var index = 0; index < stale.length; index += bodyFetchChunk){
            // A scan whose render a newer one has superseded stops here, between chunks (2.10, scanIsCurrent): the rows left are the newer render's.
            if (isCurrent && !isCurrent()) break
            // A scan's pass reads for checkboxScanPassMs from its first chunk, whichever section that is in, and the rows left are the next pass's,
            // owed like the rows past a cap (2.10).
            if (pass){
                if (!pass.deadline) pass.deadline = Date.now() + checkboxScanPassMs
                else if (Date.now() >= pass.deadline){
                    deferredRingBodies += stale.length - index
                    break
                }
            }
            await Promise.all(stale.slice(index, index + bodyFetchChunk).map(async item => {
                try {
                    countData('bodies')
                    // With inline tags on (2.12) the read also asks whether the body is still encrypted, and the body goes to the inline-tag index
                    // as well (offerBody), so the index never reads this version of the note again. Off, the read is the one it always was.
                    var inline = isInlineTagsEnabled()
                    var note = await joplin.data.get(['notes', item.id], { fields: inline ? ['body', 'encryption_applied'] : ['body'] })
                    if (inline) offerBody(item.id, item.user_updated_time, note.body, !!Number(note.encryption_applied))
                    var counts = countCheckboxes(note.body)
                    checkboxCounts.set(item.id, { stamp: item.user_updated_time, done: counts.done, total: counts.total })
                } catch (error) {
                    checkboxCounts.set(item.id, { stamp: item.user_updated_time, done: 0, total: 0 })
                }
            }))
        }
    }
    for (var item of items){
        var counts = checkboxCounts.get(item.id)
        item.checkboxDone = counts ? counts.done : 0
        item.checkboxTotal = counts ? counts.total : 0
    }
}

/** recordCheckboxCounts (2.12) *********************************************************************************************************************
 * The other half of "one body, two readers": a body the inline-tag index read for itself (inlineTagIndex.ts) fills the ring cache too, under the   *
 * same stamp a ring read would have used (the note's user_updated_time as the store held it), so a render after the index's pass reads no body for *
 * a ring either. A body that is still encrypted is not handed here, so the ring keeps whatever its own read gives it.                              *
 ***************************************************************************************************************************************************/
export function recordCheckboxCounts(id, stamp, body){
    var counts = countCheckboxes(body)
    checkboxCounts.set(id, { stamp: stamp, done: counts.done, total: counts.total })
}

/** countCheckboxes *********************************************************************************************************************************
 * Counts the markdown checkboxes ("- [ ]" and "- [x]") in the given note body. The patterns are the same ones Joplin's own note list uses for its   *
 * checkbox completion chart, so the two always agree.                                                                                              *
 ***************************************************************************************************************************************************/
function countCheckboxes(body){
    var text = String(body || "")
    var unchecked = (text.match(/(^|\n)[ \t>]*- \[ \]/g) || []).length
    var checked = (text.match(/(^|\n)[ \t>]*- \[[xX]\]/g) || []).length
    return { done: checked, total: checked + unchecked }
}

/** getNotebookMap ***********************************************************************************************************************************
 * Returns a Map of notebook ID to { id, title, path }, where path is the notebook's full "Parent / Child" breadcrumb. Used to show which notebook    *
 * a to-do lives in and to build the notebook filter.                                                                                                *
 ***************************************************************************************************************************************************/
var notebookMapCache = { stamp: 0, map: null }
const notebookMapTTL = 20000

/** The generation of the notebook map and of the tag list (2.7 phase 4) ****************************************************************************
 * Both feed the panel's markup - the notebook pills, the notebook dropdown and the search field's autocomplete island - and neither leaves a row   *
 * in the change feed when it changes (phase 1: folders and tags write none). So the periodic tick, which no longer repaints a panel whose inputs   *
 * have not moved, has to be told when either did. A read that finds exactly what the previous read found leaves its generation alone; any          *
 * difference - a notebook renamed, moved, created or deleted, a tag created or renamed, even the same set in another order - moves it by one.      *
 ***************************************************************************************************************************************************/
var notebookMapSignature = null
var notebookMapGenerationCount = 0
var tagListSignature = null
var tagListGenerationCount = 0

export function notebookMapGeneration(){
    return notebookMapGenerationCount
}

export function tagListGeneration(){
    return tagListGenerationCount
}

/** invalidateNotebookMap ***************************************************************************************************************************
 * Drops the cached notebook map. Called after the panel itself creates, renames, moves or deletes a notebook, so the change shows immediately       *
 * rather than when the cache expires.                                                                                                              *
 ***************************************************************************************************************************************************/
export function invalidateNotebookMap(){
    notebookMapCache = { stamp: 0, map: null }
}

export async function getNotebookMap(){
    if (notebookMapCache.map && Date.now() - notebookMapCache.stamp < notebookMapTTL) return notebookMapCache.map
    var folders = new Map()
    let pageNum = 1;
    do {
        countData('folders')
        var response = await joplin.data.get(['folders'], {
            fields: ['id', 'title', 'parent_id'],
            page: pageNum++,
        })
        for (var folder of response.items) folders.set(folder.id, folder)
    } while (response.has_more)
    var notebooks = new Map()
    for (var [id, folder] of folders){
        var titles = [folder.title]
        var parent = folders.get(folder.parent_id)
        // The guard stops a corrupted parent chain from looping forever
        var guard = 0
        while (parent && guard++ < 32){
            titles.unshift(parent.title)
            parent = folders.get(parent.parent_id)
        }
        notebooks.set(id, { id: id, title: folder.title, path: titles.join(" / "), parentID: folder.parent_id || "" })
    }
    notebookMapCache = { stamp: Date.now(), map: notebooks }
    var signature = JSON.stringify(Array.from(folders.values()).map(folder => [folder.id, folder.title, folder.parent_id]))
    if (signature !== notebookMapSignature){
        notebookMapSignature = signature
        notebookMapGenerationCount++
    }
    return notebooks
}

/** getAllTags **************************************************************************************************************************************
 * Returns every tag as { id, title }, for the search field's tag: autocomplete. Paginated and TTL-cached the same way as the notebook map, so the    *
 * whole list is fetched at most once every few seconds no matter how often the panel re-renders. Joplin stores tag titles lowercased.               *
 ***************************************************************************************************************************************************/
var tagsCache = { stamp: 0, list: null }
const tagsTTL = 20000

/** invalidateTagsCache *****************************************************************************************************************************
 * Drops the cached tag list. Called after the panel itself creates a tag (the mobile setTags fallback) so the new tag shows in the search field's    *
 * tag: autocomplete immediately rather than when the cache expires.                                                                                 *
 ***************************************************************************************************************************************************/
export function invalidateTagsCache(){
    tagsCache = { stamp: 0, list: null }
}

export async function getAllTags(){
    if (tagsCache.list && Date.now() - tagsCache.stamp < tagsTTL) return tagsCache.list
    var tags = []
    let pageNum = 1;
    do {
        countData('tags')
        var response = await joplin.data.get(['tags'], {
            fields: ['id', 'title'],
            page: pageNum++,
        })
        tags = tags.concat(response.items)
    } while (response.has_more)
    tagsCache = { stamp: Date.now(), list: tags }
    var signature = JSON.stringify(tags.map(tag => [tag.id, tag.title]))
    if (signature !== tagListSignature){
        tagListSignature = signature
        tagListGenerationCount++
    }
    return tags
}

/** notebookWithDescendants *************************************************************************************************************************
 * The IDs of the given notebook and every notebook nested under it, so that filtering to a notebook includes its sub-notebooks                     *
 ***************************************************************************************************************************************************/
export function notebookWithDescendants(notebooks, folderID){
    var ids = new Set([folderID])
    // Notebooks point at their parents, so sweep until no new descendants turn up
    var addedNew = true
    while (addedNew){
        addedNew = false
        for (var notebook of notebooks.values()){
            if (!ids.has(notebook.id) && ids.has(notebook.parentID)){
                ids.add(notebook.id)
                addedNew = true
            }
        }
    }
    return ids
}

/** getTodoDues *************************************************************************************************************************************
 * The current due timestamp of each given to-do as { id, due } (due 0 when it has no alarm). The multi-select alarm plan needs every selected      *
 * to-do's own current due, fetched fresh at OK time, to shift each from its own schedule.                                                          *
 ***************************************************************************************************************************************************/
export async function getTodoDues(todoIDs){
    var result = []
    for (var todoID of todoIDs){
        countData('get')
        var note = await joplin.data.get(['notes', todoID], { fields: ['todo_due'] })
        result.push({ id: todoID, due: note.todo_due && note.todo_due > 0 ? note.todo_due : 0 })
    }
    return result
}

/** Cockpit's own writes and the note store *********************************************************************************************************
 * Every helper below that PUTs a note tells the note store (2.7) what it wrote, straight after the PUT: the store updates its record in the same   *
 * code path instead of waiting for the change feed, whose row lands after the save returns and which an immediate poll missed 8 times in 20 in     *
 * phase 1. The call also arms the store's follow-up poll, which brings the row - and whatever else the write moved - half a second later. A no-op  *
 * until the store has started. A write of a field the store does not hold (a body) leaves the record untouched but still arms the follow-up, which *
 * brings the write's new user_updated_time.                                                                                                        *
 ***************************************************************************************************************************************************/

/** setTodoDuesPerId ********************************************************************************************************************************
 * Writes a computed per-to-do due timestamp: applies [{ id, due }] entries, one PUT each (due 0 clears the alarm). This is how the multi-select     *
 * alarm plan lands its result, where different to-dos receive different due times.                                                                 *
 ***************************************************************************************************************************************************/
export async function setTodoDuesPerId(entries){
    for (var entry of entries){
        countData('put')
        await joplin.data.put(['notes', entry.id], null, { todo_due: entry.due })
        applyLocalWrite(entry.id, { todo_due: entry.due })
    }
}

/** setTodoDueDates *********************************************************************************************************************************
 * Sets the due date of each given to-do to the given local YYYY-MM-DD date, or removes the due date when the date is null. A to-do that already     *
 * had a due time keeps its time of day on the new date; one that had none becomes due at the given day start time.                                  *
 ***************************************************************************************************************************************************/
export async function setTodoDueDates(todoIDs, dateISO, dayStart){
    var parts = dateISO ? String(dateISO).split("-").map(Number) : null
    for (var todoID of todoIDs){
        var dueTimestamp = 0
        if (parts && parts.length === 3 && parts.every(part => Number.isFinite(part))){
            var target = new Date(parts[0], parts[1] - 1, parts[2])
            countData('get')
            var note = await joplin.data.get(['notes', todoID], { fields: ['todo_due'] })
            if (note.todo_due && note.todo_due > 0){
                var previous = new Date(note.todo_due)
                target.setHours(previous.getHours(), previous.getMinutes(), 0, 0)
            } else {
                target.setHours(dayStart.hours, dayStart.minutes, 0, 0)
            }
            dueTimestamp = target.getTime()
        }
        countData('put')
        await joplin.data.put(['notes', todoID], null, { todo_due: dueTimestamp })
        applyLocalWrite(todoID, { todo_due: dueTimestamp })
    }
}

/** openTodo ****************************************************************************************************************************************
 * Opens the todo with the given todo ID                                                                                                            *
 ***************************************************************************************************************************************************/
export async function openTodo(todoID){
    await joplin.commands.execute('openNote', todoID);
}

/** focusNewItemEditor ******************************************************************************************************************************
 * After Cockpit creates and opens a fresh note/to-do, put the cursor where Joplin's own "When creating a new note/to-do" setting says. A note      *
 * created through the data API is not provisional, so Joplin's own auto-focus (useFormNote's handleAutoFocus, which only runs for provisional       *
 * notes) never fires for it - which is exactly why the panel has to honour the setting itself. Joplin keeps two separate desktop-only settings,     *
 * newTodoFocus (default "title") and newNoteFocus (default "body"), each valued "title" or "body"; its editor focuses the title on "title" and the  *
 * body otherwise. This mirrors that: "title" runs focusElementNoteTitle, "body" runs focusElementNoteBody, and any other value (a hypothetical      *
 * "none") leaves the focus wherever the app placed it. Both the setting and the two focus commands are desktop-only, so on mobile the globalValue    *
 * read throws (guarded) and, even if a value came through, the command execute throws (guarded) - a silent no-op there, never a message box.        *
 ***************************************************************************************************************************************************/
export async function focusNewItemEditor(isTodo){
    var settingKey = isTodo ? 'newTodoFocus' : 'newNoteFocus'
    var focusValue
    try {
        focusValue = await joplin.settings.globalValue(settingKey)
    } catch (error) {
        // The setting is registered on desktop only; on mobile (or any app without it) there is nothing to honour.
        return
    }
    var command = focusValue === 'title' ? 'focusElementNoteTitle'
        : focusValue === 'body' ? 'focusElementNoteBody'
        : null
    // Anything that is neither "title" nor "body" (e.g. a future "none") means "do not move the focus", so leave it be.
    if (!command) return
    try {
        await joplin.commands.execute(command)
    } catch (error) {
        // The focus commands exist on desktop only; on mobile this is a guarded no-op rather than a "not available here" box.
        console.warn(`Cockpit: could not focus the new note (${command})`, error)
    }
}

/** getNoteContent **********************************************************************************************************************************
 * Gets the body of the note with the given noteID                                                                                                  *
 ***************************************************************************************************************************************************/
export async function getNoteContent(noteID){
    countData('get')
    return await joplin.data.get(['notes', noteID], { fields: ['id', 'title', 'body']})
}

/** setNoteContent **********************************************************************************************************************************
 * Sets the body of the note with the given noteID to the given note body                                                                           *
 ***************************************************************************************************************************************************/
export async function setNoteContent(noteID, noteBody){
    countData('put')
    await joplin.data.put(['notes', noteID], null, { body: noteBody})
    applyLocalWrite(noteID, { body: noteBody })
}

/** setTodoCompleted ********************************************************************************************************************************
 * Sets a to-do's completion to the given value with a single idempotent PUT: a millisecond timestamp when completed (Joplin's documented shape),     *
 * 0 when not. The caller already knows the state the user set (the checkbox posts it), so there is no read-modify-write - the old pre-GET both cost    *
 * a round-trip on every tick and wrote a boolean where a timestamp belongs. Being idempotent, a rapid double-tick is safe: the last call wins.        *
 ***************************************************************************************************************************************************/
export async function setTodoCompleted(todoID, completed){
    countData('put')
    await joplin.data.put(['notes', todoID], null, { todo_completed: completed });
    applyLocalWrite(todoID, { todo_completed: completed })
}
