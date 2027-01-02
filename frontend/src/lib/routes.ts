export const routes = {
  login: '/login',
  home: '/',
  /** What is used rarely: the profile, households, users and signing out. */
  more: '/more',
  profile: '/profile',
  // The token comes after a #, so that the browser never sends it along with a page.
  invite: '/invite',
  households: '/households',
  newHousehold: '/households/new',
  household: { pattern: '/households/:id', to: (id: number) => `/households/${id}` },
  admin: {
    users: '/admin/users',
    newUser: '/admin/users/new',
    editUser: { pattern: '/admin/users/:id', to: (id: number) => `/admin/users/${id}` },
  },
} as const
