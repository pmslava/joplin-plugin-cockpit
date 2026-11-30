/** README ******************************************************************************************************************************************
 * THE INLINE-TAG INDEX (2.12): which lines of which notes carry inline tags, kept in memory for the search, the list and the dropdown. The rules   *
 * (what a tag is, which lines are skipped) are the pure module src/core/inlineTags.js; this file is the DRIVER: which notes to read, when, how     *
 * many at once, what to keep between launches.                                                                                                     *
 *                                                                                                                                                  *
 * WHAT IT TOOK FROM TAG NAVIGATOR, AND WHAT NOT. Inline Tag Navigator, which the owner used before, decides cheaply what changed and reads only    *
 * those bodies, a few at a time, and re-parses one note after an edit; that is kept. It also re-reads every body not edited today on every pass,   *
 * holds up startup, saves nothing and reads bodies again for each search; none of that is. Here a body is read once per version of a note (its     *
 * user_updated_time, "the stamp"), parsed, and dropped: only the tagged lines stay.                                                                *
 *                                                                                                                                                  *
 * OFF MEANS OFF. With the setting off, startup costs one settings read and nothing else: no timer, no listener work (the store's news and a sync   *
 * return at the first line), no body read, no file access. Switched on at runtime the index starts (restore, then a pass); switched off, the pass  *
 * stops between two chunks, every timer is cleared and the index is emptied - the saved file stays where it is.                                    *
 *                                                                                                                                                  *
 * THE CANDIDATES are the note store's records outside the excluded notebooks (getExcludedNotebookIdSet in joplin.ts): a note is read when the      *
 * index holds no stamp for it, or another stamp. No walk of its own while the store serves. In a session the store is off for (no change feed, or  *
 * builds that kept failing), ONE walk of the listing with the store's own walker (walkNoteListing) at the first pass and after each completed      *
 * sync gives the ids, notebooks and stamps instead.                                                                                                *
 *                                                                                                                                                  *
 * THE PASS. Armed passDelayMs (2 s) after its trigger - the store ready at setup, a build or rebuild in the store's news, a completed sync, a      *
 * change of the excluded notebooks, a change of the patterns - and re-armed on every further trigger, so a burst is one pass. It reads bodies      *
 * passChunk (20, joplin.ts's bodyFetchChunk, the measured value) at a time in parallel, yields to the event loop between two chunks, never         *
 * overlaps itself (one pump does every read: a trigger during a pass is one more pass after it) and stops between chunks once the setting goes off *
 * or the patterns change. Each note is read under the stamp the store holds when its chunk is scheduled; a note whose stamp moves after that is    *
 * simply read once more when the feed brings the new stamp - nothing cleverer. A note whose body is still encrypted (encryption_applied) is left   *
 * unrecorded, and remembered in memory with its stamp (stillEncrypted): no pass reads it again while that stamp holds - a note whose master key    *
 * never arrives would otherwise be read on every pass, every sync, for good - until the store's news names it (its decryption rewrites the title,  *
 * so the record changes and the id is among the fetched ones) or the index starts again. A read that fails otherwise is left unrecorded, and the   *
 * next pass tries again; Not Found drops the note. A pass first drops what                                                                         *
 * is no longer a candidate: a note trashed, deleted, or now in an excluded notebook. Before the store is ready the pass waits for it (re-armed,    *
 * 4 s doubling to a minute), and the store's "built" news arms it in any case.                                                                     *
 *                                                                                                                                                  *
 * SINGLE NOTES between passes: the store's news (inlineIndexStoreNews, called from timer.ts's onStoreNews) hands over the ids its drains fetched   *
 * - those whose stamp moved are read at once, through the same pump and chunking, ahead of a running pass's next chunk - and the ids it removed,   *
 * which are dropped. A body Cockpit wrote itself arrives through noteBodyWritten, so the list is right before the feed's row.                      *
 *                                                                                                                                                  *
 * ONE BODY, TWO READERS. The rings read bodies too (attachCheckboxCounts in joplin.ts). A body they read is offered here (offerBody), and a body   *
 * read here fills their cache (recordCheckboxCounts in joplin.ts), so neither reads a version of a note the other has read.                        *
 *                                                                                                                                                  *
 * THE SAVED FILE, desktop only: <dataDir>/inlineTags.v1.json beside the note store's (noteStoreFile.ts), { format: 1, pluginVersion, clientId,     *
 * syntaxKey, notes: index.snapshot() }, written atomically 5 s after a change between passes and at the end of every pass that changed anything.   *
 * Restored when the index starts, before its first pass: another format, plugin version, client or syntax key refuses the whole file, an           *
 * unparsable one is removed, a malformed notes array is refused. A restored entry is kept only while its stamp equals the store's - checked at     *
 * once when the store is ready, else by the first pass, which then reads every other note. Mobile keeps no file and reads once per session.        *
 *                                                                                                                                                  *
 * REPAINTS. inlineIndexGeneration() joins the panel's redraw stamp in timer.ts while the setting is on, so the tick redraws once lines changed.    *
 * When the panel's current view draws inline data - which panel.ts tells through setInlineViewProbe(fn); without a probe the answer is "no" - a    *
 * change schedules a render through the store's render path (scheduleInlineIndexRender in timer.ts): after a batch of single notes, at most one    *
 * per progressRenderMs (2 s) while a pass runs, and one when it ends.                                                                              *
 *                                                                                                                                                  *
 * API                                                                                                                                              *
 *   setupInlineTagIndex()                  - startup, after the note store is restored and before the first paint.                                 *
 *   isInlineTagsEnabled()                  - the cached switch (no settings read).                                                                 *
 *   inlineSyntax()                         - the compiled syntax ({ tag, exclude, key, problems }); the default syntax while the switch is off.    *
 *   inlineIndex()                          - the createIndex() instance, one for the session.                                                      *
 *   inlineIndexGeneration()                - its generation: rises only when stored lines change.                                                  *
 *   inlineIndexPending()                   - candidates not read yet: 0 once a pass is complete, and while the switch is off.                      *
 *   offerBody(id, stamp, body, encrypted?) - a body read elsewhere, at that stamp: parsed and stored while the switch is on.                       *
 *   noteBodyWritten(id, body)              - a body Cockpit itself just wrote: parsed and stored at the note's known stamp, so the list is right   *
 *                                            before the change feed brings the new stamp (which then reads the note once more).                    *
 *   setInlineViewProbe(fn)                 - panel.ts's answer to "does the current view draw inline data" (fn() → boolean).                       *
 *   inlineIndexStoreNews(news)             - the note store's burst news, from timer.ts.                                                           *
 *   inlineIndexSyncCompleted()             - a completed sync, from timer.ts.                                                                      *
 *   subscribeInlineTagSettings(listener)   - listener(keys) runs after every change of one of the seven settings, once the switch and the syntax   *
 *                                            here are up to date; it returns a function that unsubscribes.                                         *
 *   notifyInlineTagSettingsChanged(keys)   - the settings handler's one call into the inline-tag modules.                                          *
 *                                                                                                                                                  *
 * Published on the plugin's global as CockpitInlineTagIndex (frozen), as the note store publishes CockpitNoteStore, so the harness can reach the   *
 * bundle's own instance: take it right after run(), before the next run replaces it. The handle also carries whenIdle() and whenSaved() (the       *
 * promises of the reads and of the write in progress) and stats().                                                                                 *
 ***************************************************************************************************************************************************/

