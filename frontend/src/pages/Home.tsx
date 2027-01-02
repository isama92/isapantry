import { useTranslation } from 'react-i18next'
import { useAuth } from '@/auth/useAuth'
import CurrentHousehold from '@/components/households/CurrentHousehold'
import ProductList from '@/components/products/ProductList'

export default function Home() {
  const { user } = useAuth()
  const { t } = useTranslation()
  return (
    <CurrentHousehold
      title={t('nav.pantry')}
      subtitle={t('home.greeting', { name: user?.first_name })}
    >
      {(household) => <ProductList householdId={household.id} />}
    </CurrentHousehold>
  )
}
