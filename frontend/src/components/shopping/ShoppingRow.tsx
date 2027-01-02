import { ClockIcon, PencilIcon } from 'lucide-react'
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import FormError from '@/components/FormError'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { routes } from '@/lib/routes'
import { keyOf, showInHouse, showToBuy } from '@/lib/shopping'
import type { ShoppingItem } from '@/lib/types'
import { CAME_FROM_HERE } from '@/lib/useGoBack'

type Props = {
  householdId: number
  item: ShoppingItem
  isTicked: boolean
  isSlow: boolean
  hasFailed: boolean
  onTick: (isTicked: boolean) => void
  onChange: () => void
}

/** Something to buy. A tap anywhere on the row ticks it, except on the button at the end. */
export default function ShoppingRow({
  householdId,
  item,
  isTicked,
  isSlow,
  hasFailed,
  onTick,
  onChange,
}: Props) {
  const { t } = useTranslation()
  const id = useId()
  const { product_id, name, quantity } = item
  const toBuy = showToBuy(item, quantity, t)
  // In the shop it helps to decide. In the basket that is done.
  const below = isTicked ? toBuy : product_id !== null && showInHouse(item.in_house, item.parts, t)
  return (
    <li
      data-key={keyOf(item)}
      className="relative flex min-h-17 items-center gap-3.5 py-2 pr-2 pl-4 hover:bg-muted"
    >
      <Checkbox
        id={id}
        className="size-7"
        checked={isTicked}
        onCheckedChange={(checked) => onTick(checked === true)}
        aria-labelledby={`${id}-name`}
        aria-describedby={`${id}-state`}
      />
      <div className="flex min-w-0 flex-1 flex-col">
        {/* The label covers the whole row. */}
        <label
          id={`${id}-name`}
          htmlFor={id}
          className="flex flex-col after:absolute after:inset-0 after:cursor-pointer"
        >
          <span className="flex flex-wrap items-baseline justify-between gap-x-3">
            <span
              className={`line-clamp-3 wrap-anywhere ${
                isTicked ? 'text-muted-foreground line-through' : 'text-[1.1875rem] font-semibold'
              }`}
            >
              {name}
            </span>{' '}
            {!isTicked && toBuy && <span>{toBuy}</span>}
          </span>{' '}
          {below && <span className="text-sm text-muted-foreground">{below}</span>}
        </label>
        <div id={`${id}-state`} className="text-sm">
          {isSlow && (
            <p role="status" className="flex items-center gap-1.5">
              <ClockIcon aria-hidden className="size-4 shrink-0" />
              {t('shopping.notYet')}
            </p>
          )}
          <FormError>{hasFailed ? t('shopping.notSaved') : null}</FormError>
        </div>
      </div>
      {!isTicked ? (
        <Button
          variant="ghost"
          size="icon"
          className="relative text-muted-foreground"
          aria-label={t('shopping.change', { name })}
          onClick={onChange}
        >
          <PencilIcon aria-hidden />
        </Button>
      ) : (
        product_id !== null && (
          <Button asChild variant="outline" size="sm" className="relative mr-2 bg-card">
            <Link
              to={routes.addPacks.to(householdId, product_id)}
              state={{ ...CAME_FROM_HERE, quantity: quantity ? String(quantity) : undefined }}
              aria-label={t('shopping.addPacksOf', { name })}
            >
              {t('shopping.addPacks')}
            </Link>
          </Button>
        )
      )}
    </li>
  )
}
