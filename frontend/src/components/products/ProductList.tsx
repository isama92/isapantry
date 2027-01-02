import { ArchiveIcon, HouseIcon, PlusIcon } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import FormError from '@/components/FormError'
import Pager from '@/components/Pager'
import RowLink from '@/components/RowLink'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { ApiError, errorMessage } from '@/lib/api'
import { endpoints } from '@/lib/endpoints'
import { routes } from '@/lib/routes'
import type { ProductPage } from '@/lib/types'
import { usePagedSearch, type SearchState } from '@/lib/usePagedSearch'
import { usePackSize } from './usePackSize'

type Props = { householdId: number | string; archived?: boolean }

/** The products of one household, or only the archived ones. */
export default function ProductList({ householdId, archived = false }: Props) {
  const { t } = useTranslation()
  const packSize = usePackSize()
  const root = endpoints.products.root(householdId)
  const archivedPath = `${root}?archived=true`
  const { data, error, input, setInput, search, searched, page, setPage } =
    usePagedSearch<ProductPage>(archived ? archivedPath : root)
  // Nothing stays on the screen for somebody who is no longer in the household.
  const products = error instanceof ApiError && error.status === 404 ? null : data
  const notFound = t('households.notFound')
  const addButton = (label: string) => (
    <Button asChild>
      <Link
        to={routes.newProduct.to(householdId)}
        // Keeps the focus in the search field. Without it the bar moves down under the finger, and
        // the tap hits nothing.
        onMouseDown={(event) => event.preventDefault()}
      >
        <PlusIcon aria-hidden />
        {label}
      </Link>
    </Button>
  )
  const nothingYet = products?.total === 0 && !searched && !input

  return (
    <>
      {products && !nothingYet && (
        // Above the tabs on a phone, near the thumb. While somebody types it goes to the top,
        // because the keyboard covers the bottom, and the results start at the top.
        <search className="flex gap-2 max-md:fixed max-md:inset-x-0 max-md:bottom-(--tabs-height) max-md:z-10 max-md:border-t max-md:bg-background max-md:px-3 max-md:py-2 max-md:has-[input:focus]:top-0 max-md:has-[input:focus]:bottom-auto max-md:has-[input:focus]:border-t-0 max-md:has-[input:focus]:border-b max-md:has-[input:focus]:pt-[calc(0.5rem+env(safe-area-inset-top))]">
          <Input
            type="search"
            aria-label={t('products.search')}
            placeholder={t('products.search')}
            autoComplete="off"
            enterKeyHint="search"
            maxLength={255}
            value={input}
            onChange={(event) => setInput(event.target.value)}
            // Nothing to send, but it closes the keyboard of a phone.
            onKeyDown={(event) => event.key === 'Enter' && event.currentTarget.blur()}
          />
          {!archived && addButton(t('products.add'))}
        </search>
      )}
      {/* A 422 means that the id in the address is not a number. */}
      <FormError>{error ? errorMessage(error, { 404: notFound, 422: notFound }) : null}</FormError>
      {!products && !error && <p className="text-muted-foreground">{t('common.loading')}</p>}
      {products && (
        // Room for the bar with the search field, also below whatever gets the focus.
        <div className="flex flex-col gap-4 max-md:pb-17 max-md:[&_a]:scroll-mb-20 max-md:[&_button]:scroll-mb-20">
          {nothingYet && !archived && (
            <Card>
              <CardHeader>
                <CardTitle>
                  <h2>{t('products.firstTitle')}</h2>
                </CardTitle>
              </CardHeader>
              <CardContent className="flex flex-col gap-4">
                <p className="text-muted-foreground">{t('products.firstText')}</p>
                {addButton(t('products.addFirst'))}
              </CardContent>
            </Card>
          )}
          {nothingYet && archived && (
            <p className="px-2 text-muted-foreground">{t('products.noneArchived')}</p>
          )}
          {products.items.length > 0 && (
            <Card className="py-0">
              <ul className="divide-y">
                {products.items.map((product) => (
                  <li key={product.id}>
                    <RowLink to={routes.product.to(householdId, product.id)}>
                      <span className="min-w-36 flex-1">
                        <span className="line-clamp-2 font-medium wrap-anywhere">
                          {product.name}
                        </span>
                        {product.in_stock && (
                          <span className="flex items-center gap-1.5 text-sm text-muted-foreground">
                            <HouseIcon aria-hidden className="size-4 shrink-0" />
                            {t('products.inStock')}
                          </span>
                        )}
                      </span>
                      {product.pack_size && (
                        <span className="text-muted-foreground">{packSize(product.pack_size)}</span>
                      )}
                    </RowLink>
                  </li>
                ))}
              </ul>
            </Card>
          )}
          <p role="status" className="px-2 text-muted-foreground empty:hidden">
            {searched && products.total === 0 ? t('products.noneFound') : null}
          </p>
          <div className="flex flex-wrap items-center justify-between gap-2 px-2 text-sm text-muted-foreground empty:hidden">
            <Pager list={products} page={page} onPage={setPage} />
          </div>
          {!archived && products.archived_total > 0 && (
            <Button asChild variant="ghost" className="self-start px-2 text-muted-foreground">
              <Link
                to={routes.archivedProducts.to(householdId)}
                state={{ path: archivedPath, search } satisfies SearchState}
              >
                <ArchiveIcon aria-hidden />
                {t('products.archivedCount', { count: products.archived_total })}
              </Link>
            </Button>
          )}
        </div>
      )}
    </>
  )
}
