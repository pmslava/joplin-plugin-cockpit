/** README ******************************************************************************************************************************************
 * Inline tags in the Markdown editor (2.12, brief section 10): the tags written inside note lines - +AB, //2026-11-30, @Atendee, #Project - are    *
 * drawn as chips while the note is edited, by the very rules the index, the search and the panel use (src/core/inlineTags.js, bundled here), and   *
 * the two editor halves of the panel's line actions live here: putting the cursor on a line (cockpitShowLine) and setting a line's box inside the  *
 * open note (cockpitSetLineBox).                                                                                                                   *
 *                                                                                                                                                  *
 * WHAT IS HIGHLIGHTED, and why it agrees with the index: the tag and exclude patterns are the very sources the host's compile() accepted, a line   *
 * is read only up to SCAN_LIMIT characters as parseBody reads it, the exclude pattern is tested on the LOWERCASED tag as parseBody does, and a tag *
 * inside code (fenced, indented, inline), an HTML comment or the front matter is left plain. The editor knows those contexts from its own syntax   *
 * tree (Lezer's FencedCode, CodeBlock, InlineCode, Comment, CommentBlock, and Joplin's FrontMatter nodes), which is what Inline Tag Navigator does *
 * too and what keeps a keystroke from re-reading the note.                                                                                         *
 *                                                                                                                                                  *
 * WHAT IT COSTS: decorations are made for the visible ranges only (CodeMirror's MatchDecorator), rebuilt when the document or its syntax tree      *
 * changes - typing the third backtick of a fence turns every line below into code - and otherwise patched as the view scrolls. Nothing at all runs *
 * under CodeMirror 5 (the legacy editor), and every entry point is wrapped so that a failure here leaves the editor working, only without chips.   *
 *                                                                                                                                                  *
 * THE SETTINGS come from the host: the script asks once per editor mount ({ type: 'settings' }) and again when the host runs the command           *
 * cockpitInlineTagsRefresh after one of the inline-tag settings changed, so a new colour or pattern reaches an open editor without a restart. The  *
 * chip stylesheet is cssFor()'s, written into ONE <style id="cockpit-inline-tags"> of the editor's own document, so a note opened in its own       *
 * window gets it too.                                                                                                                              *
 *                                                                                                                                                  *
 * THE EDITOR OUTLIVES NOTE SWITCHES: plugin() runs once per editor mount, not once per note, so the open note's id is always read from Joplin's    *
 * noteIdFacet at the moment it matters (as src/contentScripts/titleBar.ts does), and a view whose DOM is detached (a destroyed editor after a      *
 * Markdown -> Rich Text -> Markdown round trip) stands aside.                                                                                      *
 *                                                                                                                                                  *
 * Inline Tag Navigator (Copyright (c) 2024 Alon Diament, MIT License) is the model: its MatchDecorator plugin, its NonEmptyRegExp guard and its    *
 * syntax-tree code check are ported below with that notice in their banners.                                                                       *
 ***************************************************************************************************************************************************/

/** Local typings ***********************************************************************************************************************************
 * Cockpit's bundled api/types.ts predates the CodeMirror 6 editor typings, and Cockpit has no @codemirror dependency: the packages are reached     *
 * with require() at runtime (webpack leaves those calls alone, see webpack.config.js) and are typed `any` here. These shapes describe exactly what *
 * this script uses of Joplin's CodeMirrorControl.                                                                                                  *
 ***************************************************************************************************************************************************/
interface InlineTagsEditorContext {
    postMessage: (message: any) => Promise<any>
}
interface InlineTagsEditorControl {
    cm6?: any
    editor?: any
    joplinExtensions?: { noteIdFacet?: any }
    addExtension?: (extension: any) => void
    registerCommand?: (name: string, command: (...args: any[]) => any) => void
}

/** Imports ****************************************************************************************************************************************/
const InlineTags = require("../core/inlineTags")

