import { useEffect, useRef, useState } from 'react'

/**
 * After something changed the stock, what is on the screen is old until the page has loaded again, and
 * the next change has to wait. What somebody pressed can be gone by then, and the focus with it, so
 * it goes to `lastChange`.
 */
export function useAfterChange<T>(shown: T | undefined) {
  const [old, setOld] = useState<T | null>(null)
  const lastChange = useRef<HTMLDivElement>(null)
  // Only for the first answer after a change. A refresh later on never moves the focus.
  const waiting = useRef(false)
  // A refresh can put something else on the screen between pressing a button and the answer.
  const latest = useRef(shown)
  useEffect(() => {
    latest.current = shown
    if (!waiting.current || shown === old) return
    waiting.current = false
    if (document.activeElement === document.body) lastChange.current?.focus({ preventScroll: true })
  }, [old, shown])
  function markOld() {
    waiting.current = true
    setOld(latest.current ?? null)
  }
  return { isOld: shown === old, markOld, lastChange }
}
