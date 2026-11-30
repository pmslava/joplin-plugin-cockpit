/** README ******************************************************************************************************************************************
 * The host half of the two actions on an inline tag line in the panel (2.12, brief section 9): opening the note at the line, and setting the       *
 * line's box inside the note. The panel's message handlers call these two functions and act on what they answer - the repaint and the toast are    *
 * the panel's (panel.ts owns both); this file writes the note, keeps the index right and reports what happened.                                    *
 *                                                                                                                                                  *
 *   openInlineLine(noteId, n, text?)                -> { ok: true, via: 'editor' }                  the editor's cursor is on the line             *
 *                                                      { ok: true, via: 'open', reason? }           the note is open, without the jump             *
 *                                                      { ok: false, reason: 'failed' }              the note could not be opened                   *
 *   setInlineLineChecked(noteId, n, checked, text?) -> { ok: true, via: 'editor' }                  the open editor changed the box; Joplin saves  *
 *                                                      { ok: true, via: 'api', written, storePath }  the body was written (or already so)          *
 *                                                      { ok: false, reason: 'line-changed' }        nothing written: the line is not in the note   *
 *                                                      { ok: false, reason: 'failed' }              nothing written: a read or the write failed    *
 *                                                                                                                                                  *
 * `n` is the line's 0-based index into body.split('\n') as the index stored it; `text` is the line's display text, taken from the index when the   *
 * caller does not pass it. The text is what finds the line when it has moved (locate), and a line whose text is not known is never written.        *
 *                                                                                                                                                  *
 * WHY TWO ROUTES FOR THE TICK. A note open in the Markdown editor may hold typing Joplin has not saved yet; a body written through the data API    *
 * under it is either reloaded over that typing or, when the editor holds unsaved changes, silently overwritten by the editor's next save (Joplin's *
 * useFormNote skips the reload then). So on desktop, for the note open in the Markdown editor, the box is changed INSIDE the editor by the content *
 * script (one character, one transaction, undo kept) and Joplin saves it as any edit. Every other case - another note, the Rich Text editor,       *
 * mobile, an editor that does not answer in time - reads the body fresh and writes it back with exactly that one character changed.                *
 *                                                                                                                                                  *
 * WHY THE ANSWER IS AWAITED TWICE. Joplin's editor.execCommand hands the command's return value back to the plugin (read in the 3.6 sources:       *
 * CodeMirror 6's execCommand returns what the registered command returns, and CommandService.execute returns the runtime's result), and the        *
 * content script also posts { type: 'lineBoxSet', requestId, ok } as the brief asks, so the first of the two to arrive settles the tick. The       *
 * Rich Text editor's execCommand answers `true` without running anything, which is not an answer; that editor is not asked at all.                 *
 ***************************************************************************************************************************************************/

/** Imports ****************************************************************************************************************************************/
import joplin from "api"
import { countData } from "./instrument"
import { inlineIndex, noteBodyWritten, offerBody } from "./inlineTagIndex"
import { openTodo, setNoteContent } from "./joplin"
import { isMobile } from "./platform"
import { startOwnWrite } from "./timer"
const InlineTags = require("./inlineTags")

/** Variable Setup *********************************************************************************************************************************/
/** How long a tick waits for the open editor's answer before it writes through the data API instead (brief section 9). */
export const EDITOR_ANSWER_TIMEOUT_MS = 1500
/** The jump after an open: the spacing of the retries while no editor answers, and the whole budget. The content script itself waits up to 3 s
 * for the editor to hold the note, so the budget leaves room for one such wait and a retry. */
export const OPEN_RETRY_MS = 300
export const OPEN_BUDGET_MS = 6000
// The real timer functions, taken when the bundle loads. The harness swaps the globals inside the handlers it wraps, and a wait taken from the
// swapped ones would never fire there; in the app they are the same functions.
const realSetTimeout = globalThis.setTimeout.bind(globalThis)
const realClearTimeout = globalThis.clearTimeout.bind(globalThis)
// Set by setupInlineTagScripts once the editor content script is registered on desktop: without it, no editor can answer, so none is asked.
var editorRoute = false
// The ticks waiting for the editor's message, by request id.
var pendingTicks = new Map<string, (answer: any) => void>()
var requestCounter = 0