/** Variable Setup *********************************************************************************************************************************/
/** The one style element per document. Its id is the brief's, so a second editor in the same window rewrites the same element. */
const STYLE_ELEMENT_ID = "cockpit-inline-tags"
/** The line flashed after a jump: visible on any theme, faded out by CSS in about a second, so it never reads as a selection. The fade is an
 * animation, not a timer: nothing is dispatched to end it (see flashExtension). */
const FLASH_CSS = "@keyframes cockpit-itag-flash{from{background-color:rgba(255, 196, 0, 0.35);}to{background-color:transparent;}}"
    + ".cockpit-itag-flash{animation:cockpit-itag-flash 1.2s ease-out forwards;}"
/** A chip split by another plugin's mark that sits OUTSIDE it (only a mark of the same lowest precedence can be, see highlighter): CodeMirror
 * then draws the chip as two spans, one of them inside the other plugin's span. These rules find exactly that shape - a chip span next to a
 * foreign span whose first (or last) element is a chip span - and take the padding and the rounded corners off the two inner edges, so the
 * pieces read as one box. (CSS cannot see text nodes: a foreign mark ending exactly at one chip with another chip one space after it would
 * also lose the inner corners there; that needs two plugins' marks to meet at a chip's edge, and it costs a corner, never a gap.) */
const CHIP_SPLIT_CSS = ".cm-editor .cockpit-itag:has(+ span:not(.cockpit-itag) > .cockpit-itag:first-child),"
    + ".cm-editor span:not(.cockpit-itag):has(+ .cockpit-itag) > .cockpit-itag:last-child"
    + "{border-top-right-radius:0;border-bottom-right-radius:0;padding-right:0;}"
    + ".cm-editor .cockpit-itag + span:not(.cockpit-itag) > .cockpit-itag:first-child,"
    + ".cm-editor span:not(.cockpit-itag):has(> .cockpit-itag:last-child) + .cockpit-itag"
    + "{border-top-left-radius:0;border-bottom-left-radius:0;padding-left:0;}"
/** How long cockpitShowLine waits for the editor to hold the note the host just opened, how long cockpitSetLineBox waits (inside the host's 1.5 s),
 * and how often both look. */
const NOTE_WAIT_MS = 3000
const TICK_WAIT_MS = 1000
const NOTE_POLL_MS = 100
/** How long after a jump a restore of the note's old scroll position by Joplin is answered (see keepAfterRestore). */
const RESTORE_WINDOW_MS = 1500
/** The settings request is asked at most this often, this far apart, when nothing answers it (see refresh in mount). */
const SETTINGS_TRIES = 5
const SETTINGS_RETRY_MS = 400
/** How many jump request ids an editor remembers (see showLineOnce). */
const SHOWS_KEPT = 20
const KINDS = ["hash", "at", "plus", "slash", "other"]

/** NonEmptyRegExp **********************************************************************************************************************************
 * Ported from Inline Tag Navigator, Copyright (c) 2024 Alon Diament, MIT License (src/cm6tagStyle.ts, NonEmptyRegExp). MatchDecorator loops on     *
 * `while (m = re.exec(text))` without moving lastIndex itself, so a user pattern that can match the empty string would spin that loop and freeze   *
 * the editor on every keystroke. Stepping lastIndex past an empty match here makes the loop end for any pattern; compile() has already refused the *
 * patterns that could backtrack without end.                                                                                                       *
 ***************************************************************************************************************************************************/
class NonEmptyRegExp extends RegExp {
    exec(text: string): RegExpExecArray | null {
        var match = super.exec(text)
        while (match && match[0].length === 0){
            if (match.index >= text.length) return null
            this.lastIndex = match.index + 1
            match = super.exec(text)
        }
        return match
    }
}

