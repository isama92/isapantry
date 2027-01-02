import { useRef } from 'react'
import { ApiError, api } from '@/lib/api'
import { endpoints } from '@/lib/endpoints'
import type { StockUse } from '@/lib/types'

/** Not `crypto.randomUUID`, which a browser only has on HTTPS and on localhost. */
const newId = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('')

/** Whether it may have worked after all, because the answer got lost or came from a proxy. */
export const isUnsure = (error: unknown) => !(error instanceof ApiError) || error.status >= 500

/**
 * Uses stock or throws it away. The same again is the same request, which the server counts once, until
 * `forget`. So somebody can try again after a lost answer.
 */
export function useStockUse(householdId: string, productId: number) {
  const last = useRef<{ what: string; id: string } | null>(null)
  /** From here on, the same again is another request. In a ref, because an effect needs it. */
  const forget = useRef(() => {
    last.current = null
  })
  const send = async (use: StockUse) => {
    const what = JSON.stringify(use)
    if (last.current?.what !== what) last.current = { what, id: newId() }
    await api.post(endpoints.stockChanges.root(householdId), {
      product_id: productId,
      ...use,
      request_id: last.current.id,
    })
  }
  return { send, forget }
}
