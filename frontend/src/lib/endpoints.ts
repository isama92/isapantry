export const endpoints = {
  auth: {
    login: '/api/v1/auth/login',
    logout: '/api/v1/auth/logout',
    me: '/api/v1/auth/me',
    methods: '/api/v1/auth/methods',
    ssoStart: '/api/v1/auth/oidc/start',
  },
  profile: '/api/v1/profile',
  households: {
    root: '/api/v1/households',
    byId: (id: number | string) => `/api/v1/households/${id}`,
    current: (id: number) => `/api/v1/households/${id}/current`,
  },
  locations: {
    root: (householdId: number | string) => `/api/v1/households/${householdId}/locations`,
    byId: (householdId: number | string, id: number) =>
      `/api/v1/households/${householdId}/locations/${id}`,
  },
  products: {
    root: (householdId: number | string) => `/api/v1/households/${householdId}/products`,
    byId: (householdId: number | string, id: number | string) =>
      `/api/v1/households/${householdId}/products/${id}`,
  },
  invitations: {
    preview: '/api/v1/invitations/preview',
    accept: '/api/v1/invitations/accept',
  },
  adminUsers: {
    root: '/api/v1/admin/users',
    byId: (id: number | string) => `/api/v1/admin/users/${id}`,
  },
} as const