/** isSkippedContext ********************************************************************************************************************************
 * Ported from Inline Tag Navigator, Copyright (c) 2024 Alon Diament, MIT License (src/cm6tagStyle.ts, inCodeContext), widened by the 2.12 rules.   *
 * A tag at this position is text, not a tag, when any node around it is code (every code node of Joplin's Markdown parser has "Code" in its name:  *
 * FencedCode, CodeBlock for the indented form, InlineCode, CodeText, CodeMark, CodeInfo), an HTML comment (Comment, CommentBlock) or the front     *
 * matter (Joplin's FrontMatter, FrontMatterContent, FrontMatterMarker). Matching on the name survives parser version changes.                      *
 ***************************************************************************************************************************************************/
function isSkippedContext(cmLanguage: any, state: any, position: number): boolean {
    var node = cmLanguage.syntaxTree(state).resolveInner(position, 1)
    while (node){
        var name = String(node.name || "")
        if (name.indexOf("Code") >= 0 || name.indexOf("Comment") >= 0 || name.indexOf("FrontMatter") >= 0) return true
        node = node.parent
    }
    return false
}

/** highlighter *************************************************************************************************************************************
 * Ported from Inline Tag Navigator, Copyright (c) 2024 Alon Diament, MIT License (src/cm6tagStyle.ts, markerPlugin and tagPlugin). The view plugin *
 * that paints one chip per kept tag in the visible ranges. The match is the tag (the default pattern has no surrounding whitespace in it, and      *
 * parseBody keeps the whole match as the tag, so the editor paints exactly what the index stores); its kind is kindOf() of the match. An empty     *
 * syntax (the switch went off after startup, or the engine cannot run the pattern) paints nothing.                                                 *
 *                                                                                                                                                  *
 * The decorations are rebuilt rather than patched whenever the document or the syntax tree changed, since a code context can span lines and        *
 * MatchDecorator's patch path rescans only the changed line; otherwise updateDeco keeps them right across scrolling.                               *
 ***************************************************************************************************************************************************/
function highlighter(cmView: any, cmState: any, cmLanguage: any, syntax: any){
    if (!syntax || !syntax.tag) return []
    var marks: any = {}
    for (var kind of KINDS) marks[kind] = cmView.Decoration.mark({ class: "cockpit-itag cockpit-itag--" + kind })
    var decorator = new cmView.MatchDecorator({
        regexp: new NonEmptyRegExp(syntax.tag.source, syntax.tag.flags.indexOf("g") >= 0 ? syntax.tag.flags : syntax.tag.flags + "g"),
        decorate: (add, from, _to, match, view) => {
            try {
                var label = match[0]
                if (!label) return
                // parseBody reads only the first SCAN_LIMIT characters of a line, and drops a tag that runs into that edge: so does the editor.
                var line = view.state.doc.lineAt(from)
                if (line.length > InlineTags.SCAN_LIMIT && from - line.from + label.length >= InlineTags.SCAN_LIMIT) return
                if (syntax.exclude && syntax.exclude.test(label.toLowerCase())) return
                if (isSkippedContext(cmLanguage, view.state, from)) return
                add(from, from + label.length, marks[InlineTags.kindOf(label)] || marks["other"])
            } catch (error) {
                // One tag left plain is the whole cost of a failure here.
            }
        },
    })
    // Prec.lowest: CodeMirror draws a mark from a LOWER-precedence source outside the marks of higher ones (RangeSet.spans ranks the sets in
    // facet order, highest precedence first, and the content builder wraps the text in the active marks in rank order, the first innermost:
    // wrapMarks in @codemirror/view, read in Joplin 3.6's bundle). So at the lowest precedence the chip wraps another plugin's mark on a word
    // inside the tag (Harper's lint underline on "CE" in +CE) instead of being cut in two around it, and the chip stays ONE element.
    return cmState.Prec.lowest(cmView.ViewPlugin.fromClass(class {
        decorations: any
        constructor(view: any){
            try {
                this.decorations = decorator.createDeco(view)
            } catch (error) {
                this.decorations = cmView.Decoration.none
            }
        }
        update(update: any){
            try {
                if (update.docChanged || cmLanguage.syntaxTree(update.startState) !== cmLanguage.syntaxTree(update.state)){
                    this.decorations = decorator.createDeco(update.view)
                } else {
                    this.decorations = decorator.updateDeco(update, this.decorations)
                }
            } catch (error) {
                this.decorations = cmView.Decoration.none
            }
        }
    }, { decorations: (value: any) => value.decorations }))
}

