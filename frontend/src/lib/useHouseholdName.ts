import { endpoints } from '@/lib/endpoints'
import type { MyHousehold } from '@/lib/types'
import { useLoad } from '@/lib/useLoad'

/**
 * For under the title of a page about something in one household. Only for somebody who is in
 * several, because nobody else has to be told which one it is.
 */
export function useHouseholdName(id: string): string | undefined {
  const { data: households } = useLoad<MyHousehold[]>(endpoints.households.root)
  if (!households || households.length < 2) return undefined
  return households.find((household) => String(household.id) === id)?.name
}
