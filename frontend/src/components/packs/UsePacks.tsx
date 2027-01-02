import { Trash2Icon, UtensilsIcon } from 'lucide-react'
import { useState, type SubmitEvent } from 'react'
import { useTranslation } from 'react-i18next'
import FormError from '@/components/FormError'
import PackDetails from '@/components/packs/PackDetails'
import PacksField from '@/components/packs/PacksField'
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { isMore, packsInWords, parseAmount, showAmount, showPacks, takeAmount } from '@/lib/amount'
import { ApiError, errorMessage } from '@/lib/api'
import type { Batch, StockUse } from '@/lib/types'
import { firstPack } from '@/lib/firstPack'
import { isUnsure, useStockUse } from '@/lib/useStockUse'

type Props = {
  householdId: string
  product: { id: number; name: string }
  today: string
  /**
   * The packs to take from, or to start with. They are as they were when somebody asked for this, so
   * that the same button is the same request.
   */
  batch: Batch
  /** How much there is of the product, for an amount that goes on in the next packs. Without it only
   * the `batch` counts. */
  total?: string
  /** Whether there are other packs of the product. */
  hasOthers: boolean
  onDone: () => void
  /** Somebody changed the picked packs, so nothing here is right any more. */
  onChanged: () => void
  /** With whether something may have worked without an answer. */
  onClose: (mayHaveWorked: boolean) => void
}

const PARTS = [
  ['0.25', 'use.quarter'],
  ['0.5', 'use.half'],
  ['0.75', 'use.threeQuarters'],
] as const

