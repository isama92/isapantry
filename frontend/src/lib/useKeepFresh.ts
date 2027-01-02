import { useEffect, useRef } from 'react'
import { useOnReturn } from '@/lib/useOnReturn'

const EVERY_MS = 5 * 60 * 1000

/**
 * For a list that depends on today. Besides coming back to it, this is for a page that stays open and
 * visible: after midnight it is another day. Not a timer until midnight, because that one is late
 * after a device was asleep. Give it a `refresh` and not a `reload`, because nobody asked for it.
 */
export function useKeepFresh(refresh: () => void) {
  const latest = useRef(refresh)
  useEffect(() => {
    latest.current = refresh
  })
  useOnReturn(refresh)
  useEffect(() => {
    const timer = setInterval(
      () => document.visibilityState === 'visible' && latest.current(),
      EVERY_MS,
    )
    return () => clearInterval(timer)
  }, [])
}
