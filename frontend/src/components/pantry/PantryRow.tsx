import { CircleSlashIcon, TriangleAlertIcon } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import RowLink from '@/components/RowLink'
import { showTotal } from '@/lib/amount'
import { showDay } from '@/lib/dates'
import type { PantryItem } from '@/lib/types'

type Props = {
  item: PantryItem
  to: string
  today: string
  /** The id of the chosen location, or "none". The row then says where the rest is. */
  place: string | null
  /** In the list of what is not in the house, where no row has to say so. */
  isOut: boolean
}

/** What and where on the left, how much and until when on the right. */
export default function PantryRow({ item, to, today, place, isOut }: Props) {
  const { t, i18n } = useTranslation()
  const where = useWhere(item, place)
  const day = item.first_expires_on
  const shown = day && showDay(day, i18n.language, today)
  return (
    <RowLink to={to}>
      <span className="flex w-full flex-wrap items-baseline justify-between gap-x-3">
        <span className="line-clamp-3 font-semibold wrap-anywhere">{item.name}</span>{' '}
        {item.quantity ? (
          <span>{showTotal(item.quantity, item.parts, t)}</span>
        ) : (
          !isOut && (
            <span className="flex items-baseline gap-1.5 text-muted-foreground">
              <CircleSlashIcon aria-hidden className="size-4 shrink-0 self-center" />
              {t('pantry.notInHouse')}
            </span>
          )
        )}
      </span>{' '}
      {(where || shown) && (
        <span className="-mt-1 flex w-full flex-wrap items-baseline justify-between gap-x-3 text-sm text-muted-foreground">
          <span className="line-clamp-2 wrap-anywhere">{where}</span>{' '}
          {shown &&
            (day < today ? (
              <span className="flex items-center gap-1.5 font-semibold text-destructive">
                <TriangleAlertIcon aria-hidden className="size-4 shrink-0" />
                {t('packs.expired', { day: shown })}
              </span>
            ) : (
              <span>
                {day === today ? t('packs.expiresToday') : t('packs.expiresOn', { day: shown })}
              </span>
            ))}
        </span>
      )}
    </RowLink>
  )
}

/** Every place of a product, or with one chosen only the others. */
function useWhere(item: PantryItem, place: string | null) {
  const { t } = useTranslation()
  const places = item.locations
    .filter(({ id }) => String(id) !== place)
    .map(({ name }) => name)
    .join(', ')
  const nowhere = item.has_no_location && place !== 'none'
  const where = place
    ? places && nowhere
      ? t('pantry.alsoInAndNowhere', { places })
      : places
        ? t('pantry.alsoIn', { places })
        : nowhere && t('pantry.alsoNowhere')
    : places && nowhere
      ? t('pantry.inAndNowhere', { places })
      : places || (nowhere && t('packs.nowhere'))
  return [where, item.is_archived && t('pantry.archived')].filter(Boolean).join(' ')
}
