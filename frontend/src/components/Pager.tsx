import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import type { Page } from '@/lib/types'

type Props = { list: Page<unknown>; page: number; onPage: (page: number) => void }

/** Nothing when everything fits on one page. */
export default function Pager({ list, page, onPage }: Props) {
  const { t } = useTranslation()
  const pages = Math.ceil(list.total / list.page_size)
  if (pages <= 1) return null
  return (
    <div className="flex items-center gap-2">
      <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => onPage(page - 1)}>
        {t('common.previous')}
      </Button>
      <span>{t('common.page', { page, pages })}</span>
      <Button variant="outline" size="sm" disabled={page >= pages} onClick={() => onPage(page + 1)}>
        {t('common.next')}
      </Button>
    </div>
  )
}
