import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import FormError from '@/components/FormError'
import PageTitle from '@/components/PageTitle'
import RowLink from '@/components/RowLink'
import FirstHousehold from '@/components/households/FirstHousehold'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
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
      <PageTitle title={t('households.title')}>
        {households && households.length > 0 && (
          <Button asChild>
            <Link to={routes.newHousehold}>{t('households.add')}</Link>
          </Button>
        )}
      </PageTitle>
      <FormError>{error ? errorMessage(error) : null}</FormError>
      {!households && !error && <p className="text-muted-foreground">{t('common.loading')}</p>}
      {households?.length === 0 && <FirstHousehold />}
      {households && households.length > 0 && (
        <Card className="py-0">
          <ul className="divide-y">
            {households.map((household) => (
              <li key={household.id}>
                <RowLink to={routes.household.to(household.id)}>
                  <span className="min-w-36 flex-1">
                    <span className="block truncate font-medium">{household.name}</span>
                    <span className="block text-sm text-muted-foreground">
                      {t('households.members', { count: household.member_count })}
                    </span>
                  </span>
                  {household.role === 'owner' && (
                    <Badge variant="secondary">{t('households.owner')}</Badge>
                  )}
                </RowLink>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  )
}