/** flashExtension **********************************************************************************************************************************
 * The line decoration a jump shows: one StateEffect carrying a line start (or null) and one StateField holding the decoration. Its look fades      *
 * by CSS (FLASH_CSS), and the decoration itself goes with the user's next move or edit, inside that transaction: nothing of Cockpit's is           *
 * dispatched after the jump, so nothing redraws or re-measures the editor on a timer. It lives outside the settings compartment, so a refresh      *
 * never drops it.                                                                                                                                  *
 ***************************************************************************************************************************************************/
function flashExtension(cmView: any, cmState: any){
    var effect = cmState.StateEffect.define()
    var lineMark = cmView.Decoration.line({ class: "cockpit-itag-flash" })
    var field = cmState.StateField.define({
        create: () => cmView.Decoration.none,
        update: (value: any, transaction: any) => {
            // Gone with the user's next move or edit, carried by that transaction: no dispatch of Cockpit's own ends the flash.
            var next = transaction.selection || transaction.docChanged ? cmView.Decoration.none : value
            for (var each of transaction.effects){
                if (each.is(effect)) next = each.value === null ? cmView.Decoration.none : cmView.Decoration.set([lineMark.range(each.value)])
            }
            return next
        },
        provide: (self: any) => cmView.EditorView.decorations.from(self),
    })
    return { effect, field }
}

/** applyStyle **************************************************************************************************************************************
 * Writes the chip stylesheet (cssFor's text, from the host) and the flash rule into the editor document's one style element, replacing what was    *
 * there. The document is the editor's own: a note opened in its own window is a separate document sharing this script's JS context.                *
 ***************************************************************************************************************************************************/
function applyStyle(view: any, css: string){
    var doc = (view.dom && view.dom.ownerDocument) || document
    var element = doc.getElementById(STYLE_ELEMENT_ID)
    if (!element){
        element = doc.createElement("style")
        element.id = STYLE_ELEMENT_ID
        doc.head.appendChild(element)
    }
    element.textContent = String(css || "") + CHIP_SPLIT_CSS + FLASH_CSS
}

/** boxLine / jumpLine ******************************************************************************************************************************
 * Which line of the editor's text a request means. A tick may write only a line the index would keep: boxLine is locateBoxLine - with the list's   *
 * twin position (request.rank of request.count lines alike, drawn at request.lines) a line drawn alone wherever it moved and twins only while they *
 * sit where the list drew them, without it line n when it is one, else the ONE such line, else -1 - so a twin inside a code block, a guess between *
 * identical tasks, a twin that moved or a line that only took over the number is never ticked. A jump loses nothing when it lands on a twin, so    *
 * jumpLine tries the same first and then locate (the nearest line that reads the same); without a text from the host it takes the line number      *
 * while it exists. -1 means nothing is done.                                                                                                       *
 ***************************************************************************************************************************************************/
function boxLine(view: any, syntax: any, request: any): number {
    if (!syntax || typeof request.text !== "string") return -1
    return InlineTags.locateBoxLine(view.state.doc.toString(), syntax, request.line, request.text, twinOf(request))
}

// The twin position a request carries (rank, count and the drawn line numbers), or undefined when it carries none.
function twinOf(request: any){
    return request.rank === undefined || request.rank === null ? undefined : { rank: request.rank, count: request.count, lines: request.lines }
}

