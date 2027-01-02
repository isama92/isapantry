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
  product: {
    pattern: `${PANTRY}/:householdId/products/:id`,
    to: (householdId: Id, id: number) => `${PANTRY}/${householdId}/products/${id}`,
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