/** Imports *****************************************************************************************************************************************/
import joplin from "api";
import { getInlineTagRegexSettings, inlineTagExcludeRegexSettingKey, inlineTagRegexSettingKey, inlineTagsSettingKey, isInlineTagsEnabledSetting } from "./settings"
import { EXCLUDED_NOTEBOOK_IDS_KEY } from "./exclusion"
import { getExcludedNotebookIdSet, recordCheckboxCounts } from "./joplin"
import { getModel as getStoreModel, isAvailable as isStoreAvailable, isReady as isStoreReady, walkNoteListing } from "./noteStore"
import { inlineTagsFileFormat, pluginVersion, readInlineTagsFile, storeFileAccess, writeInlineTagsFile } from "./noteStoreFile"
import { countData } from "./instrument"
import { scheduleInlineIndexRender } from "./timer"
const InlineTags = require("./inlineTags")

/** Timing and limits ******************************************************************************************************************************/
// How long after its trigger a pass starts: the store's own build delay, so the pass stays out of the burst of work around a startup or a sync.
const passDelayMs = 2000
// How many bodies are read at once: joplin.ts's bodyFetchChunk, the value the 2.10 scan measured.
const passChunk = 20
// The first look at a store that is not ready yet, and the longest wait between two looks. The store's build starts 2 s after the first paint, so the
// first look is after that; the store's "built" news arms the pass sooner in any case, and these looks are for a store that turns out to be off.
const storeWaitFirstMs = 2 * passDelayMs
const storeWaitMaxMs = 60000
// The save's debounce for changes between passes; a pass saves at its end.
const saveDelayMs = 5000
// At most one progress render this often while a pass runs under a view that draws inline data.
const progressRenderMs = 2000
// The yield between two chunks: setImmediate where the runtime has one (desktop's plugin window has Node's), which lets the event loop run without
// the clamp a nested setTimeout(0) gets in a browser (4 ms, a thousand times over at 20,000 notes); setTimeout(0) where it has not (mobile).
function yieldToEventLoop(){
    return new Promise(resolve => {
        var immediate = (globalThis as any).setImmediate
        if (typeof immediate === "function") immediate(resolve)
        else setTimeout(resolve, 0)
    })
}