function jumpLine(view: any, syntax: any, request: any): number {
    var lines = view.state.doc.toJSON()
    var line = Math.floor(Number(request.line))
    if (typeof request.text !== "string") return Number.isFinite(line) && line >= 0 && line < lines.length ? line : -1
    var strict = syntax ? InlineTags.locateBoxLine(lines.join("\n"), syntax, line, request.text, twinOf(request)) : -1
    return strict >= 0 ? strict : InlineTags.locate(lines, Number.isFinite(line) ? line : 0, request.text)
}

/** acceptedSyntax **********************************************************************************************************************************
 * The syntax from the host's answer. The host sends the pattern sources compile() ACCEPTED (inlineSyntax() in the plugin), so they are built as    *
 * they are, without a second safety probe here: a probe is timed, and a slow moment in the editor could make it refuse a pattern the host took, or *
 * the reverse, and the editor would then paint other tags than the index holds. A source that does not build (no lookbehind in an old engine)      *
 * gives no tags, as compile() would; null means the host has no tag pattern.                                                                       *
 ***************************************************************************************************************************************************/
function acceptedSyntax(answer: any){
    var build = (source: any, flags: string) => {
        if (typeof source !== "string" || source === "") return null
        try {
            return new RegExp(source, flags)
        } catch (error) {
            return null
        }
    }
    var tag = build(answer.regex, "g")
    if (!tag) return null
    return { tag, exclude: build(answer.exclude, ""), key: "", problems: [] }
}

/** The plugin entry point: Joplin calls the default export with the context, then calls plugin() once per editor MOUNT. */
export default (context: InlineTagsEditorContext) => ({
    plugin: (editorControl: InlineTagsEditorControl) => {
        try {
            mount(context, editorControl)
        } catch (error) {
            console.warn("Cockpit: the inline tag highlighting could not start in this editor", error)
        }
    },
})

/** mount *******************************************************************************************************************************************
 * One editor mount: the extensions, the three commands, and the first settings request. CodeMirror 5 has no cm6 member and gets nothing at all.    *
 *                                                                                                                                                  *
 * The settings arrive over postMessage, so the highlighter goes into a Compartment that starts empty and is reconfigured when the answer lands;    *
 * the refresh command asks again and reconfigures the same compartment. An answer that arrives after the editor was destroyed is dropped.          *
 ***************************************************************************************************************************************************/
