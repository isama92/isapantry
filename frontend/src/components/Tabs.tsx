import { EllipsisIcon, ListChecksIcon, PackageOpenIcon } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Link, useLocation } from 'react-router'
import { isPantry, routes } from '@/lib/routes'

/**
 * The way around: a bar at the bottom of a phone, near the thumb, and a column on a wide screen.
 * Only what people use every day gets a tab. The rest is on the page behind "More".
 */
export default function Tabs() {
  const { t } = useTranslation()
  const { pathname } = useLocation()
  const inPantry = isPantry(pathname)
  const tabs = [
    { to: routes.home, label: t('nav.pantry'), Icon: PackageOpenIcon, active: inPantry },
    {
      to: routes.list,
      label: t('nav.list'),
      Icon: ListChecksIcon,
      active: pathname === routes.list,
    },
    {
      to: routes.more,
      label: t('nav.more'),
      Icon: EllipsisIcon,
      // An invitation is opened from outside, and belongs to none of them.
      active: !inPantry && pathname !== routes.list && pathname !== routes.invite,
    },
  ]

  return (
    <nav
      aria-label={t('nav.label')}
      className="fixed inset-x-0 bottom-0 z-10 flex h-(--tabs-height) items-start justify-center gap-4 border-t bg-card pt-1.5 md:top-0 md:right-auto md:h-auto md:w-(--tabs-width) md:flex-col md:items-stretch md:justify-start md:gap-2 md:border-t-0 md:border-r md:py-6 md:pr-4 md:pl-[calc(1rem+env(safe-area-inset-left))]"
    >
      <p className="hidden px-4 pb-4 text-2xl font-bold tracking-tight md:block">isapantry</p>
      {tabs.map(({ to, label, Icon, active }) => (
        <Link
          key={to}
          to={to}
          aria-current={active ? (pathname === to ? 'page' : 'true') : undefined}
          className="group flex h-14.5 min-w-21 flex-col items-center justify-center gap-0.5 rounded-2xl px-2 text-sm font-semibold text-muted-foreground hover:text-foreground aria-[current]:bg-primary-tint aria-[current]:font-bold aria-[current]:text-foreground md:h-13 md:flex-row md:justify-start md:gap-3.5 md:px-4 md:text-base md:last:mt-auto"
        >
          <Icon aria-hidden className="size-6 group-aria-[current]:text-primary-strong" />
          {label}
        </Link>
      ))}
    </nav>
  )
}
