import { createContext } from 'react'
import type { ProfileChange, User } from '@/lib/types'

export type AuthContextValue = {
  user: User | null
  loading: boolean
  login: (email: string, password: string, remember: boolean) => Promise<void>
  logout: () => Promise<void>
  /** Takes over the signed-in user as an endpoint returned it, after a change. */
  adopt: (user: User) => void
  /**
   * Saves a part of the profile, one request after the other. A theme and an accent show at once,
   * and go back when saving fails. False when somebody signed out before the answer.
   */
  saveProfile: (change: ProfileChange) => Promise<boolean>
}

export const AuthContext = createContext<AuthContextValue | null>(null)
