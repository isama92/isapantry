import { useTranslation } from 'react-i18next'
import { showAmount } from '@/lib/amount'
import type { PackSize } from '@/lib/types'

/** Gives a function that writes the size of a pack, such as "1.5 kg" or "10 pieces". */
export function usePackSize() {
  const { t, i18n } = useTranslation()
  return ({ amount, label }: PackSize) => {
    const shown = showAmount(amount, i18n.language)
    return label === 'pieces'
      ? // Only "1" itself is one. The count chooses the word, and the amount is what is shown.
        t('products.pieces', { count: amount === '1' ? 1 : 2, amount: shown })
      : `${shown} ${label}`
  }
}
