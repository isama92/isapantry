import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { toast } from 'sonner'
import i18n, { changeLanguage } from '@/i18n/i18n'
import { api, setUnauthorizedHandler } from '@/lib/api'
import { endpoints } from '@/lib/endpoints'
import { forgetChoice } from '@/lib/householdChoice'
import { currentChoice, setAppearance } from '@/lib/theme'
import type { ProfileChange, User } from '@/lib/types'
import { AuthContext } from './context'

type Preferences = Pick<User, 'language' | 'theme' | 'accent_color'>

type Session = {
  /** How many changes to the profile are not answered yet, and the last of them. */
  waiting: number
  last: Promise<unknown>
  /** What to show when all of them are answered. */
  settled: Preferences
}

function apply({ language, theme, accent_color }: Preferences) {
  if (language) void changeLanguage(language)
  // Without a choice too, because that means the default again.
  setAppearance(theme, accent_color)
}

export default function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null)
  const [loading, setLoading] = useState(true)
  // Only while somebody is signed in. Every sign-in gets a new one, so that an answer that comes too
  // late can tell that it is no longer about the person on the screen.
  const session = useRef<Session | null>(null)

  // The only way in for a user, so that their language and theme always come along.
  const adopt = useCallback((next: User) => {
    const current = (session.current ??= { waiting: 0, last: Promise.resolve(), settled: next })
    current.settled = next
    setUser(next)
    // A newer choice is already on the screen, and its answer is still to come.
    if (current.waiting === 0) apply(next)
  }, [])

  const forget = useCallback(() => {
    // What was not saved yet does not stay behind on the login page.
    if (session.current?.waiting) apply(session.current.settled)
    session.current = null
    forgetChoice()
    setUser(null)
  }, [])

  const saveProfile = useCallback(
    (change: ProfileChange) => {
      // Only a page for somebody who is signed in calls this.
      const mine = session.current!
      const { theme, accent } = currentChoice()
      // Not from `user`, because another tab may have changed it since.
      if (mine.waiting === 0) mine.settled = { language: null, theme, accent_color: accent }
      mine.waiting += 1
      // Null counts as a change too, because it brings the default back.
      if (change.theme !== undefined || change.accent_color !== undefined) {
        const { theme: nextTheme = theme, accent_color: nextAccent = accent } = change
        setAppearance(nextTheme, nextAccent)
      }
      const request = mine.last.then(async () => {
        if (session.current !== mine) return false
        try {
          const saved = await api.patch<User>(endpoints.profile, change)
          if (session.current !== mine) return false
          adopt(saved)
          return true
        } catch (err) {
          // There is nothing left to go back to, and a session that ended has its own message.
          if (session.current !== mine) return false
          throw err
        } finally {
          mine.waiting -= 1
          if (mine.waiting === 0 && session.current === mine) apply(mine.settled)
        }
      })
      mine.last = request.catch(() => {})
      return request
    },
    [adopt],
  )

  useEffect(() => {
    // Without a user a 401 is normal: a wrong password, or the question below.
    setUnauthorizedHandler(() => {
      if (!session.current) return
      forget()
      // One id, so that several requests failing together show one message.
      toast.info(i18n.t('common.sessionExpired'), { id: 'session-expired' })
    })
    return () => setUnauthorizedHandler(null)
  }, [forget])

  useEffect(() => {
    let cancelled = false
    api
      .get<User>(endpoints.auth.me)
      .then((me) => {
        if (!cancelled) adopt(me)
      })
      .catch(() => {
        // Not signed in, or not reachable. Both end at the login page.
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [adopt])

  const login = useCallback(
    async (email: string, password: string, remember: boolean) => {
      adopt(await api.post<User>(endpoints.auth.login, { email, password, remember }))
    },
    [adopt],
  )

  const logout = useCallback(async () => {
    await api.post(endpoints.auth.logout)
    forget()
  }, [forget])

  const value = useMemo(
    () => ({ user, loading, login, logout, adopt, saveProfile }),
    [user, loading, login, logout, adopt, saveProfile],
  )
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}
