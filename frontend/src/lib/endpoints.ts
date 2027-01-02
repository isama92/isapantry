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
