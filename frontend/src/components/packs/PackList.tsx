import { ChevronRightIcon, PlusIcon } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import PackDetails from '@/components/packs/PackDetails'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { showPacks } from '@/lib/amount'
import type { Batch, Stock } from '@/lib/types'
import { CAME_FROM_HERE } from '@/lib/useGoBack'

type Props = {
  stock: Stock
  to: (batch: Batch) => string
  onUse: (batch: Batch) => void
  /** The page to add packs, which gets the last row. */
  addTo?: string
}

/** What is in the house of one product. A tap on a row leads to changing it. */
export default function PackList({ stock: { today, batches }, to, onUse, addTo }: Props) {
  const { t } = useTranslation()
  return (
    <Card className="py-0">
      <ul className="divide-y">
        {batches.map((batch) => (
          <li key={batch.id} className="relative flex items-center gap-3 px-4 py-3 hover:bg-muted">
            {/* It covers the whole row, and the button lies on top of it. */}
            <Link
              to={to(batch)}
              state={CAME_FROM_HERE}
              className="min-w-0 flex-1 outline-none after:absolute after:inset-0 focus-visible:after:outline-3 focus-visible:after:-outline-offset-3 focus-visible:after:outline-ring"
            >
              <PackDetails batch={batch} today={today} />
            </Link>
            <Button
              variant="outline"
              size="sm"
              className="relative z-1"
              aria-label={t('use.row', { packs: showPacks(batch.quantity, t) })}
              onClick={() => onUse(batch)}
            >
              {t('use.use')}
            </Button>
            <ChevronRightIcon aria-hidden className="size-5 shrink-0 text-muted-foreground" />
          </li>
        ))}
        {addTo && (
          <li>
            <Link
              to={addTo}
              state={CAME_FROM_HERE}
              className="flex min-h-15 items-center gap-3 px-4 py-3 font-semibold -outline-offset-3 hover:bg-muted"
            >
              <PlusIcon aria-hidden className="size-5 shrink-0" />
              {t('packs.addTitle')}
            </Link>
          </li>
        )}
      </ul>
    </Card>
  )
}
