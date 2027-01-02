import { useState } from 'react'
import { api, giveUpLater } from '@/lib/api'
import { latestWins } from '@/lib/latestWins'
import { nextMoment } from '@/lib/moment'
import { keyOf, pathOf } from '@/lib/shopping'
import type { ShoppingItem } from '@/lib/types'

const SLOW_MS = 4000

type Tick = {
  wanted: boolean
  state: 'saving' | 'slow' | 'saved' | 'failed'
  /** When the answer came. Only a list that was asked for after that knows about it. */
  at: number
}

/**
 * Ticks that show at once, and are saved after that. `sentAt` is when the list on the screen was asked
 * for. Anything older than the answer never takes a tick back. `onSettled` gets the error, if any.
 */
export function useTicks(
  householdId: number,
  sentAt: number,
  onSettled: (item: ShoppingItem, error: unknown) => void,
) {
  const [ticks, setTicks] = useState<Record<string, Tick>>({})
  const [send] = useState(() => latestWins<boolean>())

  function stateOf(item: ShoppingItem) {
    const tick = ticks[keyOf(item)] as Tick | undefined
    const isKnown = !tick || sentAt > tick.at
    const hasFailed = tick?.state === 'failed'
    return {
      isTicked: isKnown || hasFailed ? item.is_ticked : tick.wanted,
      isSlow: tick?.state === 'slow',
      // It may have worked after all, when only the answer got lost.
      hasFailed: hasFailed && !(isKnown && item.is_ticked === tick.wanted),
    }
  }

  async function tick(item: ShoppingItem, wanted: boolean) {
    const key = keyOf(item)
    const set = (next: Partial<Tick>) =>
      setTicks((all) => ({ ...all, [key]: { ...all[key], ...next } }))
    setTicks((all) => ({
      ...all,
      [key]: { wanted, state: all[key]?.state === 'slow' ? 'slow' : 'saving', at: Infinity },
    }))
    const sending = send(key, wanted, (is_ticked) =>
      api.patch(pathOf(householdId, item), { is_ticked }, giveUpLater()),
    )
    const timer = setTimeout(() => set({ state: 'slow' }), SLOW_MS)
    const outcome = await sending
    clearTimeout(timer)
    // An earlier tap on the same row is still busy, and it takes this one along.
    if (!outcome) return
    set({ state: outcome.error ? 'failed' : 'saved', at: nextMoment() })
    onSettled(item, outcome.error)
  }

  return { stateOf, tick }
}
