import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate, useParams } from 'react-router'
import { toast } from 'sonner'
import FormError from '@/components/FormError'
import PageTitle from '@/components/PageTitle'
import ProductForm from '@/components/products/ProductForm'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { api, errorMessage } from '@/lib/api'
import { endpoints } from '@/lib/endpoints'
import { routes } from '@/lib/routes'
import type { Product as ProductData } from '@/lib/types'
import { useHouseholdName } from '@/lib/useHouseholdName'
import { useLoad } from '@/lib/useLoad'

export default function Product() {
  const { householdId = '', id = '' } = useParams()
  // The key starts over for another product, with what was loaded or typed for this one.
  return <ProductPage key={`${householdId}/${id}`} householdId={householdId} id={id} />
}

function ProductPage({ householdId, id }: { householdId: string; id: string }) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const householdName = useHouseholdName(householdId)
  const path = endpoints.products.byId(householdId, id)
  const { data: loaded, error: loadError } = useLoad<ProductData>(path)
  const [restored, setRestored] = useState<ProductData | null>(null)
  const product = restored ?? loaded
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  if (!product) {
    if (!loadError) return <p className="text-muted-foreground">{t('common.loading')}</p>
    // A 422 means that an id in the address is not a number.
    const notFound = t('products.notFound')
    return <FormError>{errorMessage(loadError, { 404: notFound, 422: notFound })}</FormError>
  }

  async function restore(productId: number) {
    const saved = await api.patch<ProductData>(endpoints.products.byId(householdId, productId), {
      is_archived: false,
    })
    toast.success(t('products.restored'))
    return saved
  }

  async function run(request: () => Promise<void>) {
    setBusy(true)
    setError(null)
    try {
      await request()
    } catch (err) {
      setError(errorMessage(err, { 404: t('products.gone') }))
    } finally {
      setBusy(false)
    }
  }

  if (product.is_archived) {
    return (
      <div className="flex flex-col gap-4">
        <PageTitle title={product.name} subtitle={householdName} />
        <Card>
          <CardContent className="flex flex-col gap-4">
            <p>{t('products.isArchived')}</p>
            <FormError>{error}</FormError>
            <Button
              disabled={busy}
              onClick={() => void run(async () => setRestored(await restore(product.id)))}
            >
              {t('products.restore')}
            </Button>
          </CardContent>
        </Card>
      </div>
    )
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
              const saved = await api.patch<ProductData>(path, payload)
              // Somebody else can archive it while this form is open.
              if (saved.is_archived) toast.warning(t('products.savedArchived'))
              else toast.success(t('products.saved'))
              await navigate(routes.home, { replace: true })
            }}
            onRestore={async (other) => {
              await restore(other)
              await navigate(routes.product.to(householdId, other), { replace: true })
            }}
          />
        </CardContent>
      </Card>
      <section className="flex flex-col items-start gap-3 px-2 pt-2">
        <p className="text-sm text-muted-foreground">{t('products.archiveText')}</p>
        <Button
          variant="outline"
          disabled={busy}
          onClick={() =>
            void run(async () => {
              await api.patch(path, { is_archived: true })
              toast.success(t('products.archived'))
              await navigate(routes.home, { replace: true })
            })
          }
        >
          {t('products.archive')}
        </Button>
        <FormError>{error}</FormError>
      </section>
    </div>
  )
}
