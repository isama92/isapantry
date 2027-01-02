import { PencilIcon, PlusIcon } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useParams } from 'react-router'
import { toast } from 'sonner'
import FormError from '@/components/FormError'
import PageTitle from '@/components/PageTitle'
import PackList from '@/components/packs/PackList'
import { usePackSize } from '@/components/products/usePackSize'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { api, errorMessage } from '@/lib/api'
import { endpoints } from '@/lib/endpoints'
import { routes } from '@/lib/routes'
import { CAME_FROM_HERE } from '@/lib/useGoBack'
import { useHouseholdName } from '@/lib/useHouseholdName'
import { useOnReturn } from '@/lib/useOnReturn'
import { useProductStock } from '@/lib/useProductStock'

/** What is in the house of one product. */
export default function Product() {
  const { householdId = '', id = '' } = useParams()
  // The key starts over for another product, with what was loaded for this one.
  return <ProductPage key={`${householdId}/${id}`} householdId={householdId} id={id} />
}

function ProductPage({ householdId, id }: { householdId: string; id: string }) {
  const { t } = useTranslation()
  const packSize = usePackSize()
  const householdName = useHouseholdName(householdId)
  const { data, error: loadError, reload } = useProductStock(householdId, id)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useOnReturn(reload)

  if (!data && loadError) return <FormError>{loadError}</FormError>
  if (!data) return <p className="text-muted-foreground">{t('common.loading')}</p>
  const { product, stock } = data

  async function restore() {
    setBusy(true)
    setError(null)
    try {
      await api.patch(endpoints.products.byId(householdId, id), { is_archived: false })
      toast.success(t('products.restored'))
      reload()
    } catch (err) {
      setError(errorMessage(err, { 404: t('products.gone') }))
    } finally {
      setBusy(false)
    }
  }

  const size = product.pack_size && t('products.perPack', { size: packSize(product.pack_size) })
  return (
    <div className="flex flex-col gap-4 max-md:pb-17 max-md:[&_a]:scroll-mb-20">
      <PageTitle
        title={product.name}
        subtitle={[size, householdName].filter(Boolean).join('\n') || undefined}
      >
        {!product.is_archived && (
          <Button asChild variant="outline" size="icon">
            <Link
              to={routes.editProduct.to(householdId, id)}
              state={CAME_FROM_HERE}
              aria-label={t('products.editTitle')}
            >
              <PencilIcon aria-hidden />
            </Link>
          </Button>
        )}
      </PageTitle>
      <FormError>{loadError}</FormError>
      {product.is_archived && (
        <Card>
          <CardContent className="flex flex-col gap-4">
            <p>{t('products.isArchived')}</p>
            <FormError>{error}</FormError>
            <Button disabled={busy} onClick={() => void restore()}>
              {t('products.restore')}
            </Button>
          </CardContent>
        </Card>
      )}
      {stock.batches.length > 0 ? (
        <PackList stock={stock} to={(batch) => routes.changePacks.to(householdId, id, batch.id)} />
      ) : (
        <p className="px-2 text-muted-foreground">{t('packs.none')}</p>
      )}
      {!product.is_archived && (
        // Near the thumb on a phone, where the list of products has its search field.
        <div className="flex max-md:fixed max-md:inset-x-0 max-md:bottom-(--tabs-height) max-md:z-10 max-md:border-t max-md:bg-background max-md:px-3 max-md:py-2">
          <Button asChild className="max-md:flex-1">
            <Link to={routes.addPacks.to(householdId, id)} state={CAME_FROM_HERE}>
              <PlusIcon aria-hidden />
              {t('packs.addTitle')}
            </Link>
          </Button>
        </div>
      )}
    </div>
  )
}