/** Variable Setup **********************************************************************************************************************************/
// The switch as last read. False until setup has read it, so nothing before startup can fill the index.
var enabled = false
// The compiled patterns. The defaults until the switch is on: compiling needs no I/O, and a reader asking while off gets a usable syntax.
var syntax = InlineTags.compile({})
// The one index there is. Kept across a switch flip; emptied when the switch goes off or the syntax key changes.
var index = InlineTags.createIndex()
var listeners: Array<(keys: string[]) => any> = []
// Moves when the switch goes off and when the syntax changes: a pass or a read that began under another epoch stops, and keeps nothing it read.
var epoch = 0
// The pass's timer, and how long the next wait for a store that is not ready is.
var passTimer = null
var storeWait = storeWaitFirstMs
// The pump (the promise of the reads in progress), a pass asked for, and the single notes waiting (id -> true).
var pumping: Promise<any> = null
var passRequested = false
var queued = new Map()
// The pass in progress: whether one runs, and how many of its candidates are still to read.
var passRunning = false
var passRemaining = 0
// True from the start until a pass has completed: inlineIndexPending() then counts the candidates itself.
var passOwed = false
// The candidates of a session without the store (walkNoteListing): id -> { stamp, parent }; null until walked. walkWanted after a completed sync.
var walked = null
var walkWanted = false
// The excluded notebooks (and their descendants) as the last pass read them: single notes and offered bodies are judged by it without a read.
var excludedSet = new Set()
// Whether the settings listener for the excluded notebooks is registered (once a session, the first time the index starts).
var exclusionHooked = false
// panel.ts's answer to "does the current view draw inline data".
var viewProbe: () => boolean = null
var lastProgressRenderAt = 0
// The saved file: the access (null on mobile, or until the index starts), entries changed since the last save, the debounce, the latest write.
var fileAccess = null
var dirty = false
var saveTimer = null
var lastSave: Promise<any> = Promise.resolve()
var saveFailureLogged = false
// Restored entries whose stamps have not been held against the store's yet (the store was not ready at the restore).
var restoredUnchecked = false
// Notes whose body was still encrypted when read, with the stamp they had (id -> stamp): skipped by every pass while that stamp holds, and not
// counted as pending. Memory only, never in the saved file; emptied when the index starts or stops and when the syntax changes.
var stillEncrypted = new Map()
// Counts for the harness and a DevTools console.
var stats = { passes: 0, reads: 0, encrypted: 0, saves: 0, lastSaveBytes: 0, restore: null, walks: 0 }
// The candidate count inlineIndexPending() gives before the first pass, kept while neither the store nor the index moved.
var pendingEstimate = { key: "", value: 0 }
var changeSerial = 0

/** setupInlineTagIndex *****************************************************************************************************************************
 * Reads the switch, and only when it is on reads and compiles the two patterns and starts the index (restore, then the first pass, armed): with    *
 * inline tags off, startup costs this one settings read and nothing else. A failing read leaves the feature off for the session rather than        *
 * stopping the plugin.                                                                                                                             *
 ***************************************************************************************************************************************************/
export async function setupInlineTagIndex(){
    try {
        enabled = await isInlineTagsEnabledSetting()
        if (enabled) syntax = InlineTags.compile(await getInlineTagRegexSettings())
    } catch (error) {
        enabled = false
        console.warn("Cockpit: could not read the inline tag settings", error)
    }
    syntaxSetUp = true
    if (enabled) await startIndex()
}

/** isInlineSyntaxSetUp: whether setupInlineTagIndex has compiled the user's patterns yet. Until then inlineSyntax() is the default-compiled value,
 * and an editor script that mounts in that gap must not be handed it (inlineTagsScripts.ts answers from the settings instead). */
var syntaxSetUp = false
export function isInlineSyntaxSetUp(): boolean {
    return syntaxSetUp
}

/** isInlineTagsEnabled / inlineSyntax / inlineIndex / inlineIndexGeneration / inlineIndexPending ***************************************************
 * The state the search, the list and the editor read, without a settings read: the switch, the syntax, the index, its generation, and how many     *
 * candidates still wait to be read. Before the first pass has begun that last one is counted from the store's records against the index's stamps   *
 * (once per change of either), so a view that waits for the index says so from the start; during a pass it is what the pass has left.              *
 ***************************************************************************************************************************************************/
export function isInlineTagsEnabled(): boolean {
    return enabled
}

