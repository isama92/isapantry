import { useTranslation } from 'react-i18next'
import { ApiError, errorMessage } from '@/lib/api'
import { endpoints } from '@/lib/endpoints'
import type { Product, Stock } from '@/lib/types'
import { useLoad } from '@/lib/useLoad'

/**
 * A product and what is in the house of it. Nothing until both are there. With an error there can
 * still be data, from before a reload that failed.
 */
export function useProductStock(householdId: string, id: string) {
  const { t } = useTranslation()
  const product = useLoad<Product>(endpoints.products.byId(householdId, id))
  const stock = useLoad<Stock>(endpoints.batches.ofProduct(householdId, id))
  const error = product.error ?? stock.error
  // Nothing stays on the screen for somebody who is no longer in the household.
  const gone = [product.error, stock.error].some(
    (err) => err instanceof ApiError && err.status === 404,
  )
  const notFound = t('products.notFound')
  return {
    data: !gone && product.data && stock.data ? { product: product.data, stock: stock.data } : null,
    // A 422 means that an id in the address is not a number.
    error: error ? errorMessage(error, { 404: notFound, 422: notFound }) : null,
    reload: () => {
      product.reload()
      stock.reload()
    },
  }
}
