import type { TFunction } from 'i18next'
import { showTotal } from '@/lib/amount'
import { api, giveUpLater } from '@/lib/api'
import { endpoints } from '@/lib/endpoints'
import type { ShoppingItem } from '@/lib/types'

export const keyOf = ({ product_id, thing_id }: ShoppingItem) =>
  product_id === null ? `thing-${thing_id}` : `product-${product_id}`

export const pathOf = (householdId: number, { product_id, thing_id }: ShoppingItem) =>
  product_id === null
    ? endpoints.shoppingList.thing(householdId, thing_id!)
    : endpoints.shoppingList.product(householdId, product_id)

/** "3 packs" for a product, and only the number for anything else. */
export function showToBuy(item: ShoppingItem, quantity: number | null, t: TFunction): string {
  if (quantity === null) return ''
  return item.product_id === null ? String(quantity) : t('products.packs', { count: quantity })
}

/** What there is of a product, such as "You have 1 pack and one at 50%". */
export function showInHouse(quantity: string | null, parts: string[], t: TFunction): string {
  if (!quantity) return t('shopping.haveNone')
  const packs = showTotal(quantity, parts, t)
  // It can start with "One pack", and here it is in the middle of a sentence.
  return t('shopping.have', { packs: packs[0].toLowerCase() + packs.slice(1) })
}

/**
 * How many to buy, or off the list. As many as the minimum needs is the same as nobody asking for it,
 * and then the amount follows the stock again.
 */
export const saveToBuy = (
  householdId: number,
  item: ShoppingItem,
  quantity: number | null | 'off',
): Promise<unknown> =>
  quantity === 'off' || (item.needed !== null && quantity === item.needed)
    ? api.delete(pathOf(householdId, item), giveUpLater())
    : api.patch(pathOf(householdId, item), { quantity }, giveUpLater())

/** To compare names as the backend does, without case and accents. */
export const fold = (text: string) =>
  text.trim().normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
