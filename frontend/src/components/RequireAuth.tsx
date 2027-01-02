import { Navigate, Outlet, useLocation } from 'react-router'
import { useAuth } from '@/auth/useAuth'
import Tabs from '@/components/Tabs'
import { routes } from '@/lib/routes'
import { useStartAtTop } from '@/lib/useKeepPlace'

export default function RequireAuth() {
  const { user, loading } = useAuth()
  const location = useLocation()
  useStartAtTop()

  if (loading) return null
  if (!user) {
    // With the part after the #, which has the token of an invitation. The state stays in this
    // browser.
    const from = location.pathname + location.hash
    return <Navigate to={routes.login} replace state={{ from }} />
  }

  return (
    <>
      <Tabs />
      <div className="md:pl-(--tabs-width)">
        <main className="mx-auto w-full max-w-2xl px-3 pt-[calc(1rem+env(safe-area-inset-top))] pb-[calc(var(--tabs-height)+1.5rem)] md:pt-8 md:pr-[max(0.75rem,env(safe-area-inset-right))] md:pb-10">
          {/* The key throws a page away when somebody else signs in, with what it had loaded. */}
          <Outlet key={user.id} />
        </main>
      </div>
    </>
  )
}
