import { useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import FormError from '@/components/FormError'
import JustAdded from '@/components/shopping/JustAdded'
import Suggestions, { type ToAdd } from '@/components/shopping/Suggestions'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { ApiError, api, giveUpLater } from '@/lib/api'
import { endpoints } from '@/lib/endpoints'
import { nextMoment } from '@/lib/moment'
import type { ShoppingItem } from '@/lib/types'

type Props = {
  householdId: number
  /** What is on the list, when that was asked for, and whether it is all of it. */
  listed: ShoppingItem[]
  sentAt: number
  isWhole: boolean
  /** After the list changed, or may have. */
  onChanged: () => void
  /** The list, which makes room for the suggestions while somebody types. */
  children: ReactNode
}

type Added = { nth: number; name: string; item?: ShoppingItem; at?: number }
/** `lost` is what can be sent again. */
type Problem = { text: string; lost?: ToAdd }

/** Adds one thing after the other. The field is empty again at once, and keeps the focus. */
export default function AddToList({
  householdId,
  listed,
  sentAt,
  isWhole,
  onChanged,
  children,
}: Props) {
  const { t } = useTranslation()
  const field = useRef<HTMLInputElement>(null)
  const [typed, setTyped] = useState('')
  const [last, setLast] = useState<Added | null>(null)
  const [problems, setProblems] = useState<Problem[]>([])
  const count = useRef(0)

  async function add({ name, product_id }: ToAdd, isRetry = false) {
    const nth = ++count.current
    field.current?.focus()
    // Trying again leaves alone what somebody is typing by now.
    setTyped((now) => (isRetry && now.trim() !== name ? now : ''))
    // What was lost stays until it is added after all. Somebody who types on may not have seen it.
    setProblems((all) => all.filter((one) => one.lost && one.lost.name !== name))
    setLast({ nth, name })
    try {
      const item = await api.post<ShoppingItem>(
        endpoints.shoppingList.root(householdId),
        product_id ? { product_id } : { name },
        giveUpLater(),
      )
      // Only about the newest, also when an older answer comes later.
      setLast((now) => (now?.nth === nth ? { nth, name, item, at: nextMoment() } : now))
    } catch (err) {
      const isRefused = err instanceof ApiError && err.status === 409
      const problem: Problem = !isRefused
        ? { text: t('shopping.addFailed', { name }), lost: { name, product_id } }
        : { text: product_id ? t('shopping.archived', { name }) : t('shopping.full') }
      setProblems((all) => [...all, problem])
      setLast((now) => (now?.nth === nth ? null : now))
      // Ready to try again, unless somebody is typing the next one.
      setTyped((now) => now || name)
    }
    onChanged()
  }

  const isTyping = typed.trim() !== ''
  return (
    <>
      <form
        className="sticky top-[env(safe-area-inset-top)] z-10 -mx-3 -mt-2 flex gap-2 bg-background px-3 py-2"
        onSubmit={(event) => {
          event.preventDefault()
          if (isTyping) void add({ name: typed.trim() })
        }}
      >
        {/* What scrolls by does not show above the field on a phone with a notch. */}
        <span className="fixed inset-x-0 top-0 h-[env(safe-area-inset-top)] bg-background" />
        <Input
          ref={field}
          aria-label={t('shopping.add')}
          placeholder={t('shopping.add')}
          autoComplete="off"
          enterKeyHint="enter"
          maxLength={255}
          value={typed}
          onChange={(event) => setTyped(event.target.value)}
          onKeyDown={(event) => event.key === 'Escape' && setTyped('')}
        />
        {isTyping && (
          <Button type="submit" onMouseDown={(event) => event.preventDefault()}>
            {t('products.add')}
          </Button>
        )}
      </form>
      {problems.map(({ text, lost }, index) => (
        <div key={index} className="flex items-center justify-between gap-2 px-2">
          <FormError>{text}</FormError>
          {lost && (
            <Button
              variant="outline"
              size="sm"
              aria-label={t('shopping.addAgain', { name: lost.name })}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => void add(lost, true)}
            >
              {t('shopping.again')}
            </Button>
          )}
        </div>
      ))}
      {last &&
        (last.item ? (
          <JustAdded
            key={last.nth}
            householdId={householdId}
            added={last.item}
            addedAt={last.at ?? 0}
            listed={listed}
            sentAt={sentAt}
            isWhole={isWhole}
            onChanged={onChanged}
            // The button that somebody pressed is gone, and the focus with it.
            onTakenOff={() => field.current?.focus()}
          />
        ) : (
          <p role="status" className="px-4 text-muted-foreground">
            <b className="line-clamp-2 wrap-anywhere">{last.name}</b> {t('common.saving')}
          </p>
        ))}
      {isTyping ? (
        <Suggestions
          householdId={householdId}
          typed={typed}
          listed={listed}
          onAdd={(what) => void add(what)}
        />
      ) : (
        children
      )}
    </>
  )
}
