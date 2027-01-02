import type { Language } from '@/i18n/languages'

export type User = {
  id: number
  email: string
  first_name: string
  last_name: string
  is_admin: boolean
  status: 'active' | 'disabled'
  language: Language | null
  /** Plain strings, because a newer server may know more of them. */
  theme: string | null
  accent_color: string | null
}

export type AuthMethods = {
  /** The name for the button, or null without a provider. */
  sso_provider: string | null
}

export type Household = {
  id: number
  name: string
  timezone: string
  /** What the signed-in user is here. A plain string, because a newer server may know more. */
  role: string
  member_count: number
}

/** One of the list of your own households. */
export type MyHousehold = Household & {
  /** The one that the pantry opens with. True for exactly one. */
  is_current: boolean
}

export type Member = {
  id: number
  first_name: string
  last_name: string
  role: string
}

/** A place where food is kept, such as the fridge. */
export type Location = { id: number; name: string }

export type Invitation = {
  id: number
  created_at: string
  expires_at: string
}

export type InvitationInfo = {
  household_name: string
  owner_first_name: string
  already_member: boolean
}

export type Page<T> = {
  items: T[]
  total: number
  page: number
  page_size: number
}

/** Amounts are text, see lib/amount.ts. */
export type PackSize = { amount: string; label: string }

export type Product = {
  id: number
  name: string
  pack_size: PackSize | null
  /** In packs. */
  minimum_stock: string | null
  shelf_life_days: number | null
  is_archived: boolean
}

export type ProductPayload = Omit<Product, 'id' | 'is_archived'>

export type ProductPage = Page<Product> & {
  /** How many archived products match the same search. */
  archived_total: number
}

/** What somebody can change on their own account, besides the password. */
export type ProfileChange = Partial<
  Pick<User, 'first_name' | 'last_name' | 'language' | 'theme' | 'accent_color'>
>
