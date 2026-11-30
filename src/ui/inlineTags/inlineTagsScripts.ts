/** README ******************************************************************************************************************************************
 * The plugin half of inline-tag highlighting in notes (2.12, brief section 10): registering the editor and viewer content scripts, and answering   *
 * the editor script's messages.                                                                                                                    *
 *                                                                                                                                                  *
 * Both scripts are registered at startup, and only while the Inline tags setting is on: Joplin cannot unregister a content script, so the          *
 * setting's description says the highlighting in notes follows a restart. With the setting off at startup this file reads that one setting and     *
 * does nothing else - no script, no message handler, no settings listener, no command. On desktop and on mobile alike; the editor route of the     *
 * line actions (src/core/inlineLineActions.ts) is switched on for desktop only, as the jump and the in-editor tick are desktop features            *
 * (decision 9).                                                                                                                                    *
 *                                                                                                                                                  *
 * The editor script's handler is registered right AFTER the script: Joplin (PluginService onContentScriptMessage, the same in 3.6.14 and 3.7.21)   *
 * warns "No such content script" for a handler whose script is not registered yet, which is what the owner's log showed at every start. An         *
 * editor that mounts between the two calls and finds no answer to its settings request asks again (the script's bounded retry), so it never        *
 * stays without settings. The viewer script sends no messages - it reads the settings through markdown-it's pluginOptions.settingValue - so it     *
 * has no handler.                                                                                                                                  *
 *                                                                                                                                                  *
 * A change to any inline-tag setting (subscribeInlineTagSettings, src/core/inlineTagIndex.ts) runs the editor command cockpitInlineTagsRefresh,    *
 * so the open editor asks again and repaints with the new colours or patterns without a restart.                                                   *
 ***************************************************************************************************************************************************/

/** Imports ****************************************************************************************************************************************/
import joplin from "api"
import { ContentScriptType } from "api/types"
import { inlineSyntax, isInlineSyntaxSetUp, subscribeInlineTagSettings } from "../../core/inlineTagIndex"
import { enableEditorRoute, openInlineLine, receiveLineBoxAnswer, receiveLineShownAnswer, setInlineLineChecked } from "../../core/inlineLineActions"
import { isMobile } from "../../core/platform"
import { getInlineTagColours, getInlineTagRegexSettings, isInlineTagsEnabledSetting } from "../../core/settings"
const InlineTags = require("../../core/inlineTags")

/** Variable Setup *********************************************************************************************************************************/
/** The content script ids. The registration and the onMessage subscription key off the same constant. */
export const inlineTagsEditorScriptID = "cockpit-inline-tags-editor"
export const inlineTagsViewerScriptID = "cockpit-inline-tags-viewer"
/** The two commands the e2e spec drives the line actions with, registered only when Joplin runs with `--env dev` (see registerDebugCommands). */
export const debugOpenInlineLineCommand = "cockpit.debugOpenInlineLine"
export const debugSetInlineLineCheckedCommand = "cockpit.debugSetInlineLineChecked"

/** setupInlineTagScripts ***************************************************************************************************************************
 * Startup's one call into inline-tag highlighting (index.ts, right after setupTitleBar). Reads the switch; when it is on, registers the editor     *
 * script and then its handler, then the viewer script, switches the editor route on (desktop), subscribes the refresh to the                       *
 * settings, and in a dev-mode Joplin adds the two debug commands. A failure is logged and ends this setup only: startup must go on.                *
 ***************************************************************************************************************************************************/
export async function setupInlineTagScripts(){
    try {
        if (!(await isInlineTagsEnabledSetting())) return
        await joplin.contentScripts.register(ContentScriptType.CodeMirrorPlugin, inlineTagsEditorScriptID, "./contentScripts/inlineTagsEditor.js")
        await joplin.contentScripts.onMessage(inlineTagsEditorScriptID, onInlineTagsEditorMessage)
        await joplin.contentScripts.register(ContentScriptType.MarkdownItPlugin, inlineTagsViewerScriptID, "./contentScripts/inlineTagsViewer.js")
        if (!(await isMobile())) enableEditorRoute()
        subscribeInlineTagSettings(refreshOpenEditor)
        await registerDebugCommands()
    } catch (error) {
        console.warn("Cockpit: could not set up the inline tag highlighting in notes", error)
    }
}

