/**
 * Plugin-wide preferences for the WorkBuddy connector.
 *
 * Unlike the per-edition model toggles and check-in settings, these are UI
 * preferences shared by both editions (global / CN), so they live in one file
 * at the root of the plugin's data directory and never carry credentials.
 *
 * @module dsh-workbuddy-connect/preferences
 */
import { join } from 'node:path'
import { readJsonFile, writeJsonAtomic } from './auth.js'

/** Basename of the plugin-wide preferences file under the data dir. */
export const PREFERENCES_FILENAME = '.workbuddy-preferences.json'

/** Normalize a stored document into the preferences this plugin supports. */
function normalize(document) {
  return {
    showSidebarPanel: document?.showSidebarPanel !== false,
  }
}

/** Read the plugin-wide preferences; defaults apply when the file is absent. */
export function readPreferences(dataDir) {
  return normalize(readJsonFile(join(dataDir, PREFERENCES_FILENAME)))
}

/** Persist one or more preference fields and return the resulting values. */
export function writePreferences(dataDir, patch) {
  const next = normalize({ ...readPreferences(dataDir), ...patch })
  writeJsonAtomic(join(dataDir, PREFERENCES_FILENAME), {
    version: 1,
    showSidebarPanel: next.showSidebarPanel,
  })
  return next
}
