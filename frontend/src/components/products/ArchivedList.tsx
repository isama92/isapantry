import { HouseIcon } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import FormError from '@/components/FormError'
import Pager from '@/components/Pager'
import RowLink from '@/components/RowLink'
import SearchField from '@/components/SearchField'
import { Card } from '@/components/ui/card'
import { ApiError, errorMessage } from '@/lib/api'
import { endpoints } from '@/lib/endpoints'
import { routes } from '@/lib/routes'
import type { ProductPage } from '@/lib/types'
import { usePagedSearch } from '@/lib/usePagedSearch'
import { usePackSize } from './usePackSize'

/** The archived products of one household, whether there is something left of them or not. */
export default function ArchivedList({ householdId }: { householdId: string }) {
  const { t } = useTranslation()
  const packSize = usePackSize()
  const { data, error, input, setInput, searched, page, setPage } = usePagedSearch<ProductPage>(
    endpoints.products.archived(householdId),
  )
  // Nothing stays on the screen for somebody who is no longer in the household.
  const products = error instanceof ApiError && error.status === 404 ? null : data
  const notFound = t('households.notFound')
  const none = products?.total === 0 && !searched && !input

  return (
    <>
      {products && !none && (
        <SearchField
          label={t('products.search')}
          placeholder={t('products.search')}
          value={input}
          onValue={setInput}
        />
      )}
      {/* A 422 means that the id in the address is not a number. */}
      <FormError>{error ? errorMessage(error, { 404: notFound, 422: notFound }) : null}</FormError>
      {!products && !error && <p className="text-muted-foreground">{t('common.loading')}</p>}
      {products && (
        <div className="flex flex-col gap-4 [&_a]:scroll-mt-24">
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
            {products.total > 0
              ? null
              : none
                ? t('products.noneArchived')
                : t('products.noneFound')}
          </p>
          <div className="flex flex-wrap items-center justify-between gap-2 px-2 text-sm text-muted-foreground empty:hidden">
            <Pager list={products} page={page} onPage={setPage} />
          </div>
        </div>
      )}
    </>
  )
}
