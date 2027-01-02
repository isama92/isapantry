import { useTranslation } from 'react-i18next'
import { useAuth } from '@/auth/useAuth'
import FirstHousehold from '@/components/households/FirstHousehold'
import { endpoints } from '@/lib/endpoints'
import type { Household } from '@/lib/types'
import { useLoad } from '@/lib/useLoad'

export default function Home() {
  const { user } = useAuth()
  const { t } = useTranslation()
  const { data: households, error } = useLoad<Household[]>(endpoints.households.root)
  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl font-semibold break-words">
        {t('home.greeting', { name: user?.first_name })}
      </h1>
      {households?.length === 0 && <FirstHousehold />}
      {(Boolean(households?.length) || error !== null) && (
        <p className="text-muted-foreground">{t('home.empty')}</p>
      )}
    </div>
  )
}
