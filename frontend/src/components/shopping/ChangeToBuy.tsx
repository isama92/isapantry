import { useState, type SubmitEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import Field from '@/components/Field'
import FormError from '@/components/FormError'
import StepButton from '@/components/shopping/StepButton'
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { packsInWords } from '@/lib/amount'
import { ApiError, errorMessage } from '@/lib/api'
import { routes } from '@/lib/routes'
import { saveToBuy } from '@/lib/shopping'
import type { ShoppingItem } from '@/lib/types'
import { CAME_FROM_HERE } from '@/lib/useGoBack'

type Props = {
  householdId: number
  item: ShoppingItem
  /** Somebody else took it off in the meantime. */
  onGone: () => void
  onClose: () => void
}

/** How many to buy. Off the list too, unless there is less than the minimum. */
export default function ChangeToBuy({ householdId, item, onGone, onClose }: Props) {
  const { t } = useTranslation()
  // Without a trigger the dialog does not know where the focus was.
  const [opener] = useState(() => document.activeElement as HTMLElement | null)
  const [typed, setTyped] = useState(String(item.quantity ?? ''))
  const [typing, setTyping] = useState(false)
  const [invalid, setInvalid] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const { needed, minimum, product_id } = item
  const quantity = /^[1-9]\d{0,2}$/.test(typed.trim()) ? Number(typed) : null
  const isProduct = product_id !== null

  async function save(next: number | null | 'off') {
    if (saving) return
    setSaving(true)
    setError(null)
    try {
      await saveToBuy(householdId, item, next)
      onClose()
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) return onGone()
      setError(errorMessage(err))
      setSaving(false)
    }
  }

  function onSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    // Empty is as many as the minimum needs, or any amount.
    const isEmpty = typed.trim() === ''
    const problem =
      quantity === null && !isEmpty
        ? t('shopping.invalidCount')
        : quantity !== null && needed !== null && quantity < needed
          ? t('shopping.tooFew', { packs: t('products.packs', { count: needed }) })
          : null
    setInvalid(problem)
    if (problem) event.currentTarget.querySelector<HTMLInputElement>('input')!.focus()
    else void save(isEmpty ? needed : quantity)
  }

  const type = (value: string) => {
    setInvalid(null)
    setTyped(value)
  }
  const buttons = { item, quantity, onQuantity: (next: number) => type(String(next)) }
  return (
    <AlertDialog open onOpenChange={(open) => !open && !saving && onClose()}>
      <AlertDialogContent
        aria-describedby={undefined}
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          opener?.focus()
        }}
        // At the bottom of a phone, near the thumb. Somebody who types needs it at the top, because
        // the keyboard covers the bottom.
        className={`max-h-dvh overflow-y-auto wrap-anywhere max-sm:data-[size=default]:max-w-none max-sm:translate-y-0 ${
          typing
            ? 'max-sm:top-0 max-sm:rounded-t-none max-sm:border-t-0 max-sm:pt-[calc(1rem+env(safe-area-inset-top))]'
            : 'max-sm:top-auto max-sm:bottom-0 max-sm:rounded-b-none max-sm:pb-[calc(1rem+env(safe-area-inset-bottom))]'
        }`}
      >
        <AlertDialogHeader className="place-items-start text-left">
          <AlertDialogTitle>{item.name}</AlertDialogTitle>
          {minimum && (
            <p className="text-muted-foreground">
              {t('shopping.always', { packs: packsInWords(minimum, t) })}
            </p>
          )}
        </AlertDialogHeader>
        <form className="flex flex-col gap-3" onSubmit={onSubmit}>
          <Field
            label={isProduct ? t('packs.quantity') : t('shopping.howMany')}
            hint={needed === null ? t('shopping.optionalHint') : undefined}
            error={invalid}
            inputMode="numeric"
            autoComplete="off"
            enterKeyHint="done"
            maxLength={3}
            className="text-center"
            value={typed}
            onValue={type}
            onFocus={() => setTyping(true)}
            before={<StepButton {...buttons} step={-1} />}
          >
            <StepButton {...buttons} step={1} />
          </Field>
          <FormError>{error}</FormError>
          <Button type="submit" aria-disabled={saving} className="aria-disabled:opacity-50">
            {t('common.save')}
          </Button>
        </form>
        {needed === null ? (
          <Button
            variant="outline"
            aria-disabled={saving}
            className="aria-disabled:opacity-50"
            onClick={() => void save('off')}
          >
            {t('shopping.takeOff')}
          </Button>
        ) : (
          <Button asChild variant="outline">
            <Link to={routes.editProduct.to(householdId, product_id!)} state={CAME_FROM_HERE}>
              {t('shopping.changeMinimum')}
            </Link>
          </Button>
        )}
        <AlertDialogCancel variant="ghost">{t('common.cancel')}</AlertDialogCancel>
      </AlertDialogContent>
    </AlertDialog>
  )
}
