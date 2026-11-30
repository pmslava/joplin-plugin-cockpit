/** README ******************************************************************************************************************************************
 * This file contains all functions involved in managing the Cockpit profile database.                                                              *
 * Profiles are stored as a JSON document in a private plugin setting. Earlier versions of Cockpit used an sqlite3 database in the plugin data        *
 * directory, but neither sqlite3 nor the file system is available to plugins on mobile, so that database is imported into the setting the first     *
 * time this version runs and is then left untouched.                                                                                               *
 ***************************************************************************************************************************************************/

/** Imports ****************************************************************************************************************************************/
import joplin from "api";
import { requireNodeModule } from "./platform";

/** Variable Setup *********************************************************************************************************************************/
export const profileDataSettingKey = "profileData"
const legacyDatabaseFileName = "profiles.sqlite3"
// Cockpit up to 3.x was published under this plugin id. Joplin gives every plugin id its own data
// directory, so an install of that version left its database in a directory of its own.
const legacyPluginID = "com.gitlab.BeatLink.joplin-plugin-agenda"
var profileStore = null
var migrationWarning = null
// Called after every profile store save, when the settings-note runtime has registered itself (setProfileStoreListener below).
var profileStoreListener = null

/** profileDefaults *********************************************************************************************************************************
 * The values a profile is created with, and the values used for any field missing from a stored profile                                            *
 ***************************************************************************************************************************************************/
const profileDefaults = {
    // The profile shipped on a fresh install: "All todo and notes", a broad everything-visible preset
    // (all completed periods shown, notes shown after the to-dos, undated to-dos shown and sorted to
    // the end) in the Interval view. These same values also fill any field missing from a stored
    // profile, but a real stored profile carries every field, so existing profiles are untouched.
    name: "All todo and notes",
    searchCriteria: "",
    noteID: "",
    // showCompleted is the pre-4.3 all-or-nothing switch. It is kept so that stored profiles can be
    // migrated to the three period switches below, which say whether completed to-dos are shown
    // depending on whether they belong to the past, to today or to the future.
    showCompleted: false,
    showCompletedPast: true,
    showCompletedToday: true,
    showCompletedFuture: true,
    showCompletedNoDue: true,
    // The quick filters on the checkboxes inside an item (2.10): items with open checkboxes, items whose checkboxes are all done, items
    // without any. All three shown is "not filtered", so a profile stored before they existed gets them as true and behaves as it did.
    showOpenCheckboxes: true,
    showDoneCheckboxes: true,
    showNoCheckboxes: true,
    // Inline tags (2.12): the header button that draws dated inline-tag lines on their days without a search typed. Off, which is also what a
    // profile stored before it existed reads, and what an older build that drops the field leaves: the list as before.
    showInlineLines: false,
    showNoDue: true,
    // Regular notes can be listed alongside the to-dos, in their own group before or after them
    showNotes: true,
    notesPosition: "after",
    // Notes on dates (2.11): each note drawn on the day it was created and/or the day it was last updated, among that day's to-dos, instead
    // of in the Notes group. Off, which is also what a profile stored before they existed reads, so its notes stay where they were.
    notesOnCreated: false,
    notesOnUpdated: false,
    // The panel's header state this profile starts with, making a profile a complete view preset:
    // the notebook filter (a folder ID, empty for all), the search field, and the tie-break sorting
    notebook: "",
    panelSearch: "",
    sortField: "title",
    sortDirection: "asc",
    displayFormat: "interval",
    yearFormat: "numeric",
    monthFormat: "long",
    dayFormat: "numeric",
    weekdayFormat: "long",
    timeIs12Hour: false,
    sortOrder: 0,
    noDueDatesAtEnd: true,
    // 0 for Sunday, 1 for Monday. Used by the calendar views and by the "This Week" group.
    weekStartsOn: 1,
    maxDotsPerDay: 4,
}

