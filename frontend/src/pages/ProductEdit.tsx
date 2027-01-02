import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Navigate, useNavigate, useParams } from 'react-router'
import { toast } from 'sonner'
import ConfirmButton from '@/components/ConfirmButton'
import FormError from '@/components/FormError'
import PageTitle from '@/components/PageTitle'
import ProductForm from '@/components/products/ProductForm'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { api, errorMessage } from '@/lib/api'
import { endpoints } from '@/lib/endpoints'
import { routes } from '@/lib/routes'
import type { Product } from '@/lib/types'
import { useGoBack } from '@/lib/useGoBack'
import { useHouseholdName } from '@/lib/useHouseholdName'
import { useProductStock } from '@/lib/useProductStock'

/** The settings of one product. */
export default function ProductEdit() {
  const { householdId = '', id = '' } = useParams()
  // The key starts over for another product, with what was loaded or typed for this one.
  return <EditPage key={`${householdId}/${id}`} householdId={householdId} id={id} />
}

function EditPage({ householdId, id }: { householdId: string; id: string }) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const goBack = useGoBack(routes.product.to(householdId, id))
  const householdName = useHouseholdName(householdId)
  const { data, error: loadError } = useProductStock(householdId, id)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  if (loadError) return <FormError>{loadError}</FormError>
  if (!data) return <p className="text-muted-foreground">{t('common.loading')}</p>
  const { product, stock } = data
  // That page offers to bring it back.
  if (product.is_archived) return <Navigate to={routes.product.to(householdId, id)} replace />
  const path = endpoints.products.byId(householdId, id)

  async function archive() {
    setBusy(true)
    setError(null)
    try {
      await api.patch(path, { is_archived: true })
      toast.success(t('products.archived'))
      await navigate(routes.home, { replace: true })
    } catch (err) {
      setError(errorMessage(err, { 404: t('products.gone') }))
      setBusy(false)
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <PageTitle title={t('products.editTitle')} subtitle={householdName} />
      <Card>
        <CardContent>
          <ProductForm
            product={product}
            submitLabel={t('common.save')}
            onSave={async (payload) => {
              const saved = await api.patch<Product>(path, payload)
              // Somebody else can archive it while this form is open.
              if (saved.is_archived) toast.warning(t('products.savedArchived'))
              else toast.success(t('products.saved'))
              goBack()
            }}
            onRestore={async (other) => {
              await api.patch(endpoints.products.byId(householdId, other), { is_archived: false })
              toast.success(t('products.restored'))
              await navigate(routes.product.to(householdId, other), { replace: true })
            }}
            onCancel={goBack}
          />
        </CardContent>
      </Card>
      <section className="flex flex-col items-start gap-3 px-2 pt-2">
        <p className="text-sm text-muted-foreground">{t('products.archiveText')}</p>
        {stock.batches.length > 0 ? (
          <ConfirmButton
            variant="outline"
            label={t('products.archive')}
            title={t('products.archiveTitle', { name: product.name })}
            text={t('products.archiveStock')}
            blocked={busy}
            onConfirm={() => void archive()}
          />
        ) : (
          <Button variant="outline" disabled={busy} onClick={() => void archive()}>
            {t('products.archive')}
          </Button>
        )}
        <FormError>{error}</FormError>
      </section>
    </div>
  )
}
