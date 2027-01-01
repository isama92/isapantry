import { useCallback, useEffect, useState } from 'react'
import { api } from '@/lib/api'

/** Loads `path` when the page opens, and again after `reload`. Keeps the old data meanwhile. */
export function useLoad<T>(path: string) {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [round, setRound] = useState(0)

  useEffect(() => {
    let cancelled = false
    api
      .get<T>(path)
      .then((loaded) => {
        if (cancelled) return
        setData(loaded)
        setError(null)
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err)
      })
    return () => {
      cancelled = true
    }
  }, [path, round])

  const reload = useCallback(() => setRound((previous) => previous + 1), [])
  return { data, error, reload }
}
