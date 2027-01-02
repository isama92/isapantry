type Id = number | string

/**
 * Everything about one household in the pantry. The household is in the address, so that a page keeps
 * showing and saving to the same one, also after somebody switches to another.
 */
const PANTRY = '/pantry'

/** Whether an address belongs to the tab of the pantry. */
export const isPantry = (pathname: string) =>
  pathname === routes.home || pathname.startsWith(`${PANTRY}/`)

export const routes = {
  login: '/login',
  home: '/',
  /** What to buy, for the current household. */
  list: '/list',
  /** What is used rarely: the profile, households, users and signing out. */
  more: '/more',
  newProduct: {
    pattern: `${PANTRY}/:householdId/products/new`,
    to: (householdId: Id) => `${PANTRY}/${householdId}/products/new`,
  },
  archivedProducts: {
    pattern: `${PANTRY}/:householdId/products/archived`,
    to: (householdId: Id) => `${PANTRY}/${householdId}/products/archived`,
  },
  /** What has expired or is about to. */
  expiring: {
    pattern: `${PANTRY}/:householdId/expiring`,
    to: (householdId: Id) => `${PANTRY}/${householdId}/expiring`,
  },
  /** What is in the house of one product. Its settings are behind the pencil. */
  product: {
    pattern: `${PANTRY}/:householdId/products/:id`,
    to: (householdId: Id, id: Id) => `${PANTRY}/${householdId}/products/${id}`,
  },
  editProduct: {
    pattern: `${PANTRY}/:householdId/products/:id/edit`,
    to: (householdId: Id, id: Id) => `${PANTRY}/${householdId}/products/${id}/edit`,
  },
  productHistory: {
    pattern: `${PANTRY}/:householdId/products/:id/history`,
    to: (householdId: Id, id: Id) => `${PANTRY}/${householdId}/products/${id}/history`,
  },
  addPacks: {
    pattern: `${PANTRY}/:householdId/products/:id/packs/new`,
    to: (householdId: Id, id: Id) => `${PANTRY}/${householdId}/products/${id}/packs/new`,
  },
  changePacks: {
    pattern: `${PANTRY}/:householdId/products/:id/packs/:batchId`,
    to: (householdId: Id, id: Id, batchId: number) =>
      `${PANTRY}/${householdId}/products/${id}/packs/${batchId}`,
  },
  profile: '/profile',
  // The token comes after a #, so that the browser never sends it along with a page.
  invite: '/invite',
  households: '/households',
  newHousehold: '/households/new',
  household: { pattern: '/households/:id', to: (id: number) => `/households/${id}` },
  locations: {
    pattern: '/households/:id/locations',
    to: (id: number) => `/households/${id}/locations`,
  },
  admin: {
    users: '/admin/users',
    newUser: '/admin/users/new',
    editUser: { pattern: '/admin/users/:id', to: (id: number) => `/admin/users/${id}` },
  },
} as const
