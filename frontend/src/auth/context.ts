import { createContext } from 'react'
import type { User } from '@/lib/types'

export type AuthContextValue = {
  user: User | null
  loading: boolean
  login: (email: string, password: string, remember: boolean) => Promise<void>
  logout: () => Promise<void>
  /** Takes over the signed-in user as an endpoint returned it, after a change. */
  adopt: (user: User) => void
}

export const AuthContext = createContext<AuthContextValue | null>(null)