function mount(context: InlineTagsEditorContext, editorControl: InlineTagsEditorControl){
    if (!editorControl || !editorControl.cm6 || !editorControl.editor) return
    if (typeof editorControl.addExtension !== "function" || typeof editorControl.registerCommand !== "function") return
    var view = editorControl.editor
    var cmView = require("@codemirror/view")
    var cmState = require("@codemirror/state")
    var cmLanguage = require("@codemirror/language")
    var compartment = new cmState.Compartment()
    var flash = flashExtension(cmView, cmState)
    var noteIdFacet = editorControl.joplinExtensions ? editorControl.joplinExtensions.noteIdFacet : null
    var noteIdOf = (state: any) => {
        if (!noteIdFacet || !state) return ""
        try {
            var id = state.facet(noteIdFacet)
            return typeof id === "string" ? id : ""
        } catch (error) {
            return ""
        }
    }
    // Joplin can name the next note before its text is there: the editor takes the selected note's id at once and the body once the note has
    // loaded, so for a moment the id is the new note's and the text the old one's (seen in the e2e run: the jump looked for the line in the
    // previous note). An id that changed without the text changing marks the body as still to come, until the next change of the text.
    var bodyPending = false
    var watchNoteSwitch = cmView.EditorView.updateListener.of((update: any) => {
        try {
            if (noteIdOf(update.startState) !== noteIdOf(update.state)) bodyPending = !update.docChanged
            else if (update.docChanged) bodyPending = false
        } catch (error) {
            bodyPending = false
        }
    })
    editorControl.addExtension([compartment.of([]), flash.field, watchNoteSwitch])

    var connected = () => !!(view.dom && view.dom.isConnected)
    // The note this editor holds, text included: its id once the text has followed the id, "" while it has not.
    var currentNoteId = () => bodyPending ? "" : noteIdOf(view.state)

    // The syntax of the last settings answer: the decorations', and the one a tick looks its line up with (null until it came, or while off).
    var currentSyntax = null
    var syntaxNow = () => currentSyntax
    var applySettings = (answer: any) => {
        if (!connected()) return
        var on = !!(answer && answer.enabled)
        var syntax = on ? acceptedSyntax(answer) : null
        currentSyntax = syntax
        applyStyle(view, on ? answer.css : "")
        view.dispatch({ effects: compartment.reconfigure(highlighter(cmView, cmState, cmLanguage, syntax)) })
    }
    // The settings request, asked again a few times when nothing answers: the plugin registers its handler right after this script, so an
    // editor that mounts in between gets no answer the first time (Joplin answers a message with no handler with undefined).
    var refresh = (tries = SETTINGS_TRIES) => Promise.resolve(context.postMessage({ type: "settings" }))
        .then((answer: any) => {
            if (!answer || typeof answer.enabled !== "boolean"){
                if (tries > 1 && connected()) setTimeout(() => refresh(tries - 1), SETTINGS_RETRY_MS)
                return
            }
            try {
                applySettings(answer)
            } catch (error) {
                console.warn("Cockpit: the inline tag settings could not be applied to the editor", error)
            }
        })
        .catch((error: any) => console.warn("Cockpit: the inline tag settings could not be read", error))
    // The jumps this editor has acted on or is waiting to act on, by request id: one click is one jump, however often its request arrives.
    var shows = new Map<string, Promise<any>>()

    editorControl.registerCommand("cockpitInlineTagsRefresh", () => {
        refresh()
        return { ok: true }
    })
    editorControl.registerCommand("cockpitShowLine", (request: any) => showLineOnce(context, shows, request,
        () => showLine(view, cmView, flash, connected, currentNoteId, syntaxNow, request)))
    editorControl.registerCommand("cockpitSetLineBox", (request: any) => setLineBox(context, view, connected, currentNoteId, syntaxNow, request))
    refresh()
}

/** keepAfterRestore ********************************************************************************************************************************
 * Joplin restores a note's last scroll position when the note has rendered (useMessageHandler, 'noteRenderComplete' -> scrollTo the saved          *
 * percent). With the editor alone that happens before the jump; beside the viewer it comes when the viewer has rendered, after the jump, and       *
 * takes the line away again (seen in the e2e spec's split layout). So for RESTORE_WINDOW_MS after the jump one scroll listener waits: the first    *
 * scroll that leaves the jumped-to line off screen while the cursor is still on it - someone else's scroll, never the jump's own, which keeps      *
 * the line in view - gets ONE more scrollIntoView, and the listener goes. It does not answer its own scroll, it never repeats, and a move of       *
 * the cursor or the end of the window ends it without a dispatch.                                                                                  *
 ***************************************************************************************************************************************************/
function keepAfterRestore(view: any, cmView: any, start: number){
    var scroller = view.scrollDOM
    if (!scroller || typeof scroller.addEventListener !== "function") return
    var done = false
    var stop = () => {
        if (done) return
        done = true
        scroller.removeEventListener("scroll", onScroll)
    }
    var onScroll = () => {
        try {
            if (done) return
            if (!view.dom.isConnected || view.state.selection.main.head !== start){
                stop()
                return
            }
            var box = scroller.getBoundingClientRect()
            var at = view.coordsAtPos(start)
            if (at && at.bottom > box.top && at.top < box.bottom) return
            stop()
            view.dispatch({ effects: cmView.EditorView.scrollIntoView(start, { y: "center" }) })
        } catch (error) {
            stop()
        }
    }
    scroller.addEventListener("scroll", onScroll, { passive: true })
    setTimeout(stop, RESTORE_WINDOW_MS)
}

