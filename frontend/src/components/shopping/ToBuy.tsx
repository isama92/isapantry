import { useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import FormError from '@/components/FormError'
import Pager from '@/components/Pager'
import AddToList from '@/components/shopping/AddToList'
import ChangeToBuy from '@/components/shopping/ChangeToBuy'
import ClearThings from '@/components/shopping/ClearThings'
import ShoppingRow from '@/components/shopping/ShoppingRow'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { ApiError, errorMessage } from '@/lib/api'
import { endpoints } from '@/lib/endpoints'
import { keyOf } from '@/lib/shopping'
import type { Page, ShoppingItem } from '@/lib/types'
import { useKeepFresh } from '@/lib/useKeepFresh'
import { usePagedSearch } from '@/lib/usePagedSearch'
import { useTicks } from '@/lib/useTicks'

// Two people in the same shop see what the other one has, without asking the server all the time.
const EVERY_MS = 15_000

const isGone = (error: unknown) => error instanceof ApiError && error.status === 404

/** The shopping list of a household, with a field to add to it. */
export default function ToBuy({ householdId }: { householdId: number }) {
  const { t } = useTranslation()
  const list = usePagedSearch<Page<ShoppingItem>>(endpoints.shoppingList.root(householdId))
  const shown = isGone(list.error) ? null : list.data
  const [asking, setAsking] = useState<ShoppingItem | null>(null)
  const { stateOf, tick } = useTicks(householdId, list.sentAt, (item, error) => {
    if (isGone(error)) toast.error(t('shopping.gone', { name: item.name }))
    list.refresh()
  })
  const rows = useRef<HTMLDivElement>(null)
  const { leaveFrom, ...keepFocus } = useKeepFocus(rows, shown?.items)

  useKeepFresh(list.refresh, EVERY_MS, list.isLoading)

  // A list of a moment ago is still a list, and the next refresh is soon. Another page is not there.
  const isStuck = list.failed.get('page') !== list.loaded.get('page')
  const error = list.error && (!shown || isStuck) ? list.error : null
  const message = error ? errorMessage(error, { 404: t('households.notFound') }) : null
  if (!shown)
    return message ? (
      <FormError>{message}</FormError>
    ) : (
      <p className="text-muted-foreground">{t('common.loading')}</p>
    )

  const { items, total } = shown
  function closeQuestion() {
    if (asking) leaveFrom(keyOf(asking))
    setAsking(null)
    list.reload()
  }

  // A row only moves when the list loads again, which waits for a quiet moment.
  const toBuy = items.filter((item) => !item.is_ticked)
  const basket = items.filter((item) => item.is_ticked)
  const things = basket.filter((item) => item.thing_id !== null && stateOf(item).isTicked)

  const listOf = (some: ShoppingItem[]) => (
    <Card className="w-full py-0">
      <ul className="divide-y">
        {some.map((item) => (
          <ShoppingRow
            key={keyOf(item)}
            householdId={householdId}
            item={item}
            {...stateOf(item)}
            onTick={(isTicked) => void tick(item, isTicked)}
            onChange={() => setAsking(item)}
          />
        ))}
      </ul>
    </Card>
  )
  return (
    <>
      <FormError>{message}</FormError>
      <AddToList
        householdId={householdId}
        listed={items}
        sentAt={list.sentAt}
        isWhole={total === items.length}
        onChanged={list.refresh}
      >
        <div
          ref={rows}
          role="group"
          aria-label={t('shopping.title')}
          tabIndex={-1}
          {...keepFocus}
          className="flex flex-col gap-4 outline-none [&_a]:scroll-mt-24 [&_button]:scroll-mt-24"
        >
          {toBuy.length > 0 && listOf(toBuy)}
          {total === 0 && (
            <Card>
              <CardHeader>
                <CardTitle>
                  <h2>{t('shopping.emptyTitle')}</h2>
                </CardTitle>
              </CardHeader>
              <CardContent className="flex flex-col gap-3 text-muted-foreground">
                <p>{t('shopping.emptyText')}</p>
                <p>{t('shopping.emptyMore')}</p>
              </CardContent>
            </Card>
          )}
          {basket.length > 0 && (
            <section className="flex flex-col gap-2">
              {toBuy.length === 0 && list.page === 1 && (
                <p className="px-2 pb-2">{t('shopping.allInBasket')}</p>
              )}
              <h2 className="px-2 text-lg font-bold">{t('shopping.basket')}</h2>
              {listOf(basket)}
              {things.length > 0 && (
                <ClearThings householdId={householdId} things={things} onCleared={list.reload} />
              )}
            </section>
          )}
          <div className="flex flex-wrap items-center gap-2 px-2 text-sm text-muted-foreground empty:hidden">
            <Pager list={shown} page={list.page} onPage={list.setPage} />
          </div>
        </div>
      </AddToList>
      {asking && (
        <ChangeToBuy
          householdId={householdId}
          item={asking}
          onGone={() => {
            toast.error(t('shopping.gone', { name: asking.name }))
            closeQuestion()
          }}
          onClose={closeQuestion}
        />
      )}
    </>
  )
}

/**
 * A row that is ticked goes to the basket, and one that is taken off goes away. Somebody with a
 * keyboard then goes on with the next row, and not at the start of the page.
 */
function useKeepFocus(
  rows: React.RefObject<HTMLDivElement | null>,
  items: ShoppingItem[] | undefined,
) {
  const focused = useRef<string | null>(null)
  const before = useRef<ShoppingItem[]>([])
  useLayoutEffect(() => {
    const old = before.current
    before.current = items ?? []
    const index = old.findIndex((item) => keyOf(item) === focused.current)
    if (index < 0 || !rows.current || document.activeElement !== document.body) return
    const wasTicked = old[index].is_ticked
    const isThere = (item: ShoppingItem) =>
      before.current.some((now) => keyOf(now) === keyOf(item) && now.is_ticked === wasTicked)
    if (isThere(old[index])) return
    const next = [...old.slice(index + 1), ...old.slice(0, index).reverse()]
      .filter((item) => item.is_ticked === wasTicked)
      .find(isThere)
    const row = rows.current.querySelector<HTMLElement>(
      `[data-key="${keyOf(next ?? old[index])}"] [role="checkbox"]`,
    )
    ;(row ?? rows.current).focus({ preventScroll: true })
  }, [items, rows])
  return {
    /** For a question about a row, which has the focus until it closes. */
    leaveFrom: (key: string) => {
      focused.current = key
    },
    onFocus: ({ target }: React.FocusEvent<HTMLElement>) => {
      focused.current = target.closest<HTMLElement>('[data-key]')?.dataset.key ?? null
    },
    // React hides the blur of something that is taken away.
    onBlur: () => {
      focused.current = null
    },
  }
}
