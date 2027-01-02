import { useTranslation } from 'react-i18next'
import { useAuth } from '@/auth/useAuth'
import { packsInWords } from '@/lib/amount'
import type { StockChange } from '@/lib/types'

/** What somebody did, who it was and at what time. */
export default function ChangeText({ change }: { change: StockChange }) {
  const { t } = useTranslation()
  const { user } = useAuth()
  const name = (who: StockChange['by']) =>
    who ? `${who.first_name} ${who.last_name}` : t('history.somebody')
  const packs = packsInWords(change.quantity, t)
  const texts: Record<string, string | undefined> = {
    used: t('history.used', { packs }),
    thrown_away: t('history.thrownAway', { packs }),
    added: t('history.added', { packs }),
    removed: t('history.removed', { packs }),
    corrected: t('history.corrected', {
      before: packsInWords(change.quantity_before, t),
      after: packsInWords(change.quantity_after, t),
    }),
    opened: t('history.opened'),
    edited: t('history.edited'),
  }
  const what = texts[change.kind] ?? t('history.other')

  return (
    <span className="flex min-w-0 flex-1 flex-col wrap-anywhere">
      {change.is_undone ? (
        <s className="text-muted-foreground">{what}</s>
      ) : (
        <span className="font-medium">{what}</span>
      )}
      <span className="text-sm text-muted-foreground">
        {t('history.by', {
          name: change.by?.id === user?.id ? t('history.you') : name(change.by),
          time: change.at.slice(11, 16),
        })}
      </span>
      {change.is_undone && (
        <span className="text-sm text-muted-foreground">
          {change.undone_by?.id === user?.id
            ? t('history.undoneByYou')
            : t('history.undoneBy', { name: name(change.undone_by) })}
        </span>
      )}
    </span>
  )
}
