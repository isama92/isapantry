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

/** One of the list of locations. */
export type LocationInList = Location & {
  /** What stays behind without a location when this one is removed. */
  batch_count: number
}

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
  /** From the day a pack is opened. */
  opened_shelf_life_days: number | null
  is_archived: boolean
}

export type ProductPayload = Omit<Product, 'id' | 'is_archived'>

export type ProductInList = Product & {
  /** Whether any of it is in the house. */
  in_stock: boolean
}

export type ProductPage = Page<ProductInList> & {
  /** How many archived products match the same search. */
  archived_total: number
}

/**
 * Packs of one product that share a date and a place. A batch in the code, and "packs" on the screen.
 * A date is a calendar day such as "2027-01-09", see lib/dates.ts.
 */
export type Batch = {
  id: number
  product_id: number
  quantity: string
  expires_on: string | null
  location: Location | null
  /** The day on which it was opened, or null when it is closed. */
  opened_on: string | null
  /** What to suggest as the date when a pack is opened today. */
  expires_on_if_opened: string | null
}

/** What is in the house of one product, in the order in which it expires. */
export type Stock = {
  /** In the household, which can be another day than here. */
  today: string
  /** What to suggest for a pack that is bought today. */
  suggested_expires_on: string | null
  batches: Batch[]
}

export type BatchPayload = {
  quantity: string
  expires_on: string | null
  location_id: number | null
}

/** What somebody can change on their own account, besides the password. */
export type ProfileChange = Partial<
  Pick<User, 'first_name' | 'last_name' | 'language' | 'theme' | 'accent_color'>
>
