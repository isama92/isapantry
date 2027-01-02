import type { TFunction } from 'i18next'

/**
 * An amount stays text all the way, such as "2.5", because a number in JavaScript is a float. It is
 * the same form as in an answer of the API: with a point, and without zeros that say nothing.
 */
const AMOUNT = /^(\d{0,5})(?:[.,](\d{1,2}))?$/

/**
 * What somebody typed, with a comma or a point. Null when it is not an amount above zero, and also
 * with more than two decimals: "1.000" is a thousand to an Italian, and not one.
 */
export function parseAmount(input: string): string | null {
  const parts = AMOUNT.exec(input.trim())
  if (!parts) return null
  const whole = parts[1].replace(/^0+(?=\d)/, '') || '0'
  const decimals = (parts[2] ?? '').replace(/0+$/, '')
  if (whole === '0' && !decimals) return null
  return decimals ? `${whole}.${decimals}` : whole
}

/** With the comma or the point of the language. */
export const showAmount = (amount: string, language: string) =>
  language === 'en' ? amount : amount.replace('.', ',')

/** "2.5" as "2 packs and one at 50%". */
export function showPacks(amount: string, t: TFunction): string {
  const [whole, decimals] = amount.split('.')
  const count = Number(whole)
  if (!decimals) return t('products.packs', { count })
  const percent = Number(decimals.padEnd(2, '0'))
  return count === 0
    ? t('products.partOfPack', { percent })
    : t('products.packsAndPart', { count, percent })
}

/** One pack more or less, such as "2.5" from "1.5". Null when that is no amount any more. */
export function stepAmount(amount: string | null, step: 1 | -1): string | null {
  const [whole, decimals] = (amount ?? '0').split('.')
  const next = Number(whole) + step
  if (next < 0 || next > 99_999 || (next === 0 && !decimals)) return null
  return decimals ? `${next}.${decimals}` : String(next)
}