/** showLineOnce ************************************************************************************************************************************
 * One jump per request id. The host sends the same request id until an answer has reached it, by the command's return value or by the posted       *
 * { type: 'lineShown', requestId, ok, reason } message; a request that arrives again - acted on already, or still waiting for the note - gets      *
 * the first one's answer and moves nothing. The answer is posted once, when the jump has been decided. A request without an id (an older host)     *
 * is acted on as before. The map keeps the last SHOWS_KEPT ids, so it cannot grow over a session.                                                  *
 ***************************************************************************************************************************************************/
function showLineOnce(context: InlineTagsEditorContext, shows: Map<string, Promise<any>>, request: any, act: () => Promise<any>): Promise<any> {
    var requestId = request && typeof request === "object" && typeof request.requestId === "string" ? request.requestId : ""
    if (!requestId) return act()
    var known = shows.get(requestId)
    if (known) return known
    var answered = act().then((answer: any) => {
        Promise.resolve(context.postMessage(Object.assign({ type: "lineShown", requestId }, answer)))
            .catch((error: any) => console.warn("Cockpit: the inline tag jump could not be reported to the plugin", error))
        return answer
    })
    shows.set(requestId, answered)
    while (shows.size > SHOWS_KEPT) shows.delete(shows.keys().next().value)
    return answered
}

/** showLine ****************************************************************************************************************************************
 * The command behind a click on an inline line in the panel (brief section 9, "Click"): the host has just opened the note, so this waits - its own *
 * short retry, NOTE_WAIT_MS at most, never a fixed sleep - until the editor holds that note, its text included (see bodyPending in mount), finds   *
 * the line with jumpLine, puts the cursor at its start, scrolls it to the middle and flashes it, in ONE transaction. The cursor is collapsed: the  *
 * text is never selected, so a stray key cannot replace the line.                                                                                  *
 *                                                                                                                                                  *
 * ONE SCROLL, AND NOTHING AFTER IT. The owner's report (2.12 build, a 206,000-character note, editor-only layout, markup rendered in the editor):  *
 * the note kept jumping after the jump. Not reproduced in Joplin 3.6.14 with his editor settings, a generated note of that shape and his editor    *
 * plugins (the scroller settles at once; e2e/inline-tags-editor.spec.ts keeps that measurement). What this command did after its jump on a         *
 * timer is gone all the same: the unconditional second scrollIntoView 400 ms later and the dispatch that cleared the flash at one second. The      *
 * jump is one transaction (cursor, scroll, flash); only when Joplin's own scroll restore takes the line off screen right after it does             *
 * keepAfterRestore bring it back, once. Landing near the line on a long note and settling is the aim.                                              *
 *                                                                                                                                                  *
 * Answers { ok: true }, or { ok: false, reason } with 'wrong-note' (the editor never held the note in time), 'line-changed' (the line is not in    *
 * the note any more) or 'failed'; any answer ends the host's asking.                                                                               *
 ***************************************************************************************************************************************************/
function showLine(view: any, cmView: any, flash: any, connected: () => boolean, currentNoteId: () => string, syntaxNow: () => any,
    request: any): Promise<any> {
    var wanted = request && typeof request === "object" ? request : {}
    var noteId = String(wanted.noteId || "")
    var started = Date.now()
    return new Promise((resolve) => {
        var attempt = () => {
            try {
                if (!connected()) return resolve({ ok: false, reason: "wrong-note" })
                if (!noteId || currentNoteId() !== noteId){
                    if (Date.now() - started >= NOTE_WAIT_MS) return resolve({ ok: false, reason: "wrong-note" })
                    return setTimeout(attempt, NOTE_POLL_MS)
                }
                var index = jumpLine(view, syntaxNow(), wanted)
                if (index < 0) return resolve({ ok: false, reason: "line-changed" })
                var start = view.state.doc.line(index + 1).from
                view.dispatch({
                    selection: { anchor: start },
                    effects: [cmView.EditorView.scrollIntoView(start, { y: "center" }), flash.effect.of(start)],
                })
                view.focus()
                keepAfterRestore(view, cmView, start)
                resolve({ ok: true })
            } catch (error) {
                console.warn("Cockpit: could not show the inline tag line", error)
                resolve({ ok: false, reason: "failed" })
            }
        }
        attempt()
    })
}

