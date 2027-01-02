import { MinusIcon, PlusIcon } from 'lucide-react'
import { useId, useState, type ReactNode, type SubmitEvent } from 'react'
import { useTranslation } from 'react-i18next'
import DateField from '@/components/DateField'
import Field from '@/components/Field'
import FormError from '@/components/FormError'
import Optional from '@/components/Optional'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { parseAmount, showAmount, showPacks, stepAmount } from '@/lib/amount'
import { ApiError, api, errorMessage } from '@/lib/api'
import { showDay } from '@/lib/dates'
import { endpoints } from '@/lib/endpoints'
import type { Batch, BatchPayload, Location } from '@/lib/types'

/** Only what changed. */
export type BatchChange = Partial<BatchPayload> & { quantity_was?: string; opened?: false }

type Props = {
  householdId: string
  locations: Location[]
  today: string
  /** What to change, or nothing to add. */
  batch?: Batch
  /** A date to start with, and why this one. */
  suggestion?: { day: string; reason: string } | null
  submitLabel: string
  /** What a 409 means here. */
  conflict: string
  /** Has to leave the page when it succeeds. */
  onSave: (values: BatchPayload, changed: BatchChange) => Promise<void>
  onCancel: () => void
  /** While something else happens to these packs. */
  blocked?: boolean
  /** What else can be done with these packs. `unsaved` is whether something was typed. */
  children?: (form: { unsaved: boolean; saving: boolean }) => ReactNode
}

/** How many packs, and optionally until when and where. */
export default function PackForm({
  householdId,
  locations: loaded,
  today,
  batch: latest,
  suggestion,
  submitLabel,
  conflict,
  onSave,
  onCancel,
  blocked,
  children,
}: Props) {
  const { t, i18n } = useTranslation()
  const shown = (amount: string) => showAmount(amount, i18n.language)
  const whereId = useId()
  const openedId = useId()
  // What was there when the form opened, to know what changed. It stays when the page loads again.
  const [batch] = useState(latest)
  const [start] = useState({
    quantity: shown(batch?.quantity ?? '1'),
    day: batch?.expires_on ?? '',
    place: batch?.location?.id ?? null,
  })
  const [quantity, setQuantity] = useState(start.quantity)
  const [typedDay, setDay] = useState<string | null>(null)
  // Until somebody changes it, a new suggestion on another day takes the place of the old one.
  const day = typedDay ?? (batch ? start.day : (suggestion?.day ?? ''))
  const [place, setPlace] = useState(start.place)
  const [opened, setOpened] = useState(Boolean(batch?.opened_on))
  const [locations, setLocations] = useState(loaded)
  const [invalid, setInvalid] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const amount = parseAmount(quantity)
  const closing = Boolean(batch?.opened_on) && !opened
  const unsaved =
    quantity !== start.quantity || day !== start.day || place !== start.place || closing

  function typeQuantity(value: string) {
    setInvalid(null)
    setQuantity(value)
  }

  function stepButton(step: 1 | -1) {
    // Something that is no amount starts again at one.
    const next = amount || step === 1 ? stepAmount(amount, step) : null
    const impossible = !next || (opened && Number(next) > 1)
    return (
      <Button
        type="button"
        variant="outline"
        size="icon"
        aria-label={step === 1 ? t('packs.more') : t('packs.less')}
        // Not `disabled`, because that takes the focus away from somebody who just pressed it.
        aria-disabled={impossible}
        className="aria-disabled:opacity-50"
        onClick={() => !impossible && typeQuantity(shown(next))}
      >
        {step === 1 ? <PlusIcon aria-hidden /> : <MinusIcon aria-hidden />}
      </Button>
    )
  }

  /** Whether the chosen location was removed since this page opened. */
  async function lostLocation(): Promise<boolean> {
    if (place === null) return false
    try {
      const now = await api.get<Location[]>(endpoints.locations.root(householdId))
      if (now.some(({ id }) => id === place)) return false
      setLocations(now)
      setPlace(null)
      return true
    } catch {
      // The household is gone too, which the other message says.
      return false
    }
  }

  async function onSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    setError(null)
    const problem = !amount
      ? t('errors.invalidAmount')
      : opened && Number(amount) > 1
        ? t('packs.onePack')
        : null
    setInvalid(problem)
    if (!amount || problem) {
      form.querySelector<HTMLInputElement>('[name="quantity"]')!.focus()
      return
    }
    const values: BatchPayload = { quantity: amount, expires_on: day || null, location_id: place }
    const changed: BatchChange = {
      // With what it was, so that it is refused when somebody took or opened one in the meantime.
      ...(batch && amount !== batch.quantity && { quantity: amount, quantity_was: batch.quantity }),
      ...(day !== start.day && { expires_on: values.expires_on }),
      ...(place !== start.place && { location_id: place }),
      ...(closing && { opened: false }),
    }
    setSaving(true)
    try {
      await onSave(values, changed)
    } catch (err) {
      const lost = err instanceof ApiError && err.status === 404 && (await lostLocation())
      setError(
        errorMessage(err, {
          404: lost ? t('packs.locationGone') : batch ? t('packs.gone') : t('products.gone'),
          409: conflict,
        }),
      )
      setSaving(false)
    }
  }

  return (
    <>
      <Card>
        <CardContent>
          <form className="flex flex-col gap-5" onSubmit={(event) => void onSubmit(event)}>
            <Field
              label={t('packs.quantity')}
              name="quantity"
              inputMode="decimal"
              autoComplete="off"
              enterKeyHint="done"
              className="text-center"
              before={stepButton(-1)}
              error={invalid}
              hint={
                amount?.includes('.')
                  ? showPacks(amount, t)
                  : t('packs.quantityHint', { half: shown('0.5') })
              }
              value={quantity}
              onValue={typeQuantity}
            >
              {stepButton(1)}
            </Field>
            <DateField
              label={t('packs.expires')}
              hint={suggestion && day === suggestion.day ? suggestion.reason : undefined}
              value={day}
              onValue={setDay}
            />
            {(locations.length > 0 || place !== null) && (
              <div className="flex flex-col gap-2">
                <Label htmlFor={whereId}>
                  {t('packs.where')}
                  <Optional />
                </Label>
                <NativeSelect
                  id={whereId}
                  className="w-full"
                  value={place ?? ''}
                  onChange={(event) => setPlace(Number(event.target.value) || null)}
                >
                  <NativeSelectOption value="">{t('packs.nowhere')}</NativeSelectOption>
                  {locations.map(({ id, name }) => (
                    <NativeSelectOption key={id} value={id}>
                      {name}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              </div>
            )}
            {batch?.opened_on && (
              <div className="flex min-h-11 items-center gap-3">
                <Checkbox
                  id={openedId}
                  checked={opened}
                  onCheckedChange={(checked) => {
                    setInvalid(null)
                    setOpened(checked === true)
                  }}
                />
                <Label htmlFor={openedId}>
                  {t('packs.openedOn', { day: showDay(batch.opened_on, i18n.language, today) })}
                </Label>
              </div>
            )}
            <FormError>{error}</FormError>
            <div className="flex gap-2">
              <Button type="submit" className="flex-1" disabled={saving || blocked}>
                {saving ? t('common.saving') : submitLabel}
              </Button>
              {/* Not while it saves, or the page before this one shows what was there. */}
              <Button type="button" variant="ghost" disabled={saving || blocked} onClick={onCancel}>
                {t('common.cancel')}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>
      {children?.({ unsaved, saving })}
    </>
  )
}
