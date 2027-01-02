import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useParams } from 'react-router'
import { toast } from 'sonner'
import ConfirmButton from '@/components/ConfirmButton'
import FormError from '@/components/FormError'
import PageTitle from '@/components/PageTitle'
import OpenPack from '@/components/packs/OpenPack'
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

export default function ChangePacks() {
  const { householdId = '', id = '', batchId = '' } = useParams()
  // The key starts over for other packs, or what was typed for these would go to them.
  return (
    <ChangePage
      key={`${householdId}/${id}/${batchId}`}
      householdId={householdId}
      id={id}
      batchId={batchId}
    />
  )
}

function ChangePage({
  householdId,
  id,
  batchId,
}: {
  householdId: string
  id: string
  batchId: string
}) {
  const { t } = useTranslation()
  const goBack = useGoBack(routes.product.to(householdId, id))
  const householdName = useHouseholdName(householdId)
  const { data, error: loadError, reload } = useProductStock(householdId, id)
  const locations = useLoad<LocationInList[]>(endpoints.locations.root(householdId))
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useOnReturn(reload)

  // A reload that fails takes nothing away that somebody typed.
  if (!data && loadError) return <FormError>{loadError}</FormError>
  if (locations.error) return <FormError>{errorMessage(locations.error)}</FormError>
  if (!data || !locations.data)
    return <p className="text-muted-foreground">{t('common.loading')}</p>
  const { product, stock } = data
  const batch = stock.batches.find((one) => String(one.id) === batchId)
  if (!batch) return <FormError>{t('packs.gone')}</FormError>
  const path = endpoints.batches.byId(householdId, batch.id)

  async function remove() {
    setBusy(true)
    setError(null)
    try {
      await api.delete(path)
      toast.success(t('packs.removed'))
      goBack()
    } catch (err) {
      setError(errorMessage(err, { 404: t('packs.gone') }))
      setBusy(false)
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <PageTitle
        title={t('packs.changeTitle')}
        subtitle={[product.name, householdName].filter(Boolean).join('\n')}
      />
      <PackForm
        householdId={householdId}
        locations={locations.data}
        today={stock.today}
        batch={batch}
        submitLabel={t('common.save')}
        conflict={t('packs.changed')}
        onSave={async (_, changed) => {
          // Somebody else may have changed the rest since, and sending it would undo that.
          if (Object.keys(changed).length > 0) {
            await api.patch(path, changed)
            toast.success(t('packs.saved'))
          }
          goBack()
        }}
        onCancel={goBack}
        blocked={busy}
      >
        {({ unsaved, saving }) => (
          <>
            {!batch.opened_on && (
              <OpenPack
                path={endpoints.batches.open(householdId, batch.id)}
                product={product}
                batch={batch}
                blocked={unsaved}
                onOpened={() => {
                  toast.success(t('packs.opened'))
                  goBack()
                }}
              />
            )}
            <section className="flex flex-col items-start gap-3 px-2 pt-2">
              <p className="text-sm text-muted-foreground">{t('packs.removeText')}</p>
              {/* Never disabled, because it gets the focus back when the question closes. */}
              <ConfirmButton
                variant="destructive"
                label={t('packs.remove')}
                title={t('packs.removeTitle', { name: product.name })}
                text={t('packs.removeQuestion')}
                blocked={busy || saving}
                onConfirm={() => void remove()}
              />
              <FormError>{error}</FormError>
            </section>
          </>
        )}
      </PackForm>
    </div>
  )
}
