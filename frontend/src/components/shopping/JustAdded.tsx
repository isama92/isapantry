import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import FormError from '@/components/FormError'
import StepButton from '@/components/shopping/StepButton'
import { packsInWords } from '@/lib/amount'
import { ApiError, errorMessage } from '@/lib/api'
import { latestWins } from '@/lib/latestWins'
import { nextMoment } from '@/lib/moment'
import { keyOf, saveToBuy, showToBuy } from '@/lib/shopping'
import type { ShoppingItem } from '@/lib/types'

type Props = {
  householdId: number
  /** As the server answered when it was added, and when that was. */
  added: ShoppingItem
  addedAt: number
  /** The list, when it was asked for, and whether it has everything or is only one page. */
  listed: ShoppingItem[]
  sentAt: number
  isWhole: boolean
  /** After the list changed, or may have. */
  onChanged: () => void
  onTakenOff: () => void
}

type Amount = number | 'off' | null

/** What somebody just added, with how many to buy. Every press is saved. */
export default function JustAdded({
  householdId,
  added,
  addedAt,
  listed,
  sentAt,
  isWhole,
  onChanged,
  onTakenOff,
}: Props) {
  const { t } = useTranslation()
  const [send] = useState(() => latestWins<number | 'off'>())
  // What is known here. A list that was asked for after that knows better, because the pencil or the
  // other phone can change it too.
  const [known, setKnown] = useState<{ amount: Amount; at: number }>({
    amount: added.quantity,
    at: addedAt,
  })
  const before = useRef<Amount>(null)
  const [error, setError] = useState<string | null>(null)

  const found = listed.find((one) => keyOf(one) === keyOf(added))
  const isOld = sentAt > known.at
  const item = (isOld && found) || added
  const shown = isOld && found ? found.quantity : isOld && isWhole ? 'off' : known.amount

  async function change(next: number | 'off') {
    if (known.at !== Infinity) before.current = shown
    setKnown({ amount: next, at: Infinity })
    setError(null)
    const outcome = await send('amount', next, (value) => saveToBuy(householdId, item, value))
    if (!outcome) return
    const { value, error: problem, saved = before.current } = outcome
    const isGone = problem instanceof ApiError && problem.status === 404
    setKnown({ amount: !problem ? value : isGone ? 'off' : saved, at: nextMoment() })
    if (problem && !(isGone && value === 'off'))
      setError(errorMessage(problem, { 404: t('shopping.gone', { name: item.name }) }))
    onChanged()
  }

  const isOff = shown === 'off'
  const buttons = {
    item,
    quantity: isOff ? null : shown,
    onQuantity: (n: number) => void change(n),
  }
  return (
    <div className="flex flex-col gap-1.5 rounded-[0.875rem] bg-primary-tint py-1.5 pr-1.5 pl-4">
      <div className="flex min-h-12.5 flex-wrap items-center justify-end gap-2">
        <p role="status" className="min-w-32 flex-1">
          <b className="line-clamp-2 wrap-anywhere">{item.name}</b>{' '}
          {isOff ? t('shopping.isOff') : t('shopping.isOn')}
        </p>
        {!isOff && (
          <div className="flex items-center gap-2">
            <StepButton
              {...buttons}
              step={-1}
              onTakeOff={() => {
                void change('off')
                onTakenOff()
              }}
            />
            <span aria-live="polite" className="min-w-6 text-center font-semibold">
              {showToBuy(item, shown, t)}
            </span>
            <StepButton {...buttons} step={1} />
          </div>
        )}
      </div>
      {/* Why there is no going below this. */}
      {item.minimum && !isOff && (
        <p className="pb-1 text-sm text-muted-foreground">
          {t('shopping.always', { packs: packsInWords(item.minimum, t) })}
        </p>
      )}
      <FormError>{error}</FormError>
    </div>
  )
}
