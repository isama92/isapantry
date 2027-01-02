import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import FormError from '@/components/FormError'
import FirstHousehold from '@/components/households/FirstHousehold'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { errorMessage } from '@/lib/api'
import { endpoints } from '@/lib/endpoints'
import { routes } from '@/lib/routes'
import type { Household } from '@/lib/types'
import { useLoad } from '@/lib/useLoad'

export default function Households() {
  const { t } = useTranslation()
  const { data: households, error } = useLoad<Household[]>(endpoints.households.root)
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-2">
        <h1 className="text-2xl font-semibold">{t('households.title')}</h1>
        {households && households.length > 0 && (
          <Button asChild>
            <Link to={routes.newHousehold}>{t('households.add')}</Link>
          </Button>
        )}
      </div>
      <FormError>{error ? errorMessage(error) : null}</FormError>
      {!households && !error && <p className="text-muted-foreground">{t('common.loading')}</p>}
      {households?.length === 0 && <FirstHousehold />}
      {households && households.length > 0 && (
        <ul className="divide-y rounded-xl border">
          {households.map((household) => (
            <li key={household.id}>
              <Link
                to={routes.household.to(household.id)}
                className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-muted"
              >
                <span className="min-w-0">
                  <span className="block truncate font-medium">{household.name}</span>
                  <span className="block text-sm text-muted-foreground">
                    {t('households.members', { count: household.member_count })}
                  </span>
                </span>
                {household.role === 'owner' && (
                  <Badge variant="secondary">{t('households.owner')}</Badge>
                )}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