export function inlineSyntax(){
    return syntax
}

export function inlineIndex(){
    return index
}

export function inlineIndexGeneration(): number {
    return index.generation
}

export function inlineIndexPending(): number {
    if (!enabled) return 0
    if (passRunning) return passRemaining + queued.size
    if (!passOwed || !isStoreReady()) return queued.size
    var model = getStoreModel()
    var key = `${model.revision}|${changeSerial}|${excludedSet.size}`
    if (pendingEstimate.key !== key){
        var count = 0
        for (var record of model.snapshot()) if (!excludedSet.has(record.parent_id) && needsRead(record.id, record.user_updated_time)) count++
        pendingEstimate = { key: key, value: count }
    }
    return pendingEstimate.value
}

/** setInlineViewProbe ******************************************************************************************************************************
 * panel.ts hands over a function answering whether the panel's current view draws inline data (an inline filter typed, or the dated lines shown).  *
 * Only then does a change here schedule a render of its own; otherwise the generation in the redraw stamp lets the tick redraw. No probe: no       *
 * render.                                                                                                                                          *
 ***************************************************************************************************************************************************/
export function setInlineViewProbe(probe: () => boolean){
    viewProbe = typeof probe === "function" ? probe : null
}

function viewUsesInlineData(){
    if (!viewProbe) return false
    try {
        return !!viewProbe()
    } catch (error) {
        return false
    }
}

/** offerBody ***************************************************************************************************************************************
 * A note body somebody else read, at the given stamp (the note's user_updated_time): parsed and stored, so one body read serves both the rings and *
 * the index. Ignored while the switch is off - off means nothing is kept - and for a note in an excluded notebook. A body that is still encrypted  *
 * is not parsed; the note is remembered as one, as the index's own read would remember it, so no pass reads it again while its stamp holds.        *
 ***************************************************************************************************************************************************/
export function offerBody(id: string, stamp: number, body: string, encrypted?: boolean){
    if (!enabled || !id) return
    if (excludedSet.size && isExcluded(id)) return
    if (encrypted){
        stillEncrypted.set(id, stamp)
        changeSerial++
        return
    }
    record(id, stamp, InlineTags.parseBody(body, syntax))
    scheduleSave()
}

/** noteBodyWritten *********************************************************************************************************************************
 * A body Cockpit has just written itself (a tick in a line's box): the lines are replaced at once, under the stamp the index already held, so the  *
 * list is right before the change feed reports the write; the feed's new stamp then differs and the note is read once more, which is cheap and     *
 * leaves no doubt about what was saved.                                                                                                            *
 ***************************************************************************************************************************************************/
export function noteBodyWritten(id: string, body: string){
    if (!enabled || !id) return
    record(id, index.stampOf(id), InlineTags.parseBody(body, syntax))
    scheduleSave()
}

/** subscribeInlineTagSettings **********************************************************************************************************************
 * Lets the editor scripts and the panel hear of a change to the seven inline-tag settings without settings.ts knowing them. A listener runs after  *
 * the switch and the syntax here are already up to date, with the changed keys; the returned function unsubscribes it.                             *
 ***************************************************************************************************************************************************/
export function subscribeInlineTagSettings(listener: (keys: string[]) => any){
    if (typeof listener !== "function") return () => {}
    listeners.push(listener)
    return () => { listeners = listeners.filter(each => each !== listener) }
}

/** notifyInlineTagSettingsChanged ******************************************************************************************************************
 * The settings change handler's one call (settings.ts, onChange) when any of the seven inline-tag keys changed. The switch is read again; while it *
 * is on the patterns are read and compiled again when they changed or the switch has just come on, and a changed syntax key empties the index,     *
 * because lines found by the old patterns are no answer under the new ones. Switched off, the index is emptied: off keeps nothing. Then every      *
 * subscriber hears of it, each in its own try, so one failing listener cannot keep the change from the others or from the redraw that follows.     *
 * The driver follows the switch and the syntax (2.12): on starts the index (restore, then a pass), off stops it, and a new syntax key stops the    *
 * pass in progress and arms a new one, which reads every candidate again.                                                                          *
 ***************************************************************************************************************************************************/
export async function notifyInlineTagSettingsChanged(keys: string[]){
    var changed = Array.isArray(keys) ? keys : []
    var wasEnabled = enabled
    var keyBefore = syntax.key
    try {
        enabled = await isInlineTagsEnabledSetting()
        var patternsChanged = changed.includes(inlineTagRegexSettingKey) || changed.includes(inlineTagExcludeRegexSettingKey)
        if (enabled && (patternsChanged || !wasEnabled || changed.includes(inlineTagsSettingKey))){
            var next = InlineTags.compile(await getInlineTagRegexSettings())
            if (next.key !== syntax.key) index.clear()
            syntax = next
        }
    } catch (error) {
        enabled = false
        console.warn("Cockpit: could not read the inline tag settings", error)
    }
    if (!enabled) index.clear()
    if (!enabled && wasEnabled) stopIndex()
    else if (enabled && !wasEnabled) await startIndex()
    else if (enabled && syntax.key !== keyBefore) syntaxChanged()
    for (var listener of listeners.slice()){
        try {
            await listener(changed)
        } catch (error) {
            console.warn("Cockpit: an inline tag settings listener failed", error)
        }
    }
}

