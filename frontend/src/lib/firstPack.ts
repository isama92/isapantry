import type { Batch } from '@/lib/types'

/**
 * How much there is of the pack that goes first: what is left of a started one, or else a full one. The
 * same as `_started` in backend/app/core/stock.py.
 */
export function firstPack({ quantity, opened_on }: Batch): string {
  const decimals = quantity.split('.')[1]
  return opened_on ? quantity : decimals ? `0.${decimals}` : '1'
}