/** createProfile ***********************************************************************************************************************************
 * Creates a new profile with default settings. The ID of the created profile is returned                                                           *
 ***************************************************************************************************************************************************/
export async function createProfile(){
    var id = profileStore.nextID++
    profileStore.profiles.push({ ...profileDefaults, id: id })
    await saveProfileStore()
    return id
}

/** getAllProfiles **********************************************************************************************************************************
 * Gets all profiles, ordered by sort order and then by name                                                                                        *
 ***************************************************************************************************************************************************/
export async function getAllProfiles(){
    return profileStore.profiles.slice().sort((first, second) => {
        if (first.sortOrder != second.sortOrder) return first.sortOrder - second.sortOrder
        return String(first.name).localeCompare(String(second.name))
    })
}

/** getProfile ***************************************************************************************************************************************
 * Gets the profile for the corresponding profile ID, or null when there is no such profile                                                         *
 ***************************************************************************************************************************************************/
export async function getProfile(profileID){
    var id = Number(profileID)
    if (!Number.isFinite(id)) return null
    return profileStore.profiles.find(profile => profile.id === id) || null
}

/** UpdateProfile ***********************************************************************************************************************************
 * Updates a profile when given the profile ID and profile dict                                                                                     *
 ***************************************************************************************************************************************************/
export async function updateProfile(id, profile){
    var storedProfile = await getProfile(id)
    if (!storedProfile) return
    Object.assign(storedProfile, normalizeProfile(profile, storedProfile.id))
    await saveProfileStore()
}

/** deleteProfile ***********************************************************************************************************************************
 * Deletes the profile for the corresponding ID, so long as its not the last profile                                                                *
 ***************************************************************************************************************************************************/
export async function deleteProfile(id){
    if (profileStore.profiles.length <= 1){
        throw new Error("At least one profile must be in the database");
    }
    var profileID = Number(id)
    profileStore.profiles = profileStore.profiles.filter(profile => profile.id !== profileID)
    await saveProfileStore()
}

/** setupDatabase ***********************************************************************************************************************************
 * Loads the profiles from settings, importing them from the legacy sqlite3 database when there is nothing stored yet. This should run at plugin     *
 * startup, after the settings have been registered.                                                                                                *
 ***************************************************************************************************************************************************/
export async function setupDatabase(){
    profileStore = await loadProfileStore()
    if (!profileStore){
        var migration = await importLegacyDatabase()
        profileStore = migration.profileStore
        migrationWarning = migration.warning
    }
    if (!profileStore){
        profileStore = { nextID: 1, profiles: [] }
    }
    if (profileStore.profiles.length < 1){
        await createProfile()
    } else {
        await saveProfileStore()
    }
}

/** reportDatabaseProblems **************************************************************************************************************************
 * Tells the user about a failed import of the legacy database. This runs after the rest of the plugin has started so that the message box does not  *
 * block startup.                                                                                                                                   *
 ***************************************************************************************************************************************************/
export async function reportDatabaseProblems(){
    if (!migrationWarning) return
    var warning = migrationWarning
    migrationWarning = null
    try {
        await joplin.views.dialogs.showMessageBox(warning)
    } catch (error) {
        console.error("Cockpit:", warning, error)
    }
}

/** loadProfileStore ********************************************************************************************************************************
 * Reads the stored profiles from settings. Returns null when nothing valid is stored.                                                              *
 ***************************************************************************************************************************************************/
async function loadProfileStore(){
    var storedData = await joplin.settings.value(profileDataSettingKey)
    if (!storedData) return null
    try {
        return normalizeProfileStore(JSON.parse(storedData))
    } catch (error) {
        console.error("Cockpit: the stored profile data could not be read", error)
        return null
    }
}

