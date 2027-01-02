import { Undo2Icon } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { api, errorMessage } from '@/lib/api'
import { endpoints } from '@/lib/endpoints'

type Props = {
  householdId: string
  changeId: number
  /** With what went wrong, or null. Either way, what is on the screen is no longer right. */
  onAnswer: (error: string | null) => void
  /** Something changed since, and this may be about another change than the last one. */
  isOld?: boolean
  /** When somebody presses it during that. */
  onRetry?: () => void
}

/** Takes back the last change. Twice is the same as once, so it needs no question. */
export default function UndoButton({
  householdId,
  changeId,
  onAnswer,
  isOld = false,
  onRetry,
}: Props) {
  const { t } = useTranslation()
  const [busy, setBusy] = useState(false)

  async function undo() {
    if (busy) return
    if (isOld) return onRetry?.()
    setBusy(true)
    try {
      await api.post(endpoints.stockChanges.undo(householdId, changeId))
      // It stays closed off until the page has loaded again, and then this button is gone.
      onAnswer(null)
    } catch (err) {
      onAnswer(errorMessage(err, { 404: t('products.gone'), 409: t('history.tooLate') }))
      setBusy(false)
    }
  }

  return (
    <Button
      variant="outline"
      size="sm"
      aria-disabled={busy || isOld}
      className="aria-disabled:opacity-50"
      onClick={() => void undo()}
    >
      <Undo2Icon aria-hidden />
      {t('history.undo')}
    </Button>
  )
}
