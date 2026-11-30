/** README ******************************************************************************************************************************************
 * Inline tags in the note viewer (2.12, brief section 10): a markdown-it content script that draws the tags written inside note lines as chips in  *
 * the rendered note, by the rules every other part of Cockpit uses (src/core/inlineTags.js, bundled here): the same compiled pattern, the          *
 * exclude pattern on the lowercased tag, and nothing inside code or a comment. Code blocks, the front matter and HTML comments never reach a       *
 * text token in markdown-it at all; inline code and math are their own tokens; text inside a <code>, <pre>, <kbd> or <samp> container is left      *
 * alone as well.                                                                                                                                   *
 *                                                                                                                                                  *
 * THE RICH TEXT GATE. Joplin's Rich Text editor renders a note through this very renderer, plugins included, and writes the note back by turning   *
 * the edited HTML into Markdown. A chip that travelled that road would end up in the note. The renderer hands every plugin its render options, and *
 * the Rich Text editor (TinyMCE.tsx) always asks with `bodyOnly: true`, as does everything else that turns rendered HTML back into Markdown (a     *
 * paste as Markdown, a drop of note links), while the viewer never does: so a render with bodyOnly gets nothing from this script, neither a        *
 * span nor a style. Joplin's HTML-to-Markdown converter would also drop a classed <span> to its text and remove a <style>, which is the second     *
 * line of defence; the e2e spec proves the round trip (a note opened in the Rich Text editor, changed and saved, holds neither).                   *
 *                                                                                                                                                  *
 * THE SETTINGS are read through pluginOptions.settingValue, which on desktop answers synchronously from Joplin's live settings (Setting.value of   *
 * the plugin's key), and markdown-it plugins are loaded afresh for every render, so a changed colour applies to the next render of a note. Joplin  *
 * caches a rendered note by its text and options, so a note already rendered keeps its old colours until it changes or is opened again. Should     *
 * an app answer with a promise instead, the last value it resolved is used and the defaults until then. The switch is read too: with Inline tags   *
 * turned off after startup (the script cannot be unregistered until Joplin restarts) nothing is drawn.                                             *
 *                                                                                                                                                  *
 * THE STYLESHEET is cssFor's text in ONE html_block <style> token per render, added only when the render drew at least one chip - inline rather    *
 * than a CSS asset because the colours are settings, as Inline Tag Navigator does it (Copyright (c) 2024 Alon Diament, MIT License; its            *
 * tagMarkdownItPlugin.ts and styleInjector.ts are the model for the rule and the style token).                                                     *
 ***************************************************************************************************************************************************/

/** Imports ****************************************************************************************************************************************/
const InlineTags = require("../core/inlineTags")

/** Variable Setup *********************************************************************************************************************************/
/** The plugin's setting keys this script reads: the switch, the two patterns and the four colour pairs (settings.ts registers them). */
const SETTING_KEYS = {
    enabled: "inlineTags",
    tagRegex: "inlineTagRegex",
    excludeRegex: "inlineTagExcludeRegex",
    hash: "inlineTagColorHash",
    at: "inlineTagColorAt",
    plus: "inlineTagColorPlus",
    slash: "inlineTagColorSlash",
}
/** Text inside these containers is code or keyboard input, not prose, so a tag there is left alone. */
const SKIP_CONTAINER_TAGS = ["code", "pre", "kbd", "samp"]
/** Marks the render's env once its style token is in, so a render never carries two. */
const ENV_STYLE_KEY = "cockpitInlineTagsStyle"
/** Stands for "some non-space character" before a text token that does not start a line: see wrapText. */
const SENTINEL = "\u0001"
/** The last pair of pattern strings and their compiled syntax, kept for the whole session at module level: plugin() runs for every render, and
 * compile() runs its safety probe, so it runs once per pair of setting strings, never once per render. */
const compiled = { key: null, syntax: null }
/** The tokens after which a text token starts where a line's text starts: a line break, and the tokens Joplin's checkbox rule puts before a task
 * line's label (`- [ ] ` ends in a space, so the label's first tag follows whitespace in the source). */
const LINE_START_BEFORE = ["softbreak", "hardbreak", "checkbox_wrapper_open", "checkbox_input", "label_open"]

/** The plugin entry point: Joplin calls the default export once, then plugin() with a fresh markdown-it instance for every render. */
export default (_context: any) => {
    var known = {}
    return {
        plugin: (markdownIt: any, pluginOptions: any) => {
            try {
                install(markdownIt, pluginOptions, known)
            } catch (error) {
                console.warn("Cockpit: the inline tag highlighting could not be added to the note viewer", error)
            }
        },
    }
}

/** readSetting *************************************************************************************************************************************
 * One setting's value through pluginOptions.settingValue: a plain value is used and remembered; a promise (an app that answers asynchronously)     *
 * leaves the last remembered value in place and stores the answer for the next render. A throw - the key not registered yet on the very first      *
 * render - reads as no value.                                                                                                                      *
 ***************************************************************************************************************************************************/
function readSetting(pluginOptions: any, known: any, key: string){
    if (!pluginOptions || typeof pluginOptions.settingValue !== "function") return known[key]
    try {
        var value = pluginOptions.settingValue(key)
        if (value && typeof value.then === "function"){
            value.then((answer: any) => { known[key] = answer }).catch(() => {})
        } else {
            known[key] = value
        }
    } catch (error) {
        // An unknown key throws in Setting.value; the remembered value (or none) stands.
    }
    return known[key]
}

