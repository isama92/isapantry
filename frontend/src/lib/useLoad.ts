import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '@/lib/api'
import { nextMoment } from '@/lib/moment'
import { untilQuiet } from '@/lib/untilQuiet'

/**
 * Loads `path` when the page opens, and again after `reload`. Keeps the old data meanwhile. `refresh`
 * is for when nobody asked for it: what it finds only appears when that disturbs nobody.
 */
export function useLoad<T>(path: string) {
  const [loaded, setLoaded] = useState<{ path: string; data: T; sentAt: number } | null>(null)
  const [failed, setFailed] = useState<{ path: string; error: unknown } | null>(null)
  const [round, setRound] = useState({ quiet: false })
  const shownPath = useRef<string | null>(null)
  // Somebody waits for a `reload`, also when a `refresh` takes its place before the answer.
  const isWaiting = useRef(false)
  const isBusy = useRef(false)

  useEffect(() => {
    let cancelled = false
    const sentAt = nextMoment()
    isBusy.current = true
    // Another path is something that somebody chose, and they wait for it.
    const ready = () =>
      round.quiet && !isWaiting.current && shownPath.current === path
        ? untilQuiet()
        : Promise.resolve()
    api
      .get<T>(path)
      .then(async (data) => {
        await ready()
        if (cancelled) return
        shownPath.current = path
        isWaiting.current = false
        isBusy.current = false
        setLoaded({ path, data, sentAt })
        setFailed(null)
      })
      .catch(async (error: unknown) => {
        await ready()
        if (cancelled) return
        isWaiting.current = false
        isBusy.current = false
        setFailed({ path, error })
      })
    return () => {
      cancelled = true
    }
  }, [path, round])

  const reload = useCallback(() => {
    isWaiting.current = true
    setRound({ quiet: false })
  }, [])
  const refresh = useCallback(() => setRound({ quiet: true }), [])
  const isLoading = useCallback(() => isBusy.current, [])
  // `loadedPath` is where the data came from, which is the previous path during a load.
  return {
    data: loaded?.data ?? null,
    loadedPath: loaded?.path ?? null,
    /** When the data was asked for, to compare with another `nextMoment`. */
    sentAt: loaded?.sentAt ?? 0,
    error: failed?.error ?? null,
    /** What the error is about, which can be the previous path too. */
    failedPath: failed?.path ?? null,
    reload,
    refresh,
    /** Whether an answer is still on its way, or waits for a quiet moment. */
    isLoading,
  }
}
