import { HouseIcon, LogOutIcon, UserRoundIcon, UsersRoundIcon } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Link, NavLink } from 'react-router'
import { toast } from 'sonner'
import { useAuth } from '@/auth/useAuth'
import { Button } from '@/components/ui/button'
import { routes } from '@/lib/routes'
import type { User } from '@/lib/types'

export default function Header({ user }: { user: User }) {
  const { t } = useTranslation()
  const { logout } = useAuth()

  const links = [
    { to: routes.households, label: t('nav.households'), Icon: HouseIcon },
    ...(user.is_admin
      ? [{ to: routes.admin.users, label: t('nav.users'), Icon: UsersRoundIcon }]
      : []),
    { to: routes.profile, label: t('nav.profile'), Icon: UserRoundIcon },
  ]

  async function onLogout() {
    try {
      await logout()
    } catch {
      toast.error(t('nav.signOutError'))
    }
  }

  return (
    <header className="sticky top-0 z-10 border-b bg-background">
      <div className="mx-auto flex h-14 max-w-2xl items-center justify-between gap-2 px-4">
        <Link to={routes.home} className="font-heading text-lg font-semibold">
          isapantry
        </Link>
        <nav aria-label={t('nav.label')} className="flex items-center gap-1">
          {links.map(({ to, label, Icon }) => (
            <Button
              key={to}
              asChild
              variant="ghost"
              size="icon"
              className="aria-[current=page]:bg-muted"
            >
              <NavLink to={to} aria-label={label} title={label}>
                <Icon />
              </NavLink>
            </Button>
          ))}
          <Button
            variant="ghost"
            size="icon"
            aria-label={t('nav.signOut')}
            title={t('nav.signOut')}
            onClick={() => void onLogout()}
          >
            <LogOutIcon />
          </Button>
        </nav>
      </div>
    </header>
  )
}
