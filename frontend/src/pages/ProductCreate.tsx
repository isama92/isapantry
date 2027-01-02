import { useTranslation } from 'react-i18next'
import { useNavigate, useParams } from 'react-router'
import { toast } from 'sonner'
import FormError from '@/components/FormError'
import PageTitle from '@/components/PageTitle'
import ProductForm from '@/components/products/ProductForm'
import { Card, CardContent } from '@/components/ui/card'
import { api } from '@/lib/api'
import { endpoints } from '@/lib/endpoints'
import { routes } from '@/lib/routes'
import { useHouseholdName } from '@/lib/useHouseholdName'

export default function ProductCreate() {
  const { householdId = '' } = useParams()
  const { t } = useTranslation()
  if (!/^\d+$/.test(householdId)) return <FormError>{t('households.notFound')}</FormError>
  // The key starts over for another household, or what was typed for one would go to the other.
  return <NewProduct key={householdId} householdId={householdId} />
}

function NewProduct({ householdId }: { householdId: string }) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const householdName = useHouseholdName(householdId)

  return (
    <div className="flex flex-col gap-4">
      <PageTitle title={t('products.newTitle')} subtitle={householdName} />
      <Card>
        <CardContent>
          <ProductForm
            submitLabel={t('products.create')}
            onSave={async (payload) => {
              await api.post(endpoints.products.root(householdId), payload)
              toast.success(t('products.created'))
              await navigate(routes.home, { replace: true })
            }}
            onRestore={async (id) => {
              await api.patch(endpoints.products.byId(householdId, id), { is_archived: false })
              toast.success(t('products.restored'))
              await navigate(routes.product.to(householdId, id), { replace: true })
            }}
            onCancel={() => void navigate(routes.home)}
          />
        </CardContent>
      </Card>
    </div>
  )
}
