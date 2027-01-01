import { Navigate, Outlet } from 'react-router'
import { useAuth } from '@/auth/useAuth'
import { routes } from '@/lib/routes'

/** Only hides the pages. What an admin may do is decided by the backend, on every request. */
export default function RequireAdmin() {
  const { user } = useAuth()
  return user?.is_admin ? <Outlet /> : <Navigate to={routes.home} replace />
}