/** Asks how much somebody uses or throws away. A tap on an amount does it. */
export default function UsePacks({
  householdId,
  product,
  today,
  batch,
  total,
  hasOthers,
  onDone,
  onChanged,
  onClose,
}: Props) {
  const { t, i18n } = useTranslation()
  // Of its own, because the same amount in a question that is opened again is another request.
  const { send } = useStockUse(householdId, product.id)
  // Without a trigger the dialog does not know where the focus was.
  const [opener] = useState(() => document.activeElement as HTMLElement | null)
  // What got no answer. Only that can be sent again from here.
  const [lost, setLost] = useState<string | null>(null)
  const [kind, setKind] = useState<StockUse['kind']>('used')
  const [typing, setTyping] = useState(false)
  const [quantity, setQuantity] = useState('1')
  const [invalid, setInvalid] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const first = firstPack(batch)
  const several = isMore(batch.quantity, '1')
  const available = total ?? batch.quantity
  const choices = [
    ...PARTS.filter(([part]) => isMore(first, part)).map(
      ([part, label]) => [part, t(label)] as const,
    ),
    [first, first === '1' ? t('use.onePack') : several ? t('use.finish') : t('use.all')] as const,
  ]

  /** What stays in the row, and a percentage by itself only when that is about its one pack. */
  function leaves(part: string) {
    const left = takeAmount(batch.quantity, part)
    if (!left) return hasOthers ? t('use.leavesOthers') : t('use.finishes')
    const [whole, decimals = ''] = left.split('.')
    return several
      ? t('use.leaves', { count: Number(whole) + (decimals ? 1 : 0), packs: showPacks(left, t) })
      : t('use.leavesPart', { percent: Number(decimals.padEnd(2, '0')) })
  }

  async function take(amount: string, from: Batch | null) {
    if (saving) return
    const use: StockUse = {
      kind,
      quantity: amount,
      ...(from && { batch: { id: from.id, quantity_was: from.quantity } }),
    }
    // The one before may have worked, and then this one would come on top of it.
    if (lost && JSON.stringify(use) !== lost) return onClose(true)
    setSaving(true)
    setError(null)
    try {
      await send(use)
      onDone()
    } catch (err) {
      if (from && err instanceof ApiError && [404, 409].includes(err.status)) return onChanged()
      const left = err instanceof ApiError && (err.body as { available?: string | null } | null)
      if (isUnsure(err)) setLost(JSON.stringify(use))
      setError(
        isUnsure(err)
          ? t('use.unsure')
          : errorMessage(err, {
              404: t('products.gone'),
              409: tooMuch((left && left.available) || '0'),
            }),
      )
      setSaving(false)
    }
  }

  const tooMuch = (there: string) =>
    there === '0' ? t('use.nothing') : t('use.tooMuch', { packs: packsInWords(there, t) })

  function onSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    const amount = parseAmount(quantity)
    const problem = !amount
      ? t('errors.invalidAmount')
      : isMore(amount, available)
        ? tooMuch(available)
        : null
    setInvalid(problem)
    if (!amount || problem) {
      event.currentTarget.querySelector<HTMLInputElement>('[name="quantity"]')!.focus()
      return
    }
    void take(amount, total === undefined ? batch : null)
  }

  return (
    <AlertDialog open onOpenChange={(open) => !open && !saving && onClose(lost !== null)}>
      <AlertDialogContent
        aria-describedby={undefined}
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          opener?.focus()
        }}
        // At the bottom of a phone, near the thumb. With the field it goes to the top, because the
        // keyboard covers the bottom.
        className={`max-h-dvh overflow-y-auto wrap-anywhere max-sm:data-[size=default]:max-w-none max-sm:translate-y-0 ${
          typing
            ? 'max-sm:top-0 max-sm:rounded-t-none max-sm:border-t-0 max-sm:pt-[calc(1rem+env(safe-area-inset-top))]'
            : 'max-sm:top-auto max-sm:bottom-0 max-sm:rounded-b-none max-sm:pb-[calc(1rem+env(safe-area-inset-bottom))]'
        }`}
      >
        <AlertDialogHeader className="place-items-start text-left">
          <AlertDialogTitle>{t('use.title', { name: product.name })}</AlertDialogTitle>
          <p className="text-sm text-muted-foreground">
            {total === undefined ? t('use.from') : t('use.firstFrom')}
          </p>
          <PackDetails batch={batch} today={today} />
        </AlertDialogHeader>
        <fieldset className="grid grid-cols-2 gap-1 rounded-[0.875rem] border-[1.5px] border-input p-1">
          <legend className="sr-only">{t('use.kind')}</legend>
          {(
            [
              ['used', t('use.use'), UtensilsIcon],
              ['thrown_away', t('use.throwAway'), Trash2Icon],
            ] as const
          ).map(([value, label, Icon]) => (
            <label
              key={value}
              className="flex min-h-11 items-center justify-center gap-2 rounded-[0.625rem] border-[1.5px] border-transparent px-2 font-semibold has-checked:border-primary-strong has-checked:bg-primary-tint has-focus-visible:outline-3 has-focus-visible:outline-ring"
            >
              <input
                type="radio"
                name="kind"
                className="sr-only"
                checked={kind === value}
                onChange={() => setKind(value)}
              />
              <Icon aria-hidden className="size-5 shrink-0" />
              {label}
            </label>
          ))}
        </fieldset>
        <div className="grid grid-cols-2 gap-2">
          {choices.map(([part, label]) => (
            <Button
              key={label}
              variant="outline"
              className="h-auto min-h-16 flex-col gap-0 px-2 py-2 whitespace-normal aria-disabled:opacity-50"
              aria-disabled={saving}
              onClick={() => void take(part, batch)}
            >
              {label}
              <span className="text-sm font-normal text-muted-foreground">{leaves(part)}</span>
            </Button>
          ))}
        </div>
        <FormError>{error}</FormError>
        {typing ? (
          <form className="flex flex-col gap-3" onSubmit={onSubmit}>
            <PacksField
              autoFocus
              label={t('use.amount')}
              hint={t('use.thereIs', {
                packs: packsInWords(available, t),
                half: showAmount('0.5', i18n.language),
              })}
              error={invalid}
              value={quantity}
              onValue={(value) => {
                setInvalid(null)
                setQuantity(value)
              }}
              max={available}
            />
            <Button type="submit" aria-disabled={saving} className="aria-disabled:opacity-50">
              {kind === 'used' ? t('use.use') : t('use.throwAway')}
            </Button>
          </form>
        ) : (
          <Button variant="ghost" onClick={() => setTyping(true)}>
            {t('use.another')}
          </Button>
        )}
        <AlertDialogCancel variant="ghost">{t('common.cancel')}</AlertDialogCancel>
      </AlertDialogContent>
    </AlertDialog>
  )
}
