import { api } from '@/lib/api'
import { endpoints } from '@/lib/endpoints'

type Choice = { id: number; saved: Promise<void> }

// Not in a component, because somebody can leave the page before the answer is there.
let newest: Choice | null = null

/** The last choice, as long as the account does not have it yet. */
export const unsavedChoice = () => newest

/** One after the other, so that the account ends up with the last choice. */
export function saveChoice(id: number): Choice {
  const save = () => api.put<void>(endpoints.households.current(id))
  const choice = { id, saved: newest ? newest.saved.then(save, save) : save() }
  const forget = () => {
    if (newest === choice) newest = null
  }
  choice.saved.then(forget, forget)
  newest = choice
  return choice
}
