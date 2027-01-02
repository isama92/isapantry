import { HouseIcon, LogOutIcon, UserRoundIcon, UsersRoundIcon } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useAuth } from '@/auth/useAuth'
import PageTitle from '@/components/PageTitle'
import RowLink from '@/components/RowLink'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { routes } from '@/lib/routes'

export default function More() {
  const { user, logout } = useAuth()
  const { t } = useTranslation()

  const links = [
    { to: routes.households, label: t('nav.households'), Icon: HouseIcon },
    { to: routes.profile, label: t('nav.profile'), Icon: UserRoundIcon },
    ...(user?.is_admin
      ? [{ to: routes.admin.users, label: t('nav.users'), Icon: UsersRoundIcon }]
      : []),
  ]

  async function onLogout() {
    try {
      await logout()
    } catch {
      toast.error(t('nav.signOutError'))
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <PageTitle title={t('nav.more')} subtitle={user?.email} />
      <Card className="py-0">
        <ul className="divide-y">
          {links.map(({ to, label, Icon }) => (
            <li key={to}>
              <RowLink to={to}>
                <span className="flex items-center gap-3.5 text-lg font-semibold">
                  <Icon aria-hidden className="size-6 text-primary-strong" />
                  {label}
                </span>
              </RowLink>
            </li>
          ))}
        </ul>
      </Card>
      <Button variant="outline" onClick={() => void onLogout()}>
        <LogOutIcon aria-hidden />
        {t('nav.signOut')}
      </Button>
    </div>
  )
}