/** saveProfileStore ********************************************************************************************************************************
 * Writes the profiles back to settings, and tells whoever is listening that the profile store has changed.                                         *
 *                                                                                                                                                  *
 * The listener is how the settings note (src/core/settingsSync.ts) learns about a profile create/edit/delete without this file having to know that  *
 * the feature exists: an import the other way would be circular (settingsSync replaces the store through replaceProfileStore below), and the        *
 * settings onChange handler cannot stand in for it either - the profile store lives in a PRIVATE setting whose key is deliberately not one of the   *
 * synced ones. The notification is best effort: a listener that throws must never make a profile save fail.                                         *
 ***************************************************************************************************************************************************/
async function saveProfileStore(){
    await joplin.settings.setValue(profileDataSettingKey, JSON.stringify(profileStore))
    if (!profileStoreListener) return
    try {
        profileStoreListener()
    } catch (error) {
        console.warn("Cockpit: the profile store listener failed", error)
    }
}

/** setProfileStoreListener *************************************************************************************************************************
 * Registers the one function called after every profile store save. Set at startup by the settings-note runtime; unset (null) the rest of the time, *
 * which is what keeps a build - or a startup - without that feature free of any extra work at all.                                                  *
 ***************************************************************************************************************************************************/
export function setProfileStoreListener(listener){
    profileStoreListener = listener || null
}

/** getProfileStoreSnapshot *************************************************************************************************************************
 * The whole profile store, normalized and DEEP COPIED, for the settings note to serialize. normalizeProfileStore rebuilds every profile object, so  *
 * the caller cannot reach back into the live store through what it is handed.                                                                      *
 ***************************************************************************************************************************************************/
export function getProfileStoreSnapshot(){
    return normalizeProfileStore(profileStore)
}

/** replaceProfileStore *****************************************************************************************************************************
 * Replaces the whole profile store with one that arrived from another device, and saves it. WHOLESALE: there is no per-profile merging during       *
 * ongoing sync - the note is a mailbox whose last writer wins - so a profile deleted on the other device is deleted here too. The incoming data      *
 * goes through the same normalizeProfileStore every other reader does, so a payload written by an older or newer build still yields profiles with    *
 * every field this build expects.                                                                                                                   *
 ***************************************************************************************************************************************************/
export async function replaceProfileStore(parsedData){
    profileStore = normalizeProfileStore(parsedData)
    if (profileStore.profiles.length < 1) await createProfile()
    else await saveProfileStore()
}

/** normalizeProfileStore ***************************************************************************************************************************
 * Makes sure a parsed profile store has the expected shape, that every profile has every field, and that the next ID does not collide with an       *
 * existing profile                                                                                                                                 *
 ***************************************************************************************************************************************************/
export function normalizeProfileStore(parsedData){
    if (!parsedData || !Array.isArray(parsedData.profiles)) throw new Error("Profile data is not in the expected format")
    var nextID = Number(parsedData.nextID)
    if (!Number.isFinite(nextID) || nextID < 1) nextID = 1
    var profiles = []
    for (var storedProfile of parsedData.profiles){
        var id = Number(storedProfile ? storedProfile.id : NaN)
        if (!Number.isFinite(id)) id = nextID
        profiles.push(normalizeProfile(storedProfile, id))
        if (id >= nextID) nextID = id + 1
    }
    return { nextID: nextID, profiles: profiles }
}

/** normalizeProfile ********************************************************************************************************************************
 * Returns a profile containing every known field, with each value coerced to the type the rest of the plugin expects. Values arriving from the      *
 * profile editor are all strings or booleans, and values arriving from the legacy database use 0 and 1 for booleans.                                *
 ***************************************************************************************************************************************************/