/** setLineBox **************************************************************************************************************************************
 * The command behind a tick in the panel while the note is open in this editor (brief section 9, "Tick", step 1). It SETS the box to the state     *
 * asked for - never toggles - so a repeated click is harmless: the line is found with boxLine (it may have moved), setBox gives the line with the  *
 * one box character changed, and exactly that one character is replaced in a transaction. Undo works, the user's unsaved typing elsewhere in the   *
 * note is untouched, the selection is mapped through the change, and Joplin saves the note as for any edit. A line already in that state is left   *
 * as it is and answered ok.                                                                                                                        *
 *                                                                                                                                                  *
 * The host asks only while the note is the selected one, but the editor may still be loading its text (bodyPending in mount): the script waits     *
 * up to TICK_WAIT_MS for it, inside the host's own 1.5 s, and never writes into a text that is not the note's.                                     *
 *                                                                                                                                                  *
 * The answer goes back twice: as the command's return value and as a message { type: 'lineBoxSet', requestId, ok, reason }, which the host awaits  *
 * whichever way Joplin hands values back. Reasons: 'wrong-note' (this editor does not hold the note), 'line-changed' (the line, or its box, is     *
 * gone from the text this editor holds), 'failed'.                                                                                                 *
 ***************************************************************************************************************************************************/
function setLineBox(context: InlineTagsEditorContext, view: any, connected: () => boolean, currentNoteId: () => string, syntaxNow: () => any,
    request: any): Promise<any> {
    var wanted = request && typeof request === "object" ? request : {}
    var answer = (ok: boolean, reason?: string) => {
        var result = reason ? { ok, reason } : { ok }
        Promise.resolve(context.postMessage(Object.assign({ type: "lineBoxSet", requestId: wanted.requestId }, result)))
            .catch((error: any) => console.warn("Cockpit: the inline tag tick could not be reported to the plugin", error))
        return result
    }
    var noteId = String(wanted.noteId || "")
    var started = Date.now()
    return new Promise((resolve) => {
        var attempt = () => {
            try {
                if (!connected() || !noteId) return resolve(answer(false, "wrong-note"))
                // The text not there yet, or no settings yet to read it with: wait, then leave the tick to the data route.
                if (currentNoteId() !== noteId || !syntaxNow()){
                    if (Date.now() - started >= TICK_WAIT_MS) return resolve(answer(false, "wrong-note"))
                    return setTimeout(attempt, NOTE_POLL_MS)
                }
                resolve(changeBox(view, syntaxNow(), wanted, answer))
            } catch (error) {
                console.warn("Cockpit: could not set the inline tag line's box", error)
                resolve(answer(false, "failed"))
            }
        }
        attempt()
    })
}

// The change itself, once the editor holds the note: boxLine, setBox, one character in one transaction.
function changeBox(view: any, syntax: any, wanted: any, answer: (ok: boolean, reason?: string) => any){
    try {
        if (typeof wanted.text !== "string") return answer(false, "line-changed")
        var lines = view.state.doc.toJSON()
        var index = boxLine(view, syntax, wanted)
        if (index < 0) return answer(false, "line-changed")
        var before = lines[index]
        var after = InlineTags.setBox(before, !!wanted.checked)
        if (after === null) return answer(false, "line-changed")
        if (after !== before){
            var at = 0
            while (at < before.length && before.charAt(at) === after.charAt(at)) at++
            var start = view.state.doc.line(index + 1).from
            view.dispatch({ changes: { from: start + at, to: start + at + 1, insert: after.charAt(at) } })
        }
        return answer(true)
    } catch (error) {
        console.warn("Cockpit: could not set the inline tag line's box", error)
        return answer(false, "failed")
    }
}
