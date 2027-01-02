import { useTranslation } from 'react-i18next'
import CurrentHousehold from '@/components/households/CurrentHousehold'
import ToBuy from '@/components/shopping/ToBuy'

/** What to buy. */
export default function ShoppingList() {
  const { t } = useTranslation()
  return (
    <CurrentHousehold title={t('shopping.title')}>
      {(household) => <ToBuy householdId={household.id} />}
    </CurrentHousehold>
  )
}
