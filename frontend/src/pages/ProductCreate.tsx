import { useTranslation } from 'react-i18next'
import { useLocation, useNavigate, useParams } from 'react-router'
import { toast } from 'sonner'
import FormError from '@/components/FormError'
import PageTitle from '@/components/PageTitle'
import ProductForm from '@/components/products/ProductForm'
import { Card, CardContent } from '@/components/ui/card'
import { api } from '@/lib/api'
import { endpoints } from '@/lib/endpoints'
import { routes } from '@/lib/routes'
import type { Product } from '@/lib/types'
import { useGoBack } from '@/lib/useGoBack'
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
  const goBack = useGoBack(routes.home)
  // What somebody searched for without finding it.
  const { state } = useLocation() as { state: { name?: string } | null }
  const householdName = useHouseholdName(householdId)

  return (
    <div className="flex flex-col gap-4">
      <PageTitle title={t('products.newTitle')} subtitle={householdName} />
      <Card>
        <CardContent>
          <ProductForm
            name={state?.name}
            submitLabel={t('products.create')}
            onSave={async (payload) => {
              const added = await api.post<Product>(endpoints.products.root(householdId), payload)
              toast.success(t('products.created'))
              // There is nothing of it in the house yet, and this page is where to add that.
              await navigate(routes.product.to(householdId, added.id), { replace: true })
            }}
            onRestore={async (id) => {
              await api.patch(endpoints.products.byId(householdId, id), { is_archived: false })
              toast.success(t('products.restored'))
              await navigate(routes.product.to(householdId, id), { replace: true })
            }}
            onCancel={goBack}
          />
        </CardContent>
      </Card>
    </div>
  )
}
