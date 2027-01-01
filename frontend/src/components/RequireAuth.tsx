import { Navigate, Outlet, useLocation } from 'react-router'
import { useAuth } from '@/auth/useAuth'
import Header from '@/components/Header'
import { routes } from '@/lib/routes'

export default function RequireAuth() {
  const { user, loading } = useAuth()
  const location = useLocation()

  if (loading) return null
  if (!user) return <Navigate to={routes.login} replace state={{ from: location.pathname }} />

  return (
    <>
      <Header user={user} />
      <main className="mx-auto w-full max-w-2xl px-4 py-6">
        {/* The key throws a page away when somebody else signs in, with what it had loaded. */}
        <Outlet key={user.id} />
      </main>
    </>
  )
}
