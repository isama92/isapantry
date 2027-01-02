import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useParams } from 'react-router'
import FormError from '@/components/FormError'
import PageTitle from '@/components/PageTitle'
import Pager from '@/components/Pager'
import ChangeText from '@/components/packs/ChangeText'
import UndoButton from '@/components/packs/UndoButton'
import { Card } from '@/components/ui/card'
import { errorMessage } from '@/lib/api'
import { showDay } from '@/lib/dates'
import { endpoints } from '@/lib/endpoints'
import type { Page, StockChange } from '@/lib/types'
import { useHouseholdName } from '@/lib/useHouseholdName'
import { useOnReturn } from '@/lib/useOnReturn'
import { usePagedSearch } from '@/lib/usePagedSearch'
import { useProductStock } from '@/lib/useProductStock'

/** Everything that happened to the stock of one product. */
export default function ProductHistory() {
  const { householdId = '', id = '' } = useParams()
  return <HistoryPage key={`${householdId}/${id}`} householdId={householdId} id={id} />
}

function HistoryPage({ householdId, id }: { householdId: string; id: string }) {
  const { t, i18n } = useTranslation()
  const householdName = useHouseholdName(householdId)
  const { data, error: loadError, reload: reloadProduct } = useProductStock(householdId, id)
  const changes = usePagedSearch<Page<StockChange>>(
    endpoints.stockChanges.ofProduct(householdId, id),
  )
  const [error, setError] = useState<string | null>(null)
  const list = useRef<HTMLDivElement>(null)

  function reload() {
    reloadProduct()
    changes.reload()
  }
  useOnReturn(reload)

  if (!data && loadError) return <FormError>{loadError}</FormError>
  if (!changes.data && changes.error) return <FormError>{errorMessage(changes.error)}</FormError>
  if (!data || !changes.data) return <p className="text-muted-foreground">{t('common.loading')}</p>
  const { today } = data.stock

  const days = new Map<string, StockChange[]>()
  for (const change of changes.data.items) {
    const day = change.at.slice(0, 10)
    days.set(day, [...(days.get(day) ?? []), change])
  }
  return (
    <div className="flex flex-col gap-4">
      <PageTitle
        title={t('history.title')}
        subtitle={[data.product.name, householdName].filter(Boolean).join('\n')}
      />
      <FormError>
        {error ?? loadError ?? (changes.error ? errorMessage(changes.error) : null)}
      </FormError>
      {changes.data.total === 0 && (
        <p className="px-2 text-muted-foreground">{t('history.none')}</p>
      )}
      <div
        ref={list}
        role="group"
        aria-label={t('history.title')}
        tabIndex={-1}
        className="flex flex-col gap-4"
      >
        {[...days].map(([day, items]) => (
          <section key={day} className="flex flex-col gap-2">
            <h2 className="px-2 text-lg font-bold">
              {day === today ? t('history.today') : showDay(day, i18n.language, today)}
            </h2>
            <Card className="py-0">
              <ul className="divide-y">
                {items.map((change) => (
                  <li key={change.id} className="flex min-h-15 items-center gap-3 px-4 py-3">
                    <ChangeText change={change} />
                    {change.can_undo && (
                      <UndoButton
                        householdId={householdId}
                        changeId={change.id}
                        onAnswer={(problem) => {
                          setError(problem)
                          // The button goes away, and the focus with it.
                          list.current?.focus({ preventScroll: true })
                          reload()
                        }}
                      />
                    )}
                  </li>
                ))}
              </ul>
            </Card>
          </section>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2 px-2 text-sm text-muted-foreground empty:hidden">
        <Pager list={changes.data} page={changes.page} onPage={changes.setPage} />
      </div>
    </div>
  )
}
