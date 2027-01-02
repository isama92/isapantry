import { screen, within } from '@testing-library/react'
import type {
  BatchInStock,
  LocationInList,
  MyHousehold,
  PantryItem,
  Product,
  Stock,
  StockChange,
} from '@/lib/types'
import { member as me, renderApp, signedInAs } from '@/test/utils'

export const API = '/api/v1/households/7'
export const PAGE = '/pantry/7/products/1'

export const home: MyHousehold = {
  id: 7,
  name: 'The flat',
  timezone: 'Europe/Rome',
  role: 'member',
  member_count: 2,
  is_current: true,
}
export const cabin: MyHousehold = { ...home, id: 8, name: 'The cabin', is_current: false }
export const milk: Product = {
  id: 1,
  name: 'Milk',
  pack_size: { amount: '1', label: 'l' },
  minimum_stock: null,
  shelf_life_days: 7,
  opened_shelf_life_days: 3,
  is_archived: false,
}
export const fridge: LocationInList = { id: 1, name: 'Fridge', batch_count: 1 }
export const cellar: LocationInList = { id: 2, name: 'Cellar', batch_count: 0 }
export const packs: BatchInStock = {
  id: 5,
  product_id: 1,
  quantity: '3',
  expires_on: '2027-01-20',
  location: { id: 1, name: 'Fridge' },
  opened_on: null,
  expires_on_if_opened: '2027-01-05',
}
export const opened: BatchInStock = { ...packs, quantity: '0.5', opened_on: '2027-01-01' }
export const refused = (status: number) => ({ status, body: { detail: 'English' } })

export const inPantry: PantryItem = {
  id: 1,
  name: 'Milk',
  is_archived: false,
  quantity: '3',
  parts: [],
  first_expires_on: '2027-01-20',
  locations: [{ id: 1, name: 'Fridge' }],
  has_no_location: false,
}
/** What the tab of the pantry shows. Without `more` nothing is hidden. */
export const overview = (items: PantryItem[], more: object = {}) => ({
  body: {
    items,
    total: items.length,
    page: 1,
    page_size: 100,
    today: '2027-01-02',
    in_total: items.length,
    out_total: 0,
    archived_total: 0,
    expired_total: 0,
    soon_total: 0,
    ...more,
  },
})

/** A backend with these packs, where every change works. */
export function pantry(
  batches: BatchInStock[] = [packs],
  product: Product = milk,
  last_change: StockChange | null = null,
) {
  const stock: Stock = {
    today: '2027-01-02',
    suggested_expires_on: product.shelf_life_days ? '2027-01-09' : null,
    batches,
    last_change,
  }
  return {
    ...signedInAs(me),
    'GET /api/v1/households': { body: [home] },
    [`GET ${API}/products/1`]: { body: product },
    [`GET ${API}/batches`]: { body: stock },
    [`GET ${API}/locations`]: { body: [fridge, cellar] },
    [`POST ${API}/batches`]: { status: 201, body: packs },
    [`PATCH ${API}/batches/5`]: { body: packs },
    [`POST ${API}/batches/5/open`]: { body: opened },
    [`DELETE ${API}/batches/5`]: { status: 204 },
  }
}
export const rows = async () =>
  (await within(await screen.findByRole('main')).findAllByRole('listitem')).map(
    (row) => row.textContent,
  )
export const press = async (user: ReturnType<typeof renderApp>, name: string) =>
  user.click(await screen.findByRole('button', { name }))
export const question = async () => within(await screen.findByRole('alertdialog'))