/** startIndex / stopIndex / syntaxChanged **********************************************************************************************************
 * The driver's three state changes. Starting registers the excluded-notebook listener (once a session), restores the saved file and arms the       *
 * first pass. Stopping moves the epoch, so a pass or a read in flight stops and keeps nothing, and clears every timer and queue; the index itself  *
 * is emptied by the caller. A new syntax moves the epoch the same way, and the pass it arms reads everything again - the index was emptied, and    *
 * so the file, written under the old key, is rewritten by that pass. All three forget the notes remembered as still encrypted, so each is read     *
 * once more: at a start, a key that has arrived since is found.                                                                                    *
 ***************************************************************************************************************************************************/
async function startIndex(){
    passOwed = true
    stillEncrypted.clear()
    storeWait = storeWaitFirstMs
    await hookExclusionChanges()
    await restoreSaved()
    if (isStoreReady()) schedulePass(passDelayMs)
    else waitForStore()
}

function stopIndex(){
    epoch++
    clearTimeout(passTimer)
    passTimer = null
    clearTimeout(saveTimer)
    saveTimer = null
    passRequested = false
    queued.clear()
    passRemaining = 0
    passOwed = false
    walked = null
    walkWanted = false
    restoredUnchecked = false
    stillEncrypted.clear()
    dirty = false
    changeSerial++
}

function syntaxChanged(){
    epoch++
    queued.clear()
    stillEncrypted.clear()
    passOwed = true
    restoredUnchecked = false
    dirty = true
    changeSerial++
    schedulePass(passDelayMs)
}

/** inlineIndexStoreNews ****************************************************************************************************************************
 * The note store's news of one burst (timer.ts's onStoreNews hands it on): the ids it removed are dropped; the ids it fetched are read at once     *
 * when the store's stamp differs from the index's (a note gone from the store, or now in an excluded notebook, is dropped instead); a build or a   *
 * rebuild arms a pass, since any note may have changed and none was fetched by id. Off, it returns at its first line.                              *
 ***************************************************************************************************************************************************/
export function inlineIndexStoreNews(news){
    if (!enabled || !news) return
    var generationBefore = index.generation
    if (news.removed) for (var removedId of news.removed) forget(String(removedId))
    if (news.fetched){
        var model = getStoreModel()
        for (var fetchedId of news.fetched){
            var id = String(fetchedId)
            var record = model.get(id)
            // News of a note remembered as still encrypted is the sign it may have been decrypted: it is read again, whatever its stamp.
            if (stillEncrypted.delete(id)) changeSerial++
            if (!record || excludedSet.has(record.parent_id)) forget(id)
            else if (index.stampOf(id) !== record.user_updated_time) queued.set(id, true)
        }
    }
    if (news.built || news.rebuilt) schedulePass(passDelayMs)
    if (index.generation !== generationBefore){
        scheduleSave()
        if (viewUsesInlineData()) scheduleInlineIndexRender()
    }
    if (queued.size) kick()
}

/** inlineIndexSyncCompleted ************************************************************************************************************************
 * A completed sync (timer.ts, after the store's drain): one more pass, which costs a comparison of stamps when the store's news has already        *
 * brought the notes the sync changed; in a session without the store it walks the listing again first, the only way it learns what the sync        *
 * brought.                                                                                                                                         *
 ***************************************************************************************************************************************************/
export function inlineIndexSyncCompleted(){
    if (!enabled) return
    if (!isStoreAvailable()) walkWanted = true
    schedulePass(passDelayMs)
}

/** hookExclusionChanges ****************************************************************************************************************************
 * A change of the excluded notebooks moves the candidates: a note in a newly excluded notebook is dropped, one in a notebook no longer excluded    *
 * is read. settings.ts's handler knows nothing of the index, so the index registers its own listener for the one key that holds the exclusion      *
 * (the ids; the visible names resolve into it) - once a session, the first time the index starts, never while the switch has always been off.      *
 ***************************************************************************************************************************************************/
async function hookExclusionChanges(){
    if (exclusionHooked) return
    exclusionHooked = true
    try {
        await joplin.settings.onChange(onSettingsChanged)
    } catch (error) {
        console.warn("Cockpit: could not listen for changes of the excluded notebooks", error)
    }
}

