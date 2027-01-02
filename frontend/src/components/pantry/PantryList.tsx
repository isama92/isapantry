import {
  ArchiveIcon,
  CalendarClockIcon,
  ChevronRightIcon,
  CircleSlashIcon,
  HouseIcon,
  PlusIcon,
} from 'lucide-react'
import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import FormError from '@/components/FormError'
import Pager from '@/components/Pager'
import SearchField from '@/components/SearchField'
import PantryRow from '@/components/pantry/PantryRow'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { ApiError, errorMessage } from '@/lib/api'
import { endpoints } from '@/lib/endpoints'
import { routes } from '@/lib/routes'
import type { LocationInList, PantryPage } from '@/lib/types'
import { CAME_FROM_HERE } from '@/lib/useGoBack'
import { useLoad } from '@/lib/useLoad'
import { useKeepFresh } from '@/lib/useKeepFresh'
import { usePagedSearch, type SearchState } from '@/lib/usePagedSearch'

/** The filter is one of these, or the id of a location. Empty is everything in the house. */
const NOWHERE = 'none'
const NOT_IN_HOUSE = 'out'

/** A search looks at everything, so that nobody makes a product again that is only used up. */
function paramsOf({ search, filter }: { search: string; filter: string }): Record<string, string> {
  const params: Record<string, string> = search ? { search } : {}
  if (filter === NOT_IN_HOUSE) return { ...params, stock: 'out' }
  if (filter) return { ...params, location: filter }
  return search ? { ...params, stock: 'any' } : {}
}