function normalizeProfile(sourceProfile, id){
    var source = sourceProfile || {}
    var profile = { id: id }
    for (var key of Object.keys(profileDefaults)){
        var defaultValue = profileDefaults[key]
        var value = source[key]
        if (value === undefined || value === null){
            profile[key] = defaultValue
        } else if (typeof defaultValue == "boolean"){
            profile[key] = value !== false && value !== 0 && value !== "false" && value !== ""
        } else if (typeof defaultValue == "number"){
            var numericValue = Number(value)
            profile[key] = Number.isFinite(numericValue) ? numericValue : defaultValue
        } else {
            profile[key] = String(value)
        }
    }
    // A profile stored before the period switches existed gets them from its old all-or-nothing
    // "show completed" value, so its behaviour does not change on upgrade
    if (source["showCompletedPast"] === undefined && source["showCompletedToday"] === undefined && source["showCompletedFuture"] === undefined){
        profile["showCompletedPast"] = profile["showCompleted"]
        profile["showCompletedToday"] = profile["showCompleted"]
        profile["showCompletedFuture"] = profile["showCompleted"]
        profile["showCompletedNoDue"] = profile["showCompleted"]
    }
    return profile
}

/** importLegacyDatabase ****************************************************************************************************************************
 * Imports the profiles from the sqlite3 database used by Cockpit 3.x. This can only work on desktop, where sqlite3 and fs-extra are available. The   *
 * database file itself is left in place so that downgrading to an older version of Cockpit still works.                                              *
 ***************************************************************************************************************************************************/
async function importLegacyDatabase(){
    var sqlite3 = requireNodeModule("sqlite3", "Database")
    var fs = requireNodeModule("fs-extra", "pathExists")
    if (!sqlite3 || !fs) return { profileStore: null, warning: null }

    var databasePath = await findLegacyDatabase(fs)
    if (!databasePath) return { profileStore: null, warning: null }

    try {
        var rows = await readLegacyProfiles(sqlite3, databasePath)
        console.info(`Cockpit: imported ${rows.length} profile(s) from ${databasePath}`)
        return { profileStore: normalizeProfileStore({ nextID: 1, profiles: rows }), warning: null }
    } catch (error) {
        console.error("Cockpit: could not import the profile database", error)
        return {
            profileStore: null,
            warning: `Cockpit could not read your existing profiles from ${databasePath} (${error.message}). A new default profile has been created. The old database has not been modified.`,
        }
    }
}

/** findLegacyDatabase ******************************************************************************************************************************
 * Returns the path of the sqlite3 database left behind by an earlier version of Cockpit, or null when there is none. Both this plugin's own data     *
 * directory and the one belonging to the plugin id Cockpit used to be published under are looked in, so that the profiles of an existing install are *
 * still picked up.                                                                                                                                 *
 ***************************************************************************************************************************************************/
async function findLegacyDatabase(fs){
    var dataDir = await joplin.plugins.dataDir()
    var separator = dataDir.indexOf("\\") >= 0 ? "\\" : "/"
    var candidates = [dataDir + separator + legacyDatabaseFileName]
    var parentDir = dataDir.slice(0, dataDir.lastIndexOf(separator))
    if (parentDir && !dataDir.endsWith(separator + legacyPluginID)){
        candidates.push([parentDir, legacyPluginID, legacyDatabaseFileName].join(separator))
    }
    for (var candidate of candidates){
        if (await fs.pathExists(candidate)) return candidate
    }
    return null
}

/** readLegacyProfiles ******************************************************************************************************************************
 * Reads every row of the Profile table from the legacy sqlite3 database. sqlite3 has no async/await support, hence the promise wrapper.             *
 ***************************************************************************************************************************************************/
async function readLegacyProfiles(sqlite3, databasePath): Promise<any[]>{
    var database = new sqlite3.Database(databasePath, sqlite3.OPEN_READONLY)
    try {
        return await new Promise((resolve, reject) => {
            database.all(`SELECT * FROM Profile ORDER BY id ASC`, {}, (error, rows) => {
                error ? reject(error) : resolve(rows || [])
            })
        })
    } finally {
        try {
            database.close()
        } catch (error) {
            console.warn("Cockpit: could not close the legacy profile database", error)
        }
    }
}
