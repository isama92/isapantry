import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import ConfirmButton from '@/components/ConfirmButton'
import FormError from '@/components/FormError'
import { api, errorMessage } from '@/lib/api'
import { endpoints } from '@/lib/endpoints'
import type { ShoppingItem } from '@/lib/types'

const MAX_NAMES = 8

type Props = {
  householdId: number
  /** What is ticked and not a product. */
  things: ShoppingItem[]
  onCleared: () => void
}

/** Takes off what is in the basket and is not a product, because nothing else ever does. */
export default function ClearThings({ householdId, things, onCleared }: Props) {
  const { t } = useTranslation()
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  // As they were when the question opened, so that nothing goes that it did not name.
  const [asked, setAsked] = useState(things)

  async function clear() {
    setBusy(true)
    setError(null)
    try {
      await api.post(endpoints.shoppingList.clear(householdId), {
        thing_ids: asked.map(({ thing_id }) => thing_id),
      })
      onCleared()
    } catch (err) {
      setError(errorMessage(err, { 404: t('households.notFound') }))
    }
    setBusy(false)
  }

  const shown = asked.slice(0, MAX_NAMES).map(({ name }) => name)
  const names = shown.join(', ')
  const more = asked.length - shown.length
  return (
    <div className="flex flex-col items-start gap-2">
      <ConfirmButton
        variant="outline"
        label={t('shopping.clear', { count: things.length })}
        title={t('shopping.clearTitle', { count: asked.length })}
        text={t('shopping.clearText', {
          names: more ? t('shopping.andMore', { names, count: more }) : names,
        })}
        blocked={busy}
        onOpen={() => setAsked(things)}
        onConfirm={() => void clear()}
      />
      <FormError>{error}</FormError>
    </div>
  )
}