function onSettingsChanged(event){
    var keys = event && Array.isArray(event.keys) ? event.keys : []
    if (enabled && keys.includes(EXCLUDED_NOTEBOOK_IDS_KEY)) schedulePass(passDelayMs)
}

/** schedulePass / kick / pump **********************************************************************************************************************
 * The single-flight gate. A trigger arms the pass's timer, or moves it on when it is armed, so a burst of triggers is one pass; the timer asks for *
 * a pass and kicks the pump. The pump is the ONE place reads happen: it runs a pass when one is asked for and the single notes queued otherwise,   *
 * until nothing is left; a kick while it runs adds to its work and shares its promise.                                                             *
 ***************************************************************************************************************************************************/
function schedulePass(delay){
    if (!enabled) return
    clearTimeout(passTimer)
    // The callback returns the pump's promise so the harness can await the pass it fires; setTimeout ignores it.
    passTimer = setTimeout(() => {
        passTimer = null
        passRequested = true
        return kick()
    }, delay)
}

function kick(){
    if (!enabled) return Promise.resolve()
    if (!pumping) pumping = pump()
    return pumping
}

async function pump(){
    try {
        while (enabled && (passRequested || queued.size)){
            if (passRequested){
                passRequested = false
                await runPass()
            } else {
                await readQueued(epoch)
            }
        }
    } catch (error) {
        console.warn("Cockpit: the inline tag index stopped on an unexpected error", error)
    } finally {
        pumping = null
    }
}

/** runPass *****************************************************************************************************************************************
 * One pass (see THE PASS in the README): the candidates, the drop of what is no longer one, then every note whose stamp differs from the index's,  *
 * passChunk at a time, each chunk re-judged against the store's stamp of that moment - a note the rings or a single read have reached meanwhile is *
 * not read again. Queued single notes go before each chunk. At the end the file is saved, and the view repainted when it draws inline data.        *
 ***************************************************************************************************************************************************/
async function runPass(){
    var passEpoch = epoch
    var candidates = await passCandidates()
    if (!current(passEpoch)) return
    if (candidates === null){
        waitForStore()
        return
    }
    storeWait = storeWaitFirstMs
    if (!candidates) return
    prune(candidates)
    var list = []
    candidates.forEach((stamp, id) => { if (needsRead(id, stamp)) list.push(id) })
    stats.passes++
    passRunning = true
    passRemaining = list.length
    lastProgressRenderAt = Date.now()
    try {
        for (var at = 0; at < list.length; at += passChunk){
            if (!current(passEpoch)) break
            if (queued.size) await readQueued(passEpoch)
            var chunk = []
            for (var id of list.slice(at, at + passChunk)){
                var stamp = stampNow(id, candidates)
                if (stamp !== undefined && needsRead(id, stamp)) chunk.push({ id: id, stamp: stamp })
            }
            await Promise.all(chunk.map(note => readOne(note.id, note.stamp, passEpoch)))
            passRemaining = Math.max(0, list.length - at - passChunk)
            if (passRemaining > 0){
                progressRender()
                await yieldToEventLoop()
            }
        }
    } finally {
        passRunning = false
        passRemaining = 0
    }
    if (!current(passEpoch)) return
    passOwed = false
    saveNow()
    if (list.length && viewUsesInlineData()) scheduleInlineIndexRender()
}

// Whether a pass or a read that began under passEpoch may go on: the switch still on, and the syntax the same.
function current(passEpoch){
    return enabled && epoch === passEpoch
}

// A store not ready yet (still building, or stale after a failed poll): look again later, 4 s doubling to a minute. The store's "built" news arms the
// pass sooner, and a store that turns out to be off is walked instead.
function waitForStore(){
    schedulePass(storeWait)
    storeWait = Math.min(storeWait * 2, storeWaitMaxMs)
}

/** passCandidates **********************************************************************************************************************************
 * id -> stamp of every note outside the excluded notebooks: from the store's records when it is ready; null while it may still become ready (the   *
 * pass waits); from the listing walk when the store is off for the session - walked at the first pass and after each completed sync - or           *
 * undefined when that walk failed (nothing to do until the next sync). The excluded set is read here, once a pass, and kept for the single notes.  *
 ***************************************************************************************************************************************************/
async function passCandidates(){
    try {
        excludedSet = await getExcludedNotebookIdSet()
    } catch (error) {
        excludedSet = new Set()
    }
    var map = new Map()
    if (isStoreReady()){
        for (var record of getStoreModel().snapshot()) if (!excludedSet.has(record.parent_id)) map.set(record.id, record.user_updated_time)
        return map
    }
    if (isStoreAvailable()) return null
    if (!walked || walkWanted){
        walkWanted = false
        walked = await walkWithoutStore()
    }
    if (!walked) return undefined
    walked.forEach((note, id) => { if (!excludedSet.has(note.parent)) map.set(id, note.stamp) })
    return map
}

