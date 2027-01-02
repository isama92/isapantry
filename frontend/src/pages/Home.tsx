import { useTranslation } from 'react-i18next'
import { useAuth } from '@/auth/useAuth'
import PageTitle from '@/components/PageTitle'
import FirstHousehold from '@/components/households/FirstHousehold'
import { Card, CardContent } from '@/components/ui/card'
import { endpoints } from '@/lib/endpoints'
import type { Household } from '@/lib/types'
import { useLoad } from '@/lib/useLoad'

export default function Home() {
  const { user } = useAuth()
  const { t } = useTranslation()
  const { data: households, error } = useLoad<Household[]>(endpoints.households.root)
  return (
    <div className="flex flex-col gap-4">
      <PageTitle
        title={t('nav.pantry')}
        subtitle={t('home.greeting', { name: user?.first_name })}
      />
      {households?.length === 0 && <FirstHousehold />}
      {(Boolean(households?.length) || error !== null) && (
        <Card>
          <CardContent>{t('home.empty')}</CardContent>
        </Card>
      )}
    </div>
  )
}
