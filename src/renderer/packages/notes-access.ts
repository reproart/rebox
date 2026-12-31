import NiceModal from '@ebay/nice-modal-react'
import { settingsStore } from '@/stores/settingsStore'

let asking = false

/**
 * The model does not see the user's notes until they allow it (Settings → Chat), and nothing said so: a note was easy
 * to save and led nowhere. The first saved note asks, once. "Not chosen yet" is the setting being absent; any answer,
 * closing the dialog included, writes it, so the question never comes back, and does not come at all to someone who
 * has already used the switch.
 */
export function askAboutNotesOnce(): void {
  if (asking || settingsStore.getState().notesForModel !== undefined) return
  asking = true
  void ask()
}

/** Never throws: a question that could not be shown must not look like a note that was not saved */
async function ask() {
  try {
    const allowed = await NiceModal.show<boolean>('notes-access')
    settingsStore.getState().setSettings({ notesForModel: allowed === true })
  } catch (err) {
    console.warn('could not ask about the notes', err)
  } finally {
    asking = false
  }
}
