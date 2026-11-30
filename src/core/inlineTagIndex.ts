/** README ******************************************************************************************************************************************
 * THE INLINE-TAG INDEX (2.12): which lines of which notes carry inline tags, kept in memory for the search, the list and the dropdown.             *
 *                                                                                                                                                  *
 * THIS FILE IS A SKELETON (the foundation commit of 2.12). It exports the whole surface of brief section 5 over ONE real index (createIndex() in   *
 * src/core/inlineTags.js), and it does no I/O at all: no body is read, no file is written, no timer or listener is armed. What it does:            *
 *   - setupInlineTagIndex() reads the switch (one settings read while it is off) and, when on, compiles the two patterns;                          *
 *   - offerBody() and noteBodyWritten() parse a body they are HANDED and store its lines, while the switch is on - so a harness check, or the      *
 *     search and list code of the parallel round, can fill the index without the driver;                                                           *
 *   - inlineIndexPending() answers 0, as nothing is ever waiting to be read here;                                                                  *
 *   - notifyInlineTagSettingsChanged() (called by the settings change handler in settings.ts) refreshes the switch and the syntax, empties the     *
 *     index when the switch goes off or the effective patterns change, and then calls every subscriber.                                            *
 * The Index agent replaces the skeleton with the driver of brief section 5 (the candidate walk over the note store, the chunked body reads, the    *
 * saved file, the redraw stamp) and keeps every exported name and signature below.                                                                 *
 *                                                                                                                                                  *
 * API                                                                                                                                              *
 *   setupInlineTagIndex()                  - startup, after the note store is restored and before the first paint.                                 *
 *   isInlineTagsEnabled()                  - the cached switch (no settings read).                                                                 *
 *   inlineSyntax()                         - the compiled syntax ({ tag, exclude, key, problems }); the default syntax while the switch is off.    *
 *   inlineIndex()                          - the createIndex() instance.                                                                           *
 *   inlineIndexGeneration()                - its generation: rises only when stored lines change.                                                  *
 *   inlineIndexPending()                   - candidates not read yet (always 0 in the skeleton).                                                   *
 *   offerBody(id, stamp, body)             - a body read elsewhere, at that stamp: parsed and stored while the switch is on.                       *
 *   noteBodyWritten(id, body)              - a body Cockpit itself just wrote: parsed and stored at the note's known stamp, so the list is right   *
 *                                            before the change feed brings the new stamp (which then reads the note once more).                    *
 *   subscribeInlineTagSettings(listener)   - listener(keys) runs after every change of one of the seven settings, once the switch and the syntax   *
 *                                            here are up to date; it returns a function that unsubscribes.                                         *
 *   notifyInlineTagSettingsChanged(keys)   - the settings handler's one call into the inline-tag modules.                                          *
 *                                                                                                                                                  *
 * Published on the plugin's global as CockpitInlineTagIndex (frozen), as the note store publishes CockpitNoteStore, so the harness can reach the   *
 * bundle's own instance: take it right after run(), before the next run replaces it.                                                               *
 ***************************************************************************************************************************************************/

/** Imports *****************************************************************************************************************************************/
import { getInlineTagRegexSettings, inlineTagExcludeRegexSettingKey, inlineTagRegexSettingKey, inlineTagsSettingKey, isInlineTagsEnabledSetting } from "./settings"
const InlineTags = require("./inlineTags")

/** Variable Setup **********************************************************************************************************************************/
// The switch as last read. False until setup has read it, so nothing before startup can fill the index.
var enabled = false
// The compiled patterns. The defaults until the switch is on: compiling needs no I/O, and a reader asking while off gets a usable syntax.
var syntax = InlineTags.compile({})
// The one index there is. Kept across a switch flip; emptied when the switch goes off or the syntax key changes.
var index = InlineTags.createIndex()
var listeners: Array<(keys: string[]) => any> = []

/** setupInlineTagIndex *****************************************************************************************************************************
 * Reads the switch, and only when it is on reads and compiles the two patterns: with inline tags off, startup costs this one settings read and     *
 * nothing else. A failing read leaves the feature off for the session rather than stopping the plugin.                                             *
 ***************************************************************************************************************************************************/
export async function setupInlineTagIndex(){
    try {
        enabled = await isInlineTagsEnabledSetting()
        if (enabled) syntax = InlineTags.compile(await getInlineTagRegexSettings())
    } catch (error) {
        enabled = false
        console.warn("Cockpit: could not read the inline tag settings", error)
    }
}

/** isInlineTagsEnabled / inlineSyntax / inlineIndex / inlineIndexGeneration / inlineIndexPending ***************************************************
 * The state the search, the list and the editor read, without a settings read: the switch, the syntax, the index, its generation, and how many     *
 * candidates still wait to be read (none, in the skeleton).                                                                                        *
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
    return 0
}

/** offerBody ***************************************************************************************************************************************
 * A note body somebody else read, at the given stamp (the note's user_updated_time): parsed and stored, so one body read serves both the rings and *
 * the index. Ignored while the switch is off - off means nothing is kept.                                                                          *
 ***************************************************************************************************************************************************/
export function offerBody(id: string, stamp: number, body: string){
    if (!enabled || !id) return
    index.set(id, stamp, InlineTags.parseBody(body, syntax))
}

/** noteBodyWritten *********************************************************************************************************************************
 * A body Cockpit has just written itself (a tick in a line's box): the lines are replaced at once, under the stamp the index already held, so the  *
 * list is right before the change feed reports the write; the feed's new stamp then differs and the note is read once more, which is cheap and     *
 * leaves no doubt about what was saved.                                                                                                            *
 ***************************************************************************************************************************************************/
export function noteBodyWritten(id: string, body: string){
    if (!enabled || !id) return
    index.set(id, index.stampOf(id), InlineTags.parseBody(body, syntax))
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
 ***************************************************************************************************************************************************/
export async function notifyInlineTagSettingsChanged(keys: string[]){
    var changed = Array.isArray(keys) ? keys : []
    var wasEnabled = enabled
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
    for (var listener of listeners.slice()){
        try {
            await listener(changed)
        } catch (error) {
            console.warn("Cockpit: an inline tag settings listener failed", error)
        }
    }
}

;(globalThis as any).CockpitInlineTagIndex = Object.freeze({
    isInlineTagsEnabled, inlineSyntax, inlineIndex, inlineIndexGeneration, inlineIndexPending, offerBody, noteBodyWritten,
    subscribeInlineTagSettings, notifyInlineTagSettingsChanged,
})
