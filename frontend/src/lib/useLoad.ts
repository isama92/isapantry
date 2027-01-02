import { useCallback, useEffect, useState } from 'react'
import { api } from '@/lib/api'

/** Loads `path` when the page opens, and again after `reload`. Keeps the old data meanwhile. */
export function useLoad<T>(path: string) {
  const [loaded, setLoaded] = useState<{ path: string; data: T } | null>(null)
  const [failed, setFailed] = useState<{ path: string; error: unknown } | null>(null)
  const [round, setRound] = useState(0)

  useEffect(() => {
    let cancelled = false
    api
      .get<T>(path)
      .then((data) => {
        if (cancelled) return
        setLoaded({ path, data })
        setFailed(null)
      })
      .catch((error: unknown) => {
        if (!cancelled) setFailed({ path, error })
      })
    return () => {
      cancelled = true
    }
  }, [path, round])

  const reload = useCallback(() => setRound((previous) => previous + 1), [])
  // `loadedPath` is where the data came from, which is the previous path during a load.
  return {
    data: loaded?.data ?? null,
    loadedPath: loaded?.path ?? null,
    error: failed?.error ?? null,
    /** What the error is about, which can be the previous path too. */
    failedPath: failed?.path ?? null,
    reload,
  }
}
