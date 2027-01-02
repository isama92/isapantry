/** What was sent last, and the error when that failed. `saved` is the last that did work, if any. */
export type Outcome<T> = { value: T; error?: unknown; saved?: T }

/**
 * Sends one request at a time for each `key`, and after it only what was wanted last. So however
 * quickly somebody changes their mind, an older request never arrives after a newer one. The first
 * caller gets the outcome when everything is done, and the others get null.
 */
export function latestWins<T>() {
  const wanted = new Map<string, T>()
  return async (
    key: string,
    value: T,
    request: (value: T) => Promise<unknown>,
  ): Promise<Outcome<T> | null> => {
    const isBusy = wanted.has(key)
    wanted.set(key, value)
    if (isBusy) return null
    let saved: { saved?: T } = {}
    for (;;) {
      const sent = wanted.get(key) as T
      const outcome: Outcome<T> = await request(sent).then(
        () => {
          saved = { saved: sent }
          return { value: sent, ...saved }
        },
        (error: unknown) => ({ value: sent, error, ...saved }),
      )
      if (wanted.get(key) === sent) {
        wanted.delete(key)
        return outcome
      }
    }
  }
}
