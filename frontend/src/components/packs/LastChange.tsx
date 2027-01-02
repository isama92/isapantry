import type { Ref } from 'react'
import ChangeText from '@/components/packs/ChangeText'
import UndoButton from '@/components/packs/UndoButton'
import type { StockChange } from '@/lib/types'

type Props = {
  ref: Ref<HTMLDivElement>
  householdId: string
  /** The newest one. */
  change: StockChange | undefined | null
  today: string
  /** On a page about more than one product. */
  productName?: string
  /** With what went wrong, or null. */
  onUndone: (error: string | null) => void
  /** Until the page has loaded again after a change, this is not the last one. */
  isOld: boolean
  onRetry: () => void
}

/**
 * What somebody did last, with its undo. Only of today, because nobody looks for an undo of last week
 * here. That is in the history.
 */
export default function LastChange({
  ref,
  householdId,
  change: newest,
  today,
  productName,
  onUndone,
  isOld,
  onRetry,
}: Props) {
  const change = newest?.at.startsWith(today) ? newest : null
  return (
    <div
      ref={ref}
      tabIndex={-1}
      className={change ? 'flex items-center justify-between gap-3 px-2' : undefined}
    >
      <div role="status" className="flex min-w-0 flex-1 flex-col">
        {change && (
          <>
            {productName && (
              <span className="line-clamp-2 font-semibold wrap-anywhere">{productName}</span>
            )}{' '}
            <ChangeText change={change} />
          </>
        )}
      </div>
      {change?.can_undo && (
        <UndoButton
          key={change.id}
          householdId={householdId}
          changeId={change.id}
          onAnswer={onUndone}
          isOld={isOld}
          onRetry={onRetry}
        />
      )}
    </div>
  )
}
