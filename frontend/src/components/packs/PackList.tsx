import { PackageOpenIcon, TriangleAlertIcon } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import RowLink from '@/components/RowLink'
import { Badge } from '@/components/ui/badge'
import { Card } from '@/components/ui/card'
import { showPacks } from '@/lib/amount'
import { showDay } from '@/lib/dates'
import type { Batch, Stock } from '@/lib/types'

type Props = { stock: Stock; to: (batch: Batch) => string }

/** What is in the house of one product. A tap on a row leads to changing it. */
export default function PackList({ stock: { today, batches }, to }: Props) {
  const { t, i18n } = useTranslation()
  const day = (value: string) => showDay(value, i18n.language, today)

  function expires(value: string | null) {
    if (!value) return t('packs.noDate')
    if (value < today)
      return (
        <span className="flex items-center gap-1.5 font-semibold text-destructive">
          <TriangleAlertIcon aria-hidden className="size-4 shrink-0" />
          {t('packs.expired', { day: day(value) })}
        </span>
      )
    return value === today ? t('packs.expiresToday') : t('packs.expiresOn', { day: day(value) })
  }

  return (
    <Card className="py-0">
      <ul className="divide-y">
        {batches.map((batch) => (
          <li key={batch.id}>
            <RowLink to={to(batch)} back>
              <span className="flex w-full flex-col items-start gap-0.5">
                {batch.opened_on && (
                  <Badge variant="secondary" className="mb-0.5">
                    <PackageOpenIcon aria-hidden className="size-4! text-primary-strong" />
                    {t('packs.openedOn', { day: day(batch.opened_on) })}
                  </Badge>
                )}
                <span className="font-semibold">{showPacks(batch.quantity, t)}</span>
                <span className="flex max-w-full flex-wrap gap-x-4 text-sm text-muted-foreground">
                  <span>{expires(batch.expires_on)}</span>
                  {batch.location && (
                    <span className="line-clamp-2 min-w-0 wrap-anywhere">
                      {batch.location.name}
                    </span>
                  )}
                </span>
              </span>
            </RowLink>
          </li>
        ))}
      </ul>
    </Card>
  )
}