/** onInlineTagsEditorMessage ***********************************************************************************************************************
 * Answers the editor script. Two messages:                                                                                                         *
 *   { type: 'settings' }                              -> { enabled, regex, exclude, css }: the switch as it is now, the two patterns as the host   *
 *                                                        ACCEPTED them (inlineSyntax(): the sources compile() kept after its safety checks, so     *
 *                                                        the script builds its RegExps from them and never judges a pattern a second time, which   *
 *                                                        could come out otherwise on a slow moment; '' for no exclusion, null for no tags), and    *
 *                                                        cssFor's stylesheet of the four colour pairs.                                             *
 *   { type: 'lineBoxSet', requestId, ok, reason? }    -> the editor's answer to a tick, handed to the tick that waits for it.                      *
 *   { type: 'lineShown', requestId, ok, reason? }     -> the editor's answer to a jump, handed to the click that waits for it.                     *
 * Anything else is refused with { ok: false }. Nothing here throws: a rejected promise would only surface in the renderer as an unhandled          *
 * rejection, so a failure answers with the switch off, which leaves the editor without chips rather than broken.                                   *
 ***************************************************************************************************************************************************/
export async function onInlineTagsEditorMessage(message: any){
    try {
        if (!message || typeof message !== "object") return { ok: false }
        if (message.type === "settings"){
            var enabled = await isInlineTagsEnabledSetting()
            if (!enabled) return { enabled: false }
            // The scripts are registered at startup well before the index compiles the user's patterns (index.ts: setupInlineTagScripts, then
            // setupInlineTagIndex), and until then inlineSyntax() is the default-compiled value. An editor that mounts in that gap is answered
            // from the settings by the same compile, so it never paints, and never ticks, by the default while the host reads a custom pattern.
            var syntax = isInlineSyntaxSetUp() ? inlineSyntax() : InlineTags.compile(await getInlineTagRegexSettings())
            var regex = syntax && syntax.tag ? syntax.tag.source : null
            var exclude = syntax && syntax.exclude ? syntax.exclude.source : ""
            return { enabled: true, regex, exclude, css: InlineTags.cssFor(await getInlineTagColours()) }
        }
        if (message.type === "lineBoxSet") return receiveLineBoxAnswer(message)
        if (message.type === "lineShown") return receiveLineShownAnswer(message)
        return { ok: false }
    } catch (error) {
        console.warn("Cockpit: could not answer the inline tag editor script", error)
        return message && message.type === "settings" ? { enabled: false } : { ok: false }
    }
}

/** refreshOpenEditor *******************************************************************************************************************************
 * The settings listener: tells the open editor to ask for its settings again. Only the editor of the main window hears editor.execCommand; an      *
 * editor in its own note window, or one mounted later, asks when it mounts. An app with no editor to talk to (the Rich Text editor ignores an      *
 * unknown command, a closed note has none) is no failure.                                                                                          *
 ***************************************************************************************************************************************************/
async function refreshOpenEditor(){
    try {
        await joplin.commands.execute("editor.execCommand", { name: "cockpitInlineTagsRefresh", args: [] })
    } catch (error) {
        // No editor mounted: the next mount reads the settings itself.
    }
}

/** registerDebugCommands ***************************************************************************************************************************
 * The e2e spec's handles on the two line actions (e2e/inline-tags-editor.spec.ts), so it can drive them without the panel. Registered ONLY when    *
 * Joplin itself runs in dev mode (`--env dev`, which the suite's envDev launch passes and which also publishes the command service the spec        *
 * calls through); a normal Joplin never has them, and the harness pins that. Each answers the action's own result.                                 *
 ***************************************************************************************************************************************************/
async function registerDebugCommands(){
    try {
        if ((await joplin.settings.globalValue("env")) !== "dev") return
    } catch (error) {
        return
    }
    await joplin.commands.register({
        name: debugOpenInlineLineCommand,
        label: "Cockpit (dev): open an inline tag line",
        execute: async (noteId: string, n: number, text?: string, rank?: number, count?: number, lines?: number[]) =>
            await openInlineLine(noteId, n, text, rank === undefined ? undefined : { rank, count, lines }),
    })
    await joplin.commands.register({
        name: debugSetInlineLineCheckedCommand,
        label: "Cockpit (dev): set an inline tag line's box",
        execute: async (noteId: string, n: number, checked: boolean, text?: string, rank?: number, count?: number, lines?: number[]) =>
            await setInlineLineChecked(noteId, n, checked, text, rank === undefined ? undefined : { rank, count, lines }),
    })
}