/** enableEditorRoute *******************************************************************************************************************************
 * Called once at startup by setupInlineTagScripts, after it registered the editor content script on desktop. Until then (the setting off at        *
 * startup, or mobile, where the jump and the editor tick are not built - brief decision 9) both actions use the data route and the plain open.     *
 ***************************************************************************************************************************************************/
export function enableEditorRoute(){
    editorRoute = true
}

/** receiveLineBoxAnswer ****************************************************************************************************************************
 * The editor script's message { type: 'lineBoxSet', requestId, ok, reason }, handed over by the script's onMessage handler: settles the tick that  *
 * waits for it. A late answer (the tick already timed out and went the data route) finds nothing waiting and is dropped.                           *
 ***************************************************************************************************************************************************/
export function receiveLineBoxAnswer(message: any){
    var settle = message && typeof message.requestId === "string" ? pendingTicks.get(message.requestId) : null
    if (!settle) return { ok: false }
    settle(message.reason ? { ok: !!message.ok, reason: String(message.reason) } : { ok: !!message.ok })
    return { ok: true }
}

/** openInlineLine **********************************************************************************************************************************
 * A click on an inline line (brief section 9, "Click"): the note is opened as a row click opens it, then, on desktop in the Markdown editor, the   *
 * content script puts the cursor at the start of the line, centred and flashed. Opening comes first and alone decides ok: the jump is a courtesy   *
 * that is skipped on mobile and in the Rich Text editor (decision 9). While no editor answers - none mounted yet, or one still showing the         *
 * previous note - the jump is asked again every OPEN_RETRY_MS until OPEN_BUDGET_MS; a line that is not in the note any more ends the retries at    *
 * once. `reason` on an open without the jump says why: 'no-editor-route', 'rich-text', 'line-changed', 'wrong-note', 'no-editor'.                  *
 ***************************************************************************************************************************************************/
export async function openInlineLine(noteId: string, n: number, text?: string){
    if (typeof noteId !== "string" || !noteId) return { ok: false, reason: "failed" }
    var line = lineNumber(n)
    var wanted = lineText(noteId, line, text)
    try {
        await openTodo(noteId)
    } catch (error) {
        console.warn("Cockpit: could not open the note of the inline line", error)
        return { ok: false, reason: "failed" }
    }
    if (!editorRoute || await isMobile()) return { ok: true, via: "open", reason: "no-editor-route" }
    if (!(await markdownEditorShown())) return { ok: true, via: "open", reason: "rich-text" }
    var deadline = Date.now() + OPEN_BUDGET_MS
    var last = null
    while (true){
        last = await runEditorCommand("cockpitShowLine", { noteId, line, text: wanted })
        if (last && last.ok) return { ok: true, via: "editor" }
        if (last && last.reason === "line-changed") return { ok: true, via: "open", reason: "line-changed" }
        if (Date.now() + OPEN_RETRY_MS >= deadline) break
        await delay(OPEN_RETRY_MS)
    }
    return { ok: true, via: "open", reason: last && last.reason ? last.reason : "no-editor" }
}

/** setInlineLineChecked ****************************************************************************************************************************
 * A tick on an inline line's box (brief section 9, "Tick"): SET the box to `checked`, never toggle it, so a repeated click is harmless.            *
 *                                                                                                                                                  *
 * 1. Desktop, the note open in the Markdown editor: the content script changes the one character in the editor and answers; the index's line is    *
 *    patched (patchBox) so the list shows the tick before the saved note comes back through the feed. When the editor answers that it holds the    *
 *    note but not the line, that is the answer: its text is newer than the saved body, so nothing is written over it, the note is re-read into     *
 *    the index and 'line-changed' goes back. No answer within EDITOR_ANSWER_TIMEOUT_MS, another note in the editor, or a failure there: step 2,    *
 *    once.                                                                                                                                         *
 * 2. The data route (tickThroughData).                                                                                                             *
 ***************************************************************************************************************************************************/
