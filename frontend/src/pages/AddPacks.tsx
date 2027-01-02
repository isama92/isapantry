import { useTranslation } from 'react-i18next'
import { Navigate, useLocation, useParams } from 'react-router'
import { toast } from 'sonner'
import FormError from '@/components/FormError'
import PageTitle from '@/components/PageTitle'
import PackForm from '@/components/packs/PackForm'
import { api, errorMessage } from '@/lib/api'
import { endpoints } from '@/lib/endpoints'
import { routes } from '@/lib/routes'
import type { LocationInList } from '@/lib/types'
import { useGoBack } from '@/lib/useGoBack'
import { useHouseholdName } from '@/lib/useHouseholdName'
import { useLoad } from '@/lib/useLoad'
import { useOnReturn } from '@/lib/useOnReturn'
import { useProductStock } from '@/lib/useProductStock'

export default function AddPacks() {
  const { householdId = '', id = '' } = useParams()
  // The key starts over for another product, or what was typed for one would go to the other.
  return <AddPage key={`${householdId}/${id}`} householdId={householdId} id={id} />
}

function AddPage({ householdId, id }: { householdId: string; id: string }) {
  const { t } = useTranslation()
  const goBack = useGoBack(routes.product.to(householdId, id))
  // From the shopping list, which knows how many were to buy.
  const { state } = useLocation() as { state: { quantity?: string } | null }
  const householdName = useHouseholdName(householdId)
  const { data, error, reload } = useProductStock(householdId, id)
  const locations = useLoad<LocationInList[]>(endpoints.locations.root(householdId))

  useOnReturn(reload)

  // A reload that fails takes nothing away that somebody typed.
  if (!data && error) return <FormError>{error}</FormError>
  if (locations.error) return <FormError>{errorMessage(locations.error)}</FormError>
  if (!data || !locations.data)
    return <p className="text-muted-foreground">{t('common.loading')}</p>
  const { product, stock } = data
  // Nobody adds to an archived product. That page offers to bring it back.
  if (product.is_archived) return <Navigate to={routes.product.to(householdId, id)} replace />

  return (
    <div className="flex flex-col gap-4">
      <PageTitle
        title={t('packs.addTitle')}
        subtitle={[product.name, householdName].filter(Boolean).join('\n')}
      />
      <PackForm
        householdId={householdId}
        locations={locations.data}
        today={stock.today}
        quantity={state?.quantity}
        suggestion={
          stock.suggested_expires_on
            ? {
                day: stock.suggested_expires_on,
                reason: t('packs.suggested', { count: product.shelf_life_days ?? 0 }),
              }
            : null
        }
        submitLabel={t('packs.add')}
        conflict={t('packs.archived')}
        onSave={async (values) => {
          await api.post(endpoints.batches.root(householdId), { product_id: product.id, ...values })
          toast.success(t('packs.added'))
          goBack()
        }}
        onCancel={goBack}
      />
    </div>
  )
}
