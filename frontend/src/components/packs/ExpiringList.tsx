import { ChevronRightIcon, TriangleAlertIcon } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { showPacks } from '@/lib/amount'
import { showDay } from '@/lib/dates'
import type { ExpiringBatch } from '@/lib/types'

type Props = {
  title: string
  batches: ExpiringBatch[]
  today: string
  /** The page of the product. */
  to: (batch: ExpiringBatch) => string
  onUse: (batch: ExpiringBatch) => void
  /** Whether the packs on the screen are still the old ones. */
  isOld: boolean
}

/** What expires, with a title above it. Nothing without any. */
export default function ExpiringList({ title, batches, today, to, onUse, isOld }: Props) {
  const { t, i18n } = useTranslation()
  if (!batches.length) return null
  const day = (value: string) => showDay(value, i18n.language, today)

  function when({ days_left: left, expires_on }: ExpiringBatch) {
    const shown = day(expires_on!)
    if (left === -1) return t('expiring.yesterday')
    if (left < 0) return t('expiring.expiredOn', { day: shown })
    if (left === 0) return t('expiring.today')
    if (left === 1) return t('expiring.tomorrow')
    return t('expiring.inDays', { count: left, day: shown })
  }

  return (
    <section className="flex flex-col gap-2">
      <h2 className="px-2 text-lg font-bold">{title}</h2>
      <Card className="py-0">
        <ul className="divide-y">
          {batches.map((batch) => {
            const packs = showPacks(batch.quantity, t)
            const details = [
              packs,
              batch.opened_on && t('expiring.opened', { day: day(batch.opened_on) }),
              batch.location?.name,
            ]
            return (
              <li
                key={batch.id}
                className="relative flex items-center gap-3 px-4 py-3 hover:bg-muted"
              >
                {/* It covers the whole row, and the button lies on top of it. */}
                <Link
                  id={`row-${batch.id}`}
                  to={to(batch)}
                  className="flex min-w-0 flex-1 flex-col gap-0.5 outline-none after:absolute after:inset-0 focus-visible:after:outline-3 focus-visible:after:-outline-offset-3 focus-visible:after:outline-ring"
                >
                  <span className="line-clamp-3 font-semibold wrap-anywhere">
                    {batch.product_name}
                  </span>{' '}
                  {batch.days_left < 0 ? (
                    <span className="flex items-center gap-1.5 font-semibold text-destructive">
                      <TriangleAlertIcon aria-hidden className="size-4 shrink-0" />
                      {when(batch)}
                    </span>
                  ) : (
                    <span>{when(batch)}</span>
                  )}{' '}
                  <span className="line-clamp-3 text-sm text-muted-foreground wrap-anywhere">
                    {details.filter(Boolean).join(', ')}
                    {batch.is_archived && ` ${t('pantry.archived')}`}
                  </span>
                </Link>
                <Button
                  variant="outline"
                  size="sm"
                  id={`use-${batch.id}`}
                  className="relative z-1 aria-disabled:opacity-50"
                  aria-disabled={isOld}
                  aria-label={t('expiring.use', {
                    name: batch.product_name,
                    packs,
                    when: when(batch),
                  })}
                  onClick={() => onUse(batch)}
                >
                  {t('use.use')}
                </Button>
                <ChevronRightIcon aria-hidden className="size-5 shrink-0 text-muted-foreground" />
              </li>
            )
          })}
        </ul>
      </Card>
    </section>
  )
}
