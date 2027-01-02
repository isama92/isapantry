import { useEffect, useRef } from 'react'
import { useOnReturn } from '@/lib/useOnReturn'

const EVERY_MS = 5 * 60 * 1000
// After this many a request is not slow but lost, such as when a phone changed network.
const MAX_SKIPPED = 4

/**
 * For a list that depends on today. Besides coming back to it, this is for a page that stays open and
 * visible: after midnight it is another day. Not a timer until midnight, because that one is late
 * after a device was asleep. Give it a `refresh` and not a `reload`, because nobody asked for it.
 *
 * A list that two people use at the same time passes a shorter time, and `isLoading`. Without that a
 * connection slower than `everyMs` would never get an answer, because the next request drops it.
 */
export function useKeepFresh(
  refresh: () => void,
  everyMs = EVERY_MS,
  isLoading: () => boolean = () => false,
) {
  const skipped = useRef(0)
  const latest = useRef(() => {})
  useEffect(() => {
    latest.current = () => {
      if (isLoading() && skipped.current < MAX_SKIPPED) {
        skipped.current += 1
        return
      }
      skipped.current = 0
      refresh()
    }
  })
  useOnReturn(refresh)
  useEffect(() => {
    const timer = setInterval(
      () => document.visibilityState === 'visible' && latest.current(),
      everyMs,
    )
    return () => clearInterval(timer)
  }, [everyMs])
}
