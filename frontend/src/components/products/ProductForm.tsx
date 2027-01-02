import { ChevronDownIcon } from 'lucide-react'
import { useState, type SubmitEvent } from 'react'
import { useTranslation } from 'react-i18next'
import Field from '@/components/Field'
import FormError from '@/components/FormError'
import { Button } from '@/components/ui/button'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { parseAmount, showAmount, showPacks } from '@/lib/amount'
import { ApiError, errorMessage } from '@/lib/api'
import type { Product, ProductPayload } from '@/lib/types'

// The same set as PackLabel in backend/app/models/product.py.
const PACK_LABELS = ['g', 'kg', 'ml', 'l', 'pieces']

const DAYS = /^0*[1-9]\d{0,3}$/

type Problem = { field: 'size' | 'minimum' | 'days' | 'opened'; text: string }

type Props = {
  /** The product to edit, or nothing for a new one. */
  product?: Product
  /** To start a new one with. */
  name?: string
  submitLabel: string
  /** Gets only what changed. Has to leave the page when it succeeds. */
  onSave: (payload: Partial<ProductPayload>) => Promise<void>
  /** Brings back the archived product that already has this name. */
  onRestore: (id: number) => Promise<void>
  onCancel: () => void
}

/** One field, and four optional ones behind a line that says what they are. */
export default function ProductForm({
  product,
  name: suggested = '',
  submitLabel,
  onSave,
  onRestore,
  onCancel,
}: Props) {
  const { t, i18n } = useTranslation()
  const shown = (amount?: string | null) => (amount ? showAmount(amount, i18n.language) : '')
  const [name, setName] = useState(product?.name ?? suggested)
  const [size, setSize] = useState(() => shown(product?.pack_size?.amount))
  const [label, setLabel] = useState(product?.pack_size?.label ?? PACK_LABELS[0])
  const [minimum, setMinimum] = useState(() => shown(product?.minimum_stock))
  const [days, setDays] = useState(product?.shelf_life_days?.toString() ?? '')
  const [opened, setOpened] = useState(product?.opened_shelf_life_days?.toString() ?? '')
  const [hasDetails] = useState(Boolean(size || minimum || days || opened))
  const [error, setError] = useState<string | null>(null)
  const [invalid, setInvalid] = useState<Problem | null>(null)
  const [archivedId, setArchivedId] = useState<number | null>(null)
  const [saving, setSaving] = useState(false)

  const minimumAmount = parseAmount(minimum)
  // A label that this version does not know stays what it is.
  const labels = PACK_LABELS.includes(label) ? PACK_LABELS : [...PACK_LABELS, label]

  const problem = (field: Problem['field']) => (invalid?.field === field ? invalid.text : null)
  const typing = (set: (value: string) => void) => (value: string) => {
    setInvalid(null)
    set(value)
  }

  /** What was typed, or the first field that makes no sense. */
  function read(): { payload: ProductPayload } | Problem {
    const amount = parseAmount(size)
    if (size.trim() && !amount) return { field: 'size', text: t('errors.invalidAmount') }
    if (minimum.trim() && !minimumAmount)
      return { field: 'minimum', text: t('errors.invalidAmount') }
    if (days.trim() && !DAYS.test(days.trim()))
      return { field: 'days', text: t('errors.invalidDays') }
    if (opened.trim() && !DAYS.test(opened.trim()))
      return { field: 'opened', text: t('errors.invalidDays') }
    return {
      payload: {
        name,
        pack_size: amount ? { amount, label } : null,
        minimum_stock: minimumAmount,
        shelf_life_days: days.trim() ? Number(days) : null,
        opened_shelf_life_days: opened.trim() ? Number(opened) : null,
      },
    }
  }

  async function run(request: () => Promise<void>) {
    setSaving(true)
    setError(null)
    setInvalid(null)
    setArchivedId(null)
    try {
      await request()
    } catch (err) {
      const body = err instanceof ApiError && err.status === 409 ? err.body : null
      const id = (body as { archived_product_id?: number | null } | null)?.archived_product_id
      setArchivedId(id ?? null)
      setError(
        errorMessage(err, {
          404: t('products.gone'),
          409: id ? t('products.nameArchived') : t('products.nameTaken'),
        }),
      )
      setSaving(false)
    }
  }

  function onSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const result = read()
    if ('field' in result) {
      setError(null)
      setInvalid(result)
      setArchivedId(null)
      // It may be folded away, and then it cannot get the focus.
      form.querySelector('details')!.open = true
      form.querySelector<HTMLInputElement>(`[name="${result.field}"]`)!.focus()
      return
    }
    const changed = Object.entries(result.payload).filter(
      ([field, value]) =>
        JSON.stringify(value) !== JSON.stringify(product?.[field as keyof ProductPayload] ?? null),
    )
    void run(() => onSave(Object.fromEntries(changed)))
  }

  return (
    <form className="flex flex-col gap-4" onSubmit={onSubmit}>
      <Field
        label={t('products.name')}
        name="name"
        autoComplete="off"
        autoFocus={!product}
        enterKeyHint="done"
        required
        maxLength={255}
        value={name}
        onValue={setName}
      />
      <details className="group" open={hasDetails}>
        <summary className="flex min-h-12.5 cursor-pointer list-none items-center justify-between gap-3 rounded-xl font-semibold [&::-webkit-details-marker]:hidden">
          <span>
            {t('products.details')}{' '}
            <span className="font-normal text-muted-foreground">{t('products.optional')}</span>
          </span>
          <ChevronDownIcon
            aria-hidden
            className="size-5 shrink-0 text-muted-foreground group-open:rotate-180"
          />
        </summary>
        <div className="flex flex-col gap-5 pt-3 pb-1">
          <Field
            label={t('products.packSize')}
            name="size"
            inputMode="decimal"
            autoComplete="off"
            error={problem('size')}
            value={size}
            onValue={typing(setSize)}
          >
            <NativeSelect
              aria-label={t('products.packLabel')}
              className="w-32 shrink-0"
              value={label}
              onChange={(event) => setLabel(event.target.value)}
            >
              {labels.map((option) => (
                <NativeSelectOption key={option} value={option}>
                  {option === 'pieces' ? t('products.piecesLabel') : option}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </Field>
          <Field
            label={t('products.minimum')}
            name="minimum"
            hint={
              minimumAmount
                ? showPacks(minimumAmount, t)
                : t('products.minimumHint', { half: shown('0.5') })
            }
            inputMode="decimal"
            autoComplete="off"
            error={problem('minimum')}
            value={minimum}
            onValue={typing(setMinimum)}
          >
            <span aria-hidden className="w-32 shrink-0 text-muted-foreground">
              {t('products.packsWord')}
            </span>
          </Field>
          <Field
            label={t('products.shelfLife')}
            name="days"
            hint={t('products.shelfLifeHint')}
            inputMode="numeric"
            autoComplete="off"
            error={problem('days')}
            value={days}
            onValue={typing(setDays)}
          >
            <span aria-hidden className="w-32 shrink-0 text-muted-foreground">
              {t('products.daysWord')}
            </span>
          </Field>
          <Field
            label={t('products.openedShelfLife')}
            name="opened"
            hint={t('products.openedShelfLifeHint')}
            inputMode="numeric"
            autoComplete="off"
            error={problem('opened')}
            value={opened}
            onValue={typing(setOpened)}
          >
            <span aria-hidden className="w-32 shrink-0 text-muted-foreground">
              {t('products.daysWord')}
            </span>
          </Field>
        </div>
      </details>
      <FormError>{error}</FormError>
      {archivedId !== null && (
        <Button
          type="button"
          variant="outline"
          disabled={saving}
          onClick={() => void run(() => onRestore(archivedId))}
        >
          {t('products.restore')}
        </Button>
      )}
      <div className="flex gap-2">
        <Button type="submit" className="flex-1" disabled={saving}>
          {saving ? t('common.saving') : submitLabel}
        </Button>
        <Button type="button" variant="ghost" disabled={saving} onClick={onCancel}>
          {t('common.cancel')}
        </Button>
      </div>
    </form>
  )
}
