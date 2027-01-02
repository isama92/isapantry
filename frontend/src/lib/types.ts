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

/** A product and what there is of it. With a location chosen, that is only what is in there. */
export type PantryItem = {
  id: number
  name: string
  is_archived: boolean
  /** All of it, in packs. Null when there is nothing. */
  quantity: string | null
  /** What is left in each pack that is not full. They are in the quantity too. */
  parts: string[]
  /** The earliest of any pack, which can be another one than the pack that is used first. */
  first_expires_on: string | null
  /** All of them, also with one chosen. */
  locations: Location[]
  /** Whether some of it is in no location. */
  has_no_location: boolean
}

export type PantryPage = Page<PantryItem> & {
  /** In the household, which can be another day than here. */
  today: string
  /** How many products match the same search in the whole house, whatever the filter is. */
  in_total: number
  /** And how many that are not in the house, without the archived ones. */
  out_total: number
  archived_total: number
  /** How many batches have expired or are about to, whatever was searched for or chosen. */
  expired_total: number
  soon_total: number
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
}

export type BatchInStock = Batch & {
  /** What to suggest as the date when a pack is opened today. */
  expires_on_if_opened: string | null
}

type Person = { id: number; first_name: string; last_name: string }

/** Something that somebody did with the stock of a product. */
export type StockChange = {
  id: number
  /** A plain string, because a newer server may know more of them. */
  kind: string
  /** How many packs were added or taken. */
  quantity: string
  quantity_before: string
  quantity_after: string
  /** In the timezone of the household, so it starts with the day and the time there. */
  at: string
  by: Person | null
  is_undone: boolean
  undone_by: Person | null
  /** Only the last one that is not undone yet. */
  can_undo: boolean
}

/** What is in the house of one product, in the order of use. */
export type Stock = {
  /** In the household, which can be another day than here. */
  today: string
  /** What to suggest for a pack that is bought today. */
  suggested_expires_on: string | null
  batches: BatchInStock[]
  /** The newest one, also when it was undone. */
  last_change: StockChange | null
}

/** A batch that has expired or is about to. */
export type ExpiringBatch = Batch & {
  product_name: string
  is_archived: boolean
  /** From today in the household. Zero is today, and below zero it has expired. */
  days_left: number
  /** Whether the product has other batches, with any date. */
  has_others: boolean
}

export type ExpiringPage = Page<ExpiringBatch> & {
  /** In the household, which can be another day than here. */
  today: string
  /** The last day that counts is this many days after today. */
  soon_days: number
  /** The newest change of something that was in this list, also when it was undone. */
  last_change: { product_name: string; change: StockChange } | null
}

/** Something to buy. It has either a `product_id` or a `thing_id`, for what is not a product. */
export type ShoppingItem = {
  product_id: number | null
  thing_id: number | null
  name: string
  /** How many whole packs, or how many of a thing. Null when nobody said. */
  quantity: number | null
  /** How many of those are to get back to the minimum. Null when it is not below that. */
  needed: number | null
  /** Whether somebody added it by hand. */
  is_asked: boolean
  /** Only when there is less than this. */
  minimum: string | null
  in_house: string | null
  /** What is left in each pack that is not full. They are in `in_house` too. */
  parts: string[]
  /** In the basket. */
  is_ticked: boolean
}

/** What to use or throw away. Without a batch it goes on in the next one. */
export type StockUse = {
  kind: 'used' | 'thrown_away'
  quantity: string
  batch?: { id: number; quantity_was: string }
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
