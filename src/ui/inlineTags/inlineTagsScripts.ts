/** README ******************************************************************************************************************************************
 * The plugin half of inline-tag highlighting in notes (2.12, brief section 10): registering the editor and viewer content scripts, and answering   *
 * their messages.                                                                                                                                  *
 *                                                                                                                                                  *
 * THIS FILE IS A SEAM (the foundation commit of 2.12): setupInlineTagScripts() is already called from index.ts, next to setupTitleBar, and does    *
 * nothing yet. The Editor agent fills it in: both scripts registered at startup only while the Inline tags setting is on (Joplin cannot unregister *
 * a content script), each onMessage handler registered before its script, the settings answer for the editor script, and the refresh command on a  *
 * settings change through subscribeInlineTagSettings (src/core/inlineTagIndex.ts). With the setting off it must stay at one settings read at most. *
 ***************************************************************************************************************************************************/

/** setupInlineTagScripts ***************************************************************************************************************************
 * Startup's one call into inline-tag highlighting. Empty in the foundation: it reads nothing and registers nothing, so 2.11.1's startup is         *
 * unchanged.                                                                                                                                       *
 ***************************************************************************************************************************************************/
export async function setupInlineTagScripts(){
}