// The listing walk of a session without the store: every live note's id, notebook and stamp, through the store's own walker. Null when a page fails.
async function walkWithoutStore(){
    var notes = new Map()
    try {
        stats.walks++
        await walkNoteListing(items => {
            for (var item of items || []){
                if (!item || !item.id || Number(item.deleted_time) > 0 || Number(item.is_conflict)) continue
                notes.set(String(item.id), { stamp: Number(item.user_updated_time) || 0, parent: item.parent_id })
            }
        })
    } catch (error) {
        console.warn("Cockpit: could not list the notes for the inline tag index", error)
        return null
    }
    return notes
}

// The stamp a note is read under: the store's record now (a copy), or the walk's in a session without the store. Undefined for a note no longer there.
function stampNow(id, candidates?){
    if (isStoreAvailable()){
        var record = getStoreModel().get(id)
        return record ? record.user_updated_time : undefined
    }
    if (candidates && candidates.has(id)) return candidates.get(id)
    var walkedNote = walked ? walked.get(id) : null
    return walkedNote ? walkedNote.stamp : undefined
}

// Whether a note lives in an excluded notebook, as far as the store or the walk knows it.
function isExcluded(id){
    var parent
    if (isStoreAvailable()){
        var record = getStoreModel().get(id)
        parent = record ? record.parent_id : undefined
    } else if (walked && walked.has(id)) {
        parent = walked.get(id).parent
    }
    return parent !== undefined && excludedSet.has(parent)
}

/** prune *******************************************************************************************************************************************
 * Before a pass reads anything: every entry that is no longer a candidate - a note trashed or deleted while no news said so, one now in an         *
 * excluded notebook - is dropped. A restored entry not yet held against the store (see restoreSaved) is dropped too when its stamp differs: it is  *
 * no longer that note, and the pass reads the note again at once.                                                                                  *
 ***************************************************************************************************************************************************/
function prune(candidates){
    for (var entry of index.snapshot()){
        var id = entry[0]
        if (!candidates.has(id)) forget(id)
        else if (restoredUnchecked && entry[1] !== candidates.get(id)) forget(id)
    }
    restoredUnchecked = false
}

/** readQueued **************************************************************************************************************************************
 * The single notes the store's news queued, read in chunks like a pass, each under the store's stamp of that moment. Outside a pass a batch that   *
 * changed lines saves through the debounce and repaints a view that draws inline data; inside one the pass does both at its end.                   *
 ***************************************************************************************************************************************************/
async function readQueued(readEpoch){
    var ids = Array.from(queued.keys())
    queued.clear()
    var generationBefore = index.generation
    for (var at = 0; at < ids.length; at += passChunk){
        if (!current(readEpoch)) return
        var chunk = []
        for (var id of ids.slice(at, at + passChunk)){
            var stamp = stampNow(id)
            if (stamp !== undefined && index.stampOf(id) !== stamp) chunk.push({ id: id, stamp: stamp })
        }
        await Promise.all(chunk.map(note => readOne(note.id, note.stamp, readEpoch)))
    }
    if (passRunning || !current(readEpoch)) return
    scheduleSave()
    if (index.generation !== generationBefore && viewUsesInlineData()) scheduleInlineIndexRender()
}

/** readOne *****************************************************************************************************************************************
 * One body, read with whether it is still encrypted, parsed, and dropped: the lines go into the index under the stamp the read was scheduled with, *
 * and the checkbox counts into the rings' cache. Not recorded: a body still encrypted, a read that fails (both are read again by the next pass),   *
 * or anything that comes back after the switch went off or the syntax changed. Not Found drops the note.                                           *
 ***************************************************************************************************************************************************/
async function readOne(id, stamp, readEpoch){
    var note
    try {
        countData("bodies")
        note = await joplin.data.get(["notes", id], { fields: ["body", "encryption_applied"] })
    } catch (error) {
        if (current(readEpoch) && String((error && error.message) || error).indexOf("Not Found") >= 0) forget(id)
        return
    }
    if (!current(readEpoch)) return
    stats.reads++
    if (Number(note && note.encryption_applied)){
        stats.encrypted++
        stillEncrypted.set(id, stamp)
        changeSerial++
        return
    }
    var body = String((note && note.body) || "")
    record(id, stamp, InlineTags.parseBody(body, syntax))
    recordCheckboxCounts(id, stamp, body)
}

