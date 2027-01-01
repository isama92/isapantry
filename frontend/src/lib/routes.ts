export const routes = {
  login: '/login',
  home: '/',
  profile: '/profile',
  admin: {
    users: '/admin/users',
    newUser: '/admin/users/new',
    editUser: { pattern: '/admin/users/:id', to: (id: number) => `/admin/users/${id}` },
  },
} as const
