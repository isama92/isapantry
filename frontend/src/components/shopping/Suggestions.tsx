import { PlusIcon } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Card } from '@/components/ui/card'
import { endpoints } from '@/lib/endpoints'
import { fold, showInHouse } from '@/lib/shopping'
import type { PantryPage, ShoppingItem } from '@/lib/types'
import { useLoad } from '@/lib/useLoad'

const SEARCH_DELAY_MS = 200
const MAX_SHOWN = 6

export type ToAdd = { name: string; product_id?: number }

type Props = {
  householdId: number
  /** What somebody is typing, and never empty. */
  typed: string
  /** What is on the list, to say so. */
  listed: ShoppingItem[]
  onAdd: (what: ToAdd) => void
}

/** The products that match what somebody types, and the words as they are. */
export default function Suggestions({ householdId, typed, listed, onAdd }: Props) {
  const { t } = useTranslation()
  const [search, setSearch] = useState(typed.trim())
  useEffect(() => {
    const timer = setTimeout(() => setSearch(typed.trim()), SEARCH_DELAY_MS)
    return () => clearTimeout(timer)
  }, [typed])
  // Without an answer the words can still be added, so a failure says nothing.
  const { data } = useLoad<PantryPage>(
    `${endpoints.pantry(householdId)}?${new URLSearchParams({ search, stock: 'any' })}`,
  )

  const words = fold(typed)
  const starts = (name: string) => (fold(name).startsWith(words) ? 0 : 1)
  // The answer can still be about fewer letters.
  const found = (data?.items ?? [])
    .filter(({ name, is_archived }) => !is_archived && fold(name).includes(words))
    .sort((a, b) => starts(a.name) - starts(b.name))
  const isProduct = found.some(({ name }) => fold(name) === words)
  const rows: { what: ToAdd; title: string; text: string }[] = found
    .slice(0, MAX_SHOWN)
    .map(({ id, name, quantity, parts }) => ({
      what: { name, product_id: id },
      title: name,
      text: listed.some(({ product_id }) => product_id === id)
        ? t('shopping.onList')
        : showInHouse(quantity, parts, t),
    }))
  return (
    <Card className="py-0">
      <ul aria-label={t('shopping.suggestions')} className="divide-y">
        {[
          ...rows,
          // The name of a product always becomes that product.
          ...(isProduct
            ? []
            : [
                {
                  what: { name: typed.trim() },
                  title: `“${typed.trim()}”`,
                  text: listed.some(({ thing_id, name }) => thing_id && fold(name) === words)
                    ? t('shopping.onList')
                    : t('shopping.justWords'),
                },
              ]),
        ].map(({ what, title, text }) => (
          <li key={what.product_id ?? 'words'}>
            <button
              type="button"
              className="flex min-h-17 w-full items-center gap-3.5 px-4 py-2 text-left -outline-offset-3 hover:bg-muted"
              // The focus stays in the field, and so does the keyboard of a phone.
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => onAdd(what)}
            >
              <PlusIcon aria-hidden className="size-6 shrink-0 text-primary-strong" />
              <span className="flex min-w-0 flex-col">
                <span className="line-clamp-3 text-[1.1875rem] font-semibold wrap-anywhere">
                  {title}
                </span>{' '}
                <span className="text-sm text-muted-foreground">{text}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </Card>
  )
}
