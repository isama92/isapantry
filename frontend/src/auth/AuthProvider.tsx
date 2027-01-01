import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { toast } from 'sonner'
import i18n, { changeLanguage } from '@/i18n/i18n'
import { api, setUnauthorizedHandler } from '@/lib/api'
import { endpoints } from '@/lib/endpoints'
import type { User } from '@/lib/types'
import { AuthContext } from './context'

export default function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null)
  const [loading, setLoading] = useState(true)
  // For the handler below, which has to know whether somebody is signed in right now.
  const signedIn = useRef(false)

  // The only way in for a user, so that their language always comes along.
  const adopt = useCallback((next: User) => {
    signedIn.current = true
    setUser(next)
    if (next.language) void changeLanguage(next.language)
  }, [])

  const forget = useCallback(() => {
    signedIn.current = false
    setUser(null)
  }, [])

  useEffect(() => {
    // Without a user a 401 is normal: a wrong password, or the question below.
    setUnauthorizedHandler(() => {
      if (!signedIn.current) return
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
    () => ({ user, loading, login, logout, adopt }),
    [user, loading, login, logout, adopt],
  )
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}
