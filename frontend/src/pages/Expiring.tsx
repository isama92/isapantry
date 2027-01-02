import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useParams } from 'react-router'
import FormError from '@/components/FormError'
import PageTitle from '@/components/PageTitle'
import Pager from '@/components/Pager'
import ExpiringList from '@/components/packs/ExpiringList'
import LastChange from '@/components/packs/LastChange'
import UsePacks from '@/components/packs/UsePacks'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { ApiError, errorMessage } from '@/lib/api'
import { endpoints } from '@/lib/endpoints'
import { routes } from '@/lib/routes'
import type { ExpiringBatch, ExpiringPage as Answer } from '@/lib/types'
import { useAfterChange } from '@/lib/useAfterChange'
import { useHouseholdName } from '@/lib/useHouseholdName'
import { useKeepFresh } from '@/lib/useKeepFresh'
import { usePagedSearch } from '@/lib/usePagedSearch'

/** What has expired or is about to, over all products. */
export default function Expiring() {
  const { householdId = '' } = useParams()
  return <ExpiringPage key={householdId} householdId={householdId} />
}

function ExpiringPage({ householdId }: { householdId: string }) {
  const { t } = useTranslation()
  const householdName = useHouseholdName(householdId)
  const list = usePagedSearch<Answer>(endpoints.expiring(householdId))
  // Nothing stays on the screen for somebody who is no longer in the household.
  const isGone = list.error instanceof ApiError && list.error.status === 404
  const shown = isGone ? null : list.data
  const focused = useRef<string | null>(null)
  useEffect(() => {
    // At midnight a row moves to the other list, and loses the focus. React hides that blur.
    const element = focused.current && document.getElementById(focused.current)
    // A row that is gone can come back later, and by then the focus is somewhere else.
    if (!element) focused.current = null
    else if (document.activeElement === document.body) element.focus({ preventScroll: true })
  }, [shown])
  const { isOld, markOld, lastChange } = useAfterChange(shown ?? undefined)
  // What the question is about, for as long as it is open.
  const [asking, setAsking] = useState<{ batch: ExpiringBatch; today: string } | null>(null)
  const [problem, setProblem] = useState<string | null>(null)

  useKeepFresh(list.refresh)

  /** After anything that happened to the stock, whether it worked or not. */
  function onChanged(what: string | null) {
    setProblem(what)
    markOld()
    setAsking(null)
    list.reload()
  }

  const notFound = t('households.notFound')
  const error = list.error
    ? // A 422 means that the id in the address is not a number.
      errorMessage(list.error, { 404: notFound, 422: notFound })
    : null
  const title = <PageTitle title={t('expiring.title')} subtitle={householdName} />
  if (!shown)
    return (
      <div className="flex flex-col gap-4">
        {title}
        <FormError>{error}</FormError>
        {!error && <p className="text-muted-foreground">{t('common.loading')}</p>}
      </div>
    )

  const { items, today, soon_days: count } = shown
  /** On a bad connection, pressing again is how to get what is there now. */
  function retry() {
    if (error) list.reload()
  }
  const rows = {
    today,
    isOld,
    to: (batch: ExpiringBatch) => routes.product.to(householdId, batch.product_id),
    onUse: (batch: ExpiringBatch) => {
      if (isOld) retry()
      else setAsking({ batch, today })
    },
  }
  return (
    // Room for the bar, also around whatever gets the focus.
    <div className="flex flex-col gap-4 max-md:pb-56 max-md:[&_a]:scroll-mb-44 max-md:[&_button]:scroll-mb-44">
      {title}
      <FormError>{error}</FormError>
      <div
        className="flex flex-col gap-4 empty:hidden"
        onFocus={({ target }) => (focused.current = target.id)}
        onBlur={() => (focused.current = null)}
      >
        <ExpiringList
          title={t('expiring.expired')}
          batches={items.filter((batch) => batch.days_left < 0)}
          {...rows}
        />
        <ExpiringList
          title={t('expiring.soon', { count })}
          batches={items.filter((batch) => batch.days_left >= 0)}
          {...rows}
        />
      </div>
      {shown.total === 0 && (
        <Card>
          <CardHeader>
            <CardTitle>
              <h2>{t('expiring.none')}</h2>
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-muted-foreground">{t('expiring.noneText', { count })}</p>
          </CardContent>
        </Card>
      )}
      <div className="flex flex-wrap items-center gap-2 px-2 text-sm text-muted-foreground empty:hidden">
        <Pager list={shown} page={list.page} onPage={list.setPage} />
      </div>
      {/* In the same place as on the page of a product. Without anything in it a screen reader still has
          to know it, or it does not read out the first change. */}
      <div className="flex flex-col gap-2 max-md:fixed max-md:inset-x-0 max-md:bottom-(--tabs-height) max-md:z-10 max-md:border-t max-md:bg-background max-md:px-3 max-md:py-2 max-md:not-has-[p,s,span]:sr-only">
        <FormError>{problem}</FormError>
        <LastChange
          ref={lastChange}
          householdId={householdId}
          change={shown.last_change?.change}
          today={today}
          productName={shown.last_change?.product_name}
          onUndone={onChanged}
          isOld={isOld}
          onRetry={retry}
        />
      </div>
      {asking && (
        <UsePacks
          householdId={householdId}
          product={{ id: asking.batch.product_id, name: asking.batch.product_name }}
          today={asking.today}
          batch={asking.batch}
          hasOthers={asking.batch.has_others}
          onDone={() => onChanged(null)}
          onChanged={() => onChanged(t('use.changed'))}
          // Also loads again without a change, because nothing did while the question was open.
          onClose={(mayHaveWorked) => onChanged(mayHaveWorked ? t('use.look') : null)}
        />
      )}
    </div>
  )
}
