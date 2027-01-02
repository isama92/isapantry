import { PackageOpenIcon } from 'lucide-react'
import { useState, type SubmitEvent } from 'react'
import { useTranslation } from 'react-i18next'
import DateField from '@/components/DateField'
import FormError from '@/components/FormError'
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { api, errorMessage } from '@/lib/api'
import type { BatchInStock, Product } from '@/lib/types'

type Props = {
  path: string
  product: Product
  batch: BatchInStock
  /** What was typed on the page would get lost, so that has to be saved first. */
  blocked: boolean
  onOpened: () => void
}

/** Marks one pack as opened, after a question with its new date. */
export default function OpenPack({ path, product, batch, blocked, onOpened }: Props) {
  const { t } = useTranslation()
  const suggested = batch.expires_on_if_opened ?? ''
  const [asking, setAsking] = useState(false)
  const [typedDay, setDay] = useState<string | null>(null)
  // As in PackForm, for a question that is still there on another day.
  const day = typedDay ?? suggested
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  /** The same choice as `open_pack` in backend/app/api/v1/batches.py. */
  function which() {
    const [whole, decimals] = batch.quantity.split('.')
    const full = Number(whole)
    if (decimals && full > 0)
      return t('packs.openPart', { count: full, percent: Number(decimals.padEnd(2, '0')) })
    return full > 1 ? t('packs.openFull', { count: full - 1 }) : t('packs.openOnly')
  }

  function reason() {
    if (!suggested || day !== suggested) return undefined
    const days = product.opened_shelf_life_days
    return days === null || suggested === batch.expires_on
      ? t('packs.sameDate')
      : t('packs.openSuggested', { count: days })
  }

  async function onSubmit(event: SubmitEvent) {
    event.preventDefault()
    setSaving(true)
    setError(null)
    try {
      await api.post(path, { quantity_was: batch.quantity, expires_on: day || null })
      onOpened()
    } catch (err) {
      setError(errorMessage(err, { 404: t('packs.gone'), 409: t('packs.changed') }))
      setSaving(false)
    }
  }

  return (
    <section className="flex flex-col items-start gap-3 px-2 pt-2">
      <p role="status" className="text-sm text-muted-foreground">
        {blocked ? t('packs.openUnsaved') : t('packs.openText')}
      </p>
      <AlertDialog
        open={asking}
        onOpenChange={(open) => {
          if (saving) return
          setDay(null)
          setError(null)
          setAsking(open)
        }}
      >
        <AlertDialogTrigger asChild>
          <Button variant="outline" disabled={blocked}>
            <PackageOpenIcon aria-hidden />
            {t('packs.open')}
          </Button>
        </AlertDialogTrigger>
        {/* A long name without spaces would otherwise make the dialog wider than a phone. */}
        <AlertDialogContent className="wrap-anywhere">
          <form className="grid min-w-0 gap-4" onSubmit={(event) => void onSubmit(event)}>
            <AlertDialogHeader>
              <AlertDialogTitle>{t('packs.openTitle', { name: product.name })}</AlertDialogTitle>
              <AlertDialogDescription>{which()}</AlertDialogDescription>
            </AlertDialogHeader>
            <DateField
              label={t('packs.thenExpires')}
              hint={reason()}
              value={day}
              onValue={setDay}
            />
            <FormError>{error}</FormError>
            <AlertDialogFooter>
              <AlertDialogCancel type="button">{t('common.cancel')}</AlertDialogCancel>
              <Button type="submit" disabled={saving}>
                {t('packs.open')}
              </Button>
            </AlertDialogFooter>
          </form>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  )
}
