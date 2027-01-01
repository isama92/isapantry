import { useTranslation } from 'react-i18next'
import { useAuth } from '@/auth/useAuth'

export default function Home() {
  const { user } = useAuth()
  const { t } = useTranslation()
  return (
    <>
      <h1 className="text-2xl font-semibold break-words">
        {t('home.greeting', { name: user?.first_name })}
      </h1>
      <p className="mt-2 text-muted-foreground">{t('home.empty')}</p>
    </>
  )
}