/** install *****************************************************************************************************************************************
 * One render's setup: read the settings, stop at once when the switch is off or the render is for an editor that turns HTML back into Markdown     *
 * (the Rich Text gate above), and otherwise add the rule. The compiled syntax is kept across renders while the two patterns are unchanged, since   *
 * compiling runs the safety check on every render otherwise.                                                                                       *
 *                                                                                                                                                  *
 * The rule is pushed at the END of the core chain rather than right after `inline`: Joplin's own checkbox rule is pushed there too (and loads      *
 * first, so it runs first), and it needs a task line's first text token whole - it turns `[ ] text` into a checkbox with the text as its label.    *
 * Wrapping after it keeps the label holding the whole line, chips included, so a click on the text still ticks the box as it always did.           *
 ***************************************************************************************************************************************************/
function install(markdownIt: any, pluginOptions: any, known: any){
    if (pluginOptions && pluginOptions.bodyOnly === true) return
    if (readSetting(pluginOptions, known, SETTING_KEYS.enabled) !== true) return
    var patterns = {
        tagRegex: readSetting(pluginOptions, known, SETTING_KEYS.tagRegex),
        excludeRegex: readSetting(pluginOptions, known, SETTING_KEYS.excludeRegex),
    }
    var key = JSON.stringify([patterns.tagRegex, patterns.excludeRegex])
    if (compiled.key !== key){
        compiled.key = key
        compiled.syntax = InlineTags.compile(patterns)
    }
    var syntax = compiled.syntax
    if (!syntax || !syntax.tag) return
    var colours = {}
    for (var kind of ["hash", "at", "plus", "slash"]){
        colours[kind] = InlineTags.colourPair(readSetting(pluginOptions, known, SETTING_KEYS[kind]), InlineTags.DEFAULT_COLOURS[kind])
    }
    var css = InlineTags.cssFor(colours)
    markdownIt.core.ruler.push("cockpit_inline_tags", (state: any) => {
        try {
            wrapTags(state, syntax, css)
        } catch (error) {
            console.warn("Cockpit: the inline tags of this note could not be highlighted", error)
        }
    })
}

/** wrapTags ****************************************************************************************************************************************
 * Walks every inline token's children, keeps a stack of the open containers, and replaces each prose text token that holds a kept tag with the     *
 * plain pieces and a <span class="cockpit-itag cockpit-itag--KIND"> around each tag (the text itself stays a text token, so markdown-it escapes    *
 * it as before). Inline code and math are tokens of their own and are never touched. The style token goes first in the render, once, and only      *
 * when a chip was drawn.                                                                                                                           *
 ***************************************************************************************************************************************************/
function wrapTags(state: any, syntax: any, css: string){
    var Token = state.Token
    var drew = false
    for (var token of state.tokens){
        if (token.type !== "inline" || !Array.isArray(token.children)) continue
        var stack = []
        var children = []
        for (var position = 0; position < token.children.length; position++){
            var child = token.children[position]
            if (child.nesting === 1) stack.push(child.tag || child.type)
            else if (child.nesting === -1) stack.pop()
            var inSkip = stack.some(tag => SKIP_CONTAINER_TAGS.indexOf(tag) >= 0)
            if (child.type !== "text" || inSkip || !child.content){
                children.push(child)
                continue
            }
            var previous = position > 0 ? token.children[position - 1] : null
            var startsLine = !previous || LINE_START_BEFORE.indexOf(previous.type) >= 0
            var pieces = wrapText(child.content, syntax, startsLine)
            if (!pieces){
                children.push(child)
                continue
            }
            for (var piece of pieces){
                var text = new Token("text", "", 0)
                text.content = piece.text
                if (!piece.kind){
                    children.push(text)
                    continue
                }
                var open = new Token("html_inline", "", 0)
                open.content = '<span class="cockpit-itag cockpit-itag--' + piece.kind + '">'
                var close = new Token("html_inline", "", 0)
                close.content = "</span>"
                children.push(open, text, close)
                drew = true
            }
        }
        token.children = children
    }
    if (drew && !(state.env && state.env[ENV_STYLE_KEY])){
        if (state.env) state.env[ENV_STYLE_KEY] = true
        var style = new Token("html_block", "", 0)
        style.content = "<style>" + css + "</style>\n"
        state.tokens.unshift(style)
    }
}

/** wrapText ****************************************************************************************************************************************
 * One text token cut into plain pieces and tags by segments(), or null when it holds no tag. A text token that does not start a line follows       *
 * something else in the source (a link, a bold run, an image), so the character before it is not whitespace; the default pattern's lookbehind      *
 * would otherwise read the token's start as the line's start and paint `**bold**#tag`, which the index does not keep. A sentinel that is neither   *
 * whitespace nor a word character stands in for that character during the scan and is cut off again.                                               *
 *                                                                                                                                                  *
 * segments() scans with parseBody's own scanTags, so a text token is read only up to SCAN_LIMIT characters and a tag running into that edge is     *
 * left plain, as the index and the editor leave it; a token that starts mid-line counts from its own start, a small difference only on such a      *
 * long line.                                                                                                                                       *
 ***************************************************************************************************************************************************/
function wrapText(content: string, syntax: any, startsLine: boolean){
    var source = startsLine ? content : SENTINEL + content
    var pieces = InlineTags.segments(source, syntax)
    if (!pieces.some(piece => piece.kind)) return null
    if (!startsLine){
        var first = pieces[0]
        first.text = first.text.slice(SENTINEL.length)
        if (!first.text) pieces.shift()
    }
    return pieces
}