export async function setInlineLineChecked(noteId: string, n: number, checked: boolean, text?: string){
    if (typeof noteId !== "string" || !noteId) return { ok: false, reason: "failed" }
    var line = lineNumber(n)
    var wanted = lineText(noteId, line, text)
    if (wanted === null){
        // Neither the index nor the caller knows the line's text: the line cannot be told from its neighbours, so it is never written.
        await rereadIntoIndex(noteId)
        return { ok: false, reason: "line-changed" }
    }
    if (await noteInMarkdownEditor(noteId)){
        var answer = await tickInEditor(noteId, line, wanted, !!checked)
        if (answer && answer.ok){
            try {
                inlineIndex().patchBox(noteId, line, !!checked)
            } catch (error) {
                console.warn("Cockpit: could not patch the inline line in the index", error)
            }
            return { ok: true, via: "editor" }
        }
        if (answer && answer.reason === "line-changed"){
            await rereadIntoIndex(noteId)
            return { ok: false, reason: "line-changed" }
        }
    }
    return await tickThroughData(noteId, line, wanted, !!checked)
}

/** tickThroughData *********************************************************************************************************************************
 * Step 2 of the tick: the body is read fresh, the line found with locate (it may have moved), setBox gives it with its one box character           *
 * changed, and ONE bracketed PUT writes the body back - startOwnWrite before it, setNoteContent's applyLocalWrite with it, noteBodyWritten after   *
 * it, as the panel's own writes do (applyTodoChecked), so the index has the new box before the feed row arrives. The body written differs from     *
 * the body read in exactly one character.                                                                                                          *
 *                                                                                                                                                  *
 * Nothing is written when the line is not in the note any more (or has lost its box): the fresh body then goes into the index, so the list         *
 * stops drawing a line that is gone, and the answer is 'line-changed'. A line already in that state writes nothing either and answers ok with      *
 * written: false. `storePath` is startOwnWrite's answer: whether the panel repaints from the store (showOwnWrite) or as an off-store write does.   *
 ***************************************************************************************************************************************************/
async function tickThroughData(noteId: string, line: number, text: string, checked: boolean){
    var note = await readNote(noteId)
    if (!note) return { ok: false, reason: "failed" }
    var lines = note.body.split("\n")
    var at = InlineTags.locate(lines, line, text)
    var changed = at < 0 ? null : InlineTags.setBox(lines[at], checked)
    if (changed === null){
        offerFreshBody(noteId, note)
        return { ok: false, reason: "line-changed" }
    }
    if (changed === lines[at]){
        offerFreshBody(noteId, note)
        return { ok: true, via: "api", written: false, storePath: false }
    }
    lines[at] = changed
    var body = lines.join("\n")
    var storePath = false
    try {
        storePath = await startOwnWrite([noteId])
        await setNoteContent(noteId, body)
    } catch (error) {
        console.error("Cockpit: could not write the inline line's box into the note", error)
        return { ok: false, reason: "failed" }
    }
    noteBodyWritten(noteId, body)
    return { ok: true, via: "api", written: true, storePath }
}

/** tickInEditor ************************************************************************************************************************************
 * Step 1 of the tick: asks the editor script to set the box, and resolves with the first answer to arrive - the command's return value or the      *
 * script's lineBoxSet message - or with null after EDITOR_ANSWER_TIMEOUT_MS. Whatever comes later is dropped, so the data route runs at most once. *
 ***************************************************************************************************************************************************/