/** Everything in the house, with how much there is, where, and until when. */
export default function PantryList({ householdId }: { householdId: number }) {
  const { t } = useTranslation()
  const locations = useLoad<LocationInList[]>(endpoints.locations.root(householdId))
  // Amounts of one location without its name would look like those of the whole house.
  const canShow = Boolean(locations.data ?? locations.error)
  const list = usePagedSearch<PantryPage>(endpoints.pantry(householdId), paramsOf, canShow)
  const rows = useRef<HTMLDivElement>(null)
  const { filter, setFilter, searched, loaded } = list
  const isGone = (error: unknown) => error instanceof ApiError && error.status === 404
  const isPlace = (value: string | null) =>
    Boolean(value) && value !== NOT_IN_HOUSE && value !== NOWHERE

  // Another day, or something that somebody else did.
  useKeepFresh(() => {
    list.refresh()
    locations.refresh()
  })

  // Somebody removed the chosen location. What was in it has none now.
  const reloadLocations = locations.reload
  const noSuchPlace = isPlace(list.failed.get('location')) && isGone(list.error)
  useEffect(() => {
    if (noSuchPlace) reloadLocations()
  }, [noSuchPlace, reloadLocations])
  const removed = isPlace(filter) && locations.data?.every(({ id }) => String(id) !== filter)
  useEffect(() => {
    if (removed) setFilter('')
  })

  const error = (noSuchPlace ? null : list.error) ?? locations.error
  // Nothing stays on the screen for somebody who is no longer in the household.
  const hidden = isGone(list.error) || isGone(locations.error) || !canShow
  const place = list.loaded.get('location')
  const pantry = hidden || (isPlace(place) && !locations.data) ? null : list.data
  const total = pantry?.total ?? 0
  const everywhere = pantry ? pantry.in_total + pantry.out_total : 0
  const nothingYet = pantry !== null && everywhere === 0 && !searched && !list.input

  // These are about the rows on the screen, and not about a filter that is still loading.
  const isOut = loaded.get('stock') === 'out'
  const title = isOut
    ? t('pantry.notInHouse')
    : place === NOWHERE
      ? t('packs.nowhere')
      : locations.data?.find(({ id }) => String(id) === place)?.name
  const hasMore = Boolean(searched) && everywhere > total
  const isNowhere = Boolean(searched) && everywhere === 0 && pantry?.archived_total === 0
  const empty = searched
    ? t(place || isOut ? 'pantry.notFoundHere' : 'products.noneFound')
    : t(place ? 'pantry.emptyPlace' : isOut ? 'pantry.nothingOut' : 'pantry.nothingIn')

  const warning =
    pantry &&
    [
      pantry.expired_total > 0 && t('expiring.expiredCount', { count: pantry.expired_total }),
      pantry.soon_total > 0 && t('expiring.soonCount', { count: pantry.soon_total }),
    ]
      .filter(Boolean)
      .join(', ')

  /** For a button that is gone once the other rows are there, and the focus with it. */
  function leadTo(next: string) {
    setFilter(next)
    rows.current?.focus({ preventScroll: true })
  }

  return (
    <>
      {pantry && !nothingYet && (
        <>
          <SearchField
            label={t('products.search')}
            placeholder={t('pantry.search')}
            value={list.input}
            onValue={list.setInput}
          />
          {/* Above the tabs on a phone, near the thumb. */}
          <div className="flex gap-2 max-md:fixed max-md:inset-x-0 max-md:bottom-(--tabs-height) max-md:z-10 max-md:border-t max-md:bg-background max-md:px-3 max-md:py-2">
            <NativeSelect
              aria-label={t('pantry.filter')}
              className={`min-w-0 flex-1 ${filter ? '[&>select]:border-primary-strong [&>select]:bg-primary-tint [&>select]:font-semibold' : ''}`}
              value={filter}
              onChange={(event) => setFilter(event.target.value)}
            >
              <NativeSelectOption value="">{t('pantry.everywhere')}</NativeSelectOption>
              {locations.data?.map(({ id, name }) => (
                <NativeSelectOption key={id} value={id}>
                  {name}
                </NativeSelectOption>
              ))}
              <NativeSelectOption value={NOWHERE}>{t('packs.nowhere')}</NativeSelectOption>
              <NativeSelectOption value={NOT_IN_HOUSE}>{t('pantry.notInHouse')}</NativeSelectOption>
            </NativeSelect>
            <Button asChild>
              <Link to={routes.newProduct.to(householdId)} state={CAME_FROM_HERE}>
                <PlusIcon aria-hidden />
                {t('products.add')}
              </Link>
            </Button>
          </div>
        </>
      )}
      <FormError>{error ? errorMessage(error, { 404: t('households.notFound') }) : null}</FormError>
      {!pantry && !error && <p className="text-muted-foreground">{t('common.loading')}</p>}
      {pantry && (
        // Room for the bars, also around whatever gets the focus.
        <div
          ref={rows}
          role="group"
          aria-label={title ?? t('pantry.everywhere')}
          tabIndex={-1}
          className="flex flex-col items-start gap-4 max-md:pb-17 [&_a]:scroll-mt-24 max-md:[&_a]:scroll-mb-20 [&_button]:scroll-mt-24 max-md:[&_button]:scroll-mb-20"
        >
          {/* About the whole house, so not next to a search or a filter. */}
          {warning && !searched && !place && !isOut && (
            <Link
              to={routes.expiring.to(householdId)}
              className="flex min-h-11 w-full items-center gap-2.5 rounded-[0.875rem] bg-primary-tint px-4 py-2 font-semibold"
            >
              <CalendarClockIcon aria-hidden className="size-5 shrink-0 text-primary-strong" />
              <span className="min-w-0 flex-1">{warning}</span>
              <ChevronRightIcon aria-hidden className="size-5 shrink-0 text-muted-foreground" />
            </Link>
          )}
          {nothingYet && (
            <Card className="w-full">
              <CardHeader>
                <CardTitle>
                  <h2>{t('products.firstTitle')}</h2>
                </CardTitle>
              </CardHeader>
              <CardContent className="flex flex-col gap-4">
                <p className="text-muted-foreground">{t('products.firstText')}</p>
                <Button asChild>
                  <Link to={routes.newProduct.to(householdId)} state={CAME_FROM_HERE}>
                    <PlusIcon aria-hidden />
                    {t('products.addFirst')}
                  </Link>
                </Button>
              </CardContent>
            </Card>
          )}
          {!nothingYet && title && (
            <div className="max-w-full px-2">
              <h2 className="text-lg font-bold wrap-anywhere">{title}</h2>
              {total > 0 && (
                <p className="text-sm text-muted-foreground">
                  {isOut ? t('pantry.outText') : t('pantry.onlyHere')}
                </p>
              )}
            </div>
          )}
          {pantry.items.length > 0 && (
            <Card className="w-full py-0">
              <ul className="divide-y">
                {pantry.items.map((item) => (
                  <li key={item.id}>
                    <PantryRow
                      item={item}
                      to={routes.product.to(householdId, item.id)}
                      today={pantry.today}
                      place={place}
                      isOut={isOut}
                    />
                  </li>
                ))}
              </ul>
            </Card>
          )}
          <p role="status" className="px-2 text-muted-foreground empty:hidden">
            {total === 0 && !nothingYet ? empty : null}
          </p>
          <div className="flex flex-wrap items-center gap-2 px-2 text-sm text-muted-foreground empty:hidden">
            <Pager list={pantry} page={list.page} onPage={list.setPage} />
          </div>
          {isNowhere && (
            <Button asChild variant="outline" className="h-auto min-h-12.5 max-w-full py-2">
              <Link
                to={routes.newProduct.to(householdId)}
                state={{ ...CAME_FROM_HERE, name: searched }}
              >
                <PlusIcon aria-hidden />
                <span className="line-clamp-3 whitespace-normal wrap-anywhere">
                  {t('pantry.addSearched', { name: searched })}
                </span>
              </Link>
            </Button>
          )}
          {hasMore && (
            <Button variant="outline" onClick={() => leadTo('')}>
              <HouseIcon aria-hidden />
              {t('pantry.elsewhere', { count: everywhere })}
            </Button>
          )}
          <div className="flex flex-col items-start empty:hidden">
            {!searched && !place && !isOut && !nothingYet && pantry.out_total > 0 && (
              <Button
                variant="ghost"
                className="px-2 text-muted-foreground"
                onClick={() => leadTo(NOT_IN_HOUSE)}
              >
                <CircleSlashIcon aria-hidden />
                {t('pantry.outCount', { count: pantry.out_total })}
              </Button>
            )}
            {(searched || !place) && pantry.archived_total > 0 && (
              <Button asChild variant="ghost" className="px-2 text-muted-foreground">
                <Link
                  to={routes.archivedProducts.to(householdId)}
                  state={
                    {
                      path: endpoints.products.archived(householdId),
                      search: searched,
                    } satisfies SearchState
                  }
                >
                  <ArchiveIcon aria-hidden />
                  {t('products.archivedCount', { count: pantry.archived_total })}
                </Link>
              </Button>
            )}
          </div>
        </div>
      )}
    </>
  )
}
