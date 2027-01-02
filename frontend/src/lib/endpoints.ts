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
    archived: (householdId: number | string) =>
      `/api/v1/households/${householdId}/products?archived=true`,
    byId: (householdId: number | string, id: number | string) =>
      `/api/v1/households/${householdId}/products/${id}`,
  },
  /** What is in the house, with a total per product. */
  pantry: (householdId: number | string) => `/api/v1/households/${householdId}/pantry`,
  expiring: (householdId: number | string) => `/api/v1/households/${householdId}/expiring`,
  shoppingList: {
    root: (householdId: number) => `/api/v1/households/${householdId}/shopping-list`,
    product: (householdId: number, id: number) =>
      `/api/v1/households/${householdId}/shopping-list/products/${id}`,
    thing: (householdId: number, id: number) =>
      `/api/v1/households/${householdId}/shopping-list/things/${id}`,
    clear: (householdId: number) => `/api/v1/households/${householdId}/shopping-list/clear`,
  },
  batches: {
    root: (householdId: number | string) => `/api/v1/households/${householdId}/batches`,
    ofProduct: (householdId: number | string, productId: number | string) =>
      `/api/v1/households/${householdId}/batches?product_id=${productId}`,
    byId: (householdId: number | string, id: number) =>
      `/api/v1/households/${householdId}/batches/${id}`,
    open: (householdId: number | string, id: number) =>
      `/api/v1/households/${householdId}/batches/${id}/open`,
  },
  stockChanges: {
    root: (householdId: number | string) => `/api/v1/households/${householdId}/stock-changes`,
    ofProduct: (householdId: number | string, productId: number | string) =>
      `/api/v1/households/${householdId}/stock-changes?product_id=${productId}`,
    undo: (householdId: number | string, id: number) =>
      `/api/v1/households/${householdId}/stock-changes/${id}/undo`,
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
