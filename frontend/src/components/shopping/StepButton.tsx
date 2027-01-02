import { MinusIcon, PlusIcon, Trash2Icon } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import type { ShoppingItem } from '@/lib/types'

const MAX_TO_BUY = 999

type Props = {
  item: ShoppingItem
  quantity: number | null
  step: 1 | -1
  onQuantity: (quantity: number) => void
  /** With this, the button for one less takes the last one off the list, and looks like it. */
  onTakeOff?: () => void
}

/** One more or one less. Never less than what the minimum needs, because that stays on the list. */
export default function StepButton({ item, quantity, step, onQuantity, onTakeOff }: Props) {
  const { t } = useTranslation()
  const isProduct = item.product_id !== null
  // From an empty field, more starts at what the minimum needs.
  const next = Math.max((quantity ?? 0) + step, step === 1 ? (item.needed ?? 1) : -1)
  const isLast = step === -1 && next < 1 && item.needed === null
  const takesOff = isLast && onTakeOff !== undefined
  const isImpossible = !takesOff && (next < (item.needed ?? 1) || next > MAX_TO_BUY)
  const label = takesOff
    ? t('shopping.takeOff')
    : step === 1
      ? t(isProduct ? 'packs.more' : 'shopping.more')
      : t(isProduct ? 'packs.less' : 'shopping.less')
  const Icon = takesOff ? Trash2Icon : step === 1 ? PlusIcon : MinusIcon
  return (
    <Button
      type="button"
      variant="outline"
      size="icon"
      aria-label={label}
      // Not `disabled`, because that takes the focus away from somebody who just pressed it.
      aria-disabled={isImpossible}
      className="bg-card aria-disabled:opacity-50"
      // The focus stays in the field where somebody types, and so does the keyboard of a phone.
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => {
        if (takesOff) onTakeOff()
        else if (!isImpossible) onQuantity(next)
      }}
    >
      <Icon aria-hidden />
    </Button>
  )
}