// Whether a candidate at this stamp is still to read: the index holds another stamp for it, and it is not a note remembered as still encrypted at
// that very stamp.
function needsRead(id, stamp){
    return index.stampOf(id) !== stamp && stillEncrypted.get(id) !== stamp
}

// Every write into the index goes through these two, so the save and the pending count know something moved.
function record(id, stamp, lines){
    stillEncrypted.delete(id)
    index.set(id, stamp, lines)
    dirty = true
    changeSerial++
}

function forget(id){
    queued.delete(id)
    stillEncrypted.delete(id)
    if (index.stampOf(id) === null && !index.linesOf(id).length) return
    index.drop(id)
    dirty = true
    changeSerial++
}

// While a pass runs under a view that draws inline data: one render every progressRenderMs at most, so its count of notes still to read moves.
function progressRender(){
    if (Date.now() - lastProgressRenderAt < progressRenderMs || !viewUsesInlineData()) return
    lastProgressRenderAt = Date.now()
    scheduleInlineIndexRender()
}

/** restoreSaved ************************************************************************************************************************************
 * The saved file, before the first pass (desktop only; see THE SAVED FILE in the README). The whole file is refused for another format, plugin     *
 * version, client or syntax key, or a notes array the index cannot take; an unparsable one is removed (noteStoreFile.ts). With the store ready,    *
 * each entry whose stamp differs from the store's - or whose note the store does not hold - is dropped at once; otherwise the first pass does it.  *
 ***************************************************************************************************************************************************/
async function restoreSaved(){
    fileAccess = await storeFileAccess()
    if (!fileAccess){
        stats.restore = { restored: false, reason: "no file system" }
        return
    }
    var read = await readInlineTagsFile(fileAccess, syntax.key)
    if (!read.content){
        stats.restore = { restored: false, reason: read.reason }
        return
    }
    if (!enabled) return
    if (!index.restore(read.content.notes)){
        stats.restore = { restored: false, reason: "malformed notes" }
        return
    }
    changeSerial++
    dirty = false
    restoredUnchecked = true
    var saved = read.content.notes.length
    if (isStoreReady()){
        var model = getStoreModel()
        for (var entry of read.content.notes){
            var record = model.get(entry[0])
            if (!record || record.user_updated_time !== entry[1]) forget(entry[0])
        }
        restoredUnchecked = false
    }
    stats.restore = { restored: true, reason: null, notes: saved, kept: index.snapshot().length }
}

/** saveNow / scheduleSave **************************************************************************************************************************
 * saveNow writes the index now, when there is a file to keep (desktop), something changed since the last save, and no pass is running (a pass      *
 * saves at its end). The JSON is taken synchronously, the write is queued and atomic (noteStoreFile.ts) and awaited by nobody; a failure is        *
 * logged once a session. scheduleSave arms the 5 s debounce for a change between passes: the first change arms it, the rest of the burst finds     *
 * it armed. The callback returns the write's promise, so the harness can await it.                                                                 *
 ***************************************************************************************************************************************************/
function saveNow(){
    clearTimeout(saveTimer)
    saveTimer = null
    if (!enabled || !fileAccess || !dirty || passRunning) return false
    dirty = false
    var text = JSON.stringify({
        format: inlineTagsFileFormat,
        pluginVersion: pluginVersion,
        clientId: fileAccess.clientId,
        syntaxKey: syntax.key,
        notes: index.snapshot(),
    })
    lastSave = writeInlineTagsFile(fileAccess, text).then(bytes => {
        stats.saves++
        stats.lastSaveBytes = bytes
    }, error => {
        if (saveFailureLogged) return
        saveFailureLogged = true
        console.warn("Cockpit: could not save the inline tag index, so the next launch reads the notes again", error)
    })
    return true
}

function scheduleSave(){
    if (!enabled || !fileAccess || !dirty || saveTimer || passRunning) return
    saveTimer = setTimeout(() => {
        saveTimer = null
        return saveNow() ? lastSave : Promise.resolve()
    }, saveDelayMs)
}

/** The inspection handle **************************************************************************************************************************/
// The reads in progress (the pump), the latest write, and the counts - for the harness, which awaits the first two before it looks.
function whenIdle(){
    return pumping || Promise.resolve()
}

function whenSaved(){
    return lastSave
}

function inlineIndexStats(){
    return JSON.parse(JSON.stringify(stats))
}

;(globalThis as any).CockpitInlineTagIndex = Object.freeze({
    isInlineTagsEnabled, inlineSyntax, inlineIndex, inlineIndexGeneration, inlineIndexPending, offerBody, noteBodyWritten,
    subscribeInlineTagSettings, notifyInlineTagSettingsChanged, setInlineViewProbe, whenIdle, whenSaved, stats: inlineIndexStats,
})
