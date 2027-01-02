import { useTranslation } from 'react-i18next'
import { useParams } from 'react-router'
import PageTitle from '@/components/PageTitle'
import ProductList from '@/components/products/ProductList'
import { useHouseholdName } from '@/lib/useHouseholdName'

export default function ArchivedProducts() {
  const { householdId = '' } = useParams()
  const { t } = useTranslation()
  const householdName = useHouseholdName(householdId)
  return (
    <div className="flex flex-col gap-4">
      <PageTitle title={t('products.archivedTitle')} subtitle={householdName} />
      <ProductList key={householdId} householdId={householdId} archived />
    </div>
  )
}
