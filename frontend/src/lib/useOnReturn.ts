import { useEffect, useRef } from 'react'

/** When somebody comes back to the app. On a phone it stays open for days, and then it is another day. */
export function useOnReturn(action: () => void) {
  const latest = useRef(action)
  useEffect(() => {
    latest.current = action
  })
  useEffect(() => {
    const onChange = () => document.visibilityState === 'visible' && latest.current()
    document.addEventListener('visibilitychange', onChange)
    return () => document.removeEventListener('visibilitychange', onChange)
  }, [])
}