function tickInEditor(noteId: string, line: number, text: string, checked: boolean): Promise<any> {
    var requestId = `tick-${Date.now()}-${++requestCounter}`
    return new Promise((resolve) => {
        var settled = false
        var timer = null
        var settle = (answer: any) => {
            if (settled) return
            settled = true
            if (timer !== null) realClearTimeout(timer)
            pendingTicks.delete(requestId)
            resolve(answer)
        }
        timer = realSetTimeout(() => settle(null), EDITOR_ANSWER_TIMEOUT_MS)
        pendingTicks.set(requestId, settle)
        runEditorCommand("cockpitSetLineBox", { noteId, line, text, checked, requestId })
            .then((answer) => { if (answer) settle(answer) })
    })
}

/** runEditorCommand ********************************************************************************************************************************
 * One `editor.execCommand` of a Cockpit editor command. Resolves with the command's answer when it is one ({ ok: boolean }), and with null when    *
 * Joplin threw (no editor mounted yet) or handed back something else (the command not registered in this editor, the Rich Text editor's `true`).   *
 ***************************************************************************************************************************************************/
async function runEditorCommand(name: string, request: any){
    try {
        var answer = await joplin.commands.execute("editor.execCommand", { name, args: [request] })
        return answer && typeof answer === "object" && typeof answer.ok === "boolean" ? answer : null
    } catch (error) {
        return null
    }
}

/** noteInMarkdownEditor / markdownEditorShown ******************************************************************************************************
 * Whether a note is the one open in the desktop Markdown editor: the only note selected (a multi-selection shows no editor) and the Markdown       *
 * editor chosen (editor.codeView, true by default). Anything the app cannot answer reads as "no", which only means the data route.                 *
 ***************************************************************************************************************************************************/
async function noteInMarkdownEditor(noteId: string){
    if (!editorRoute || await isMobile()) return false
    try {
        var selected = await joplin.workspace.selectedNoteIds()
        if (!Array.isArray(selected) || selected.length !== 1 || selected[0] !== noteId) return false
    } catch (error) {
        return false
    }
    return await markdownEditorShown()
}

async function markdownEditorShown(){
    try {
        return (await joplin.settings.globalValue("editor.codeView")) !== false
    } catch (error) {
        return false
    }
}

/** lineText ****************************************************************************************************************************************
 * The display text that identifies line n of a note: the caller's, or the index's line stored at n, or null when neither knows it.                 *
 ***************************************************************************************************************************************************/
function lineText(noteId: string, line: number, text?: string): string | null {
    if (typeof text === "string") return text
    try {
        var stored = inlineIndex().linesOf(noteId).find((each: any) => each && each.n === line)
        return stored && typeof stored.text === "string" ? stored.text : null
    } catch (error) {
        return null
    }
}

// A line index from whatever the webview posted: a whole number, 0 for anything else.
function lineNumber(n: any): number {
    var line = Math.floor(Number(n))
    return Number.isFinite(line) && line >= 0 ? line : 0
}

/** readNote / rereadIntoIndex / offerFreshBody *****************************************************************************************************
 * The fresh read of a note for the data route, and the re-read after a line went missing. A note that cannot be read, has no body string, or is    *
 * still encrypted (its body is ciphertext) answers null: nothing can be located in it and nothing is written.                                      *
 ***************************************************************************************************************************************************/
async function readNote(noteId: string){
    try {
        countData("get")
        var note = await joplin.data.get(["notes", noteId], { fields: ["id", "body", "user_updated_time", "encryption_applied"] })
        if (!note || typeof note.body !== "string" || note.encryption_applied) return null
        return note
    } catch (error) {
        console.warn("Cockpit: could not read the note of the inline line", error)
        return null
    }
}

async function rereadIntoIndex(noteId: string){
    var note = await readNote(noteId)
    if (note) offerFreshBody(noteId, note)
}

function offerFreshBody(noteId: string, note: any){
    try {
        offerBody(noteId, note.user_updated_time, note.body)
    } catch (error) {
        console.warn("Cockpit: could not refresh the inline lines of the note", error)
    }
}

function delay(ms: number){
    return new Promise((resolve) => realSetTimeout(resolve, ms))
}
