import { HistoryIcon, PencilIcon, PlusIcon } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useParams } from 'react-router'
import { toast } from 'sonner'
import FormError from '@/components/FormError'
import PageTitle from '@/components/PageTitle'
import ChangeText from '@/components/packs/ChangeText'
import PackList from '@/components/packs/PackList'
import UndoButton from '@/components/packs/UndoButton'
import UsePacks from '@/components/packs/UsePacks'
import { usePackSize } from '@/components/products/usePackSize'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { ApiError, api, errorMessage } from '@/lib/api'
import { endpoints } from '@/lib/endpoints'
import { firstPack } from '@/lib/firstPack'
import { routes } from '@/lib/routes'
import type { Batch, Stock } from '@/lib/types'
import { CAME_FROM_HERE } from '@/lib/useGoBack'
import { useHouseholdName } from '@/lib/useHouseholdName'
import { useOnReturn } from '@/lib/useOnReturn'
import { useProductStock } from '@/lib/useProductStock'
import { isUnsure, useStockUse } from '@/lib/useStockUse'

/** What is in the house of one product. */
export default function Product() {
  const { householdId = '', id = '' } = useParams()
  // The key starts over for another product, with what was loaded for this one.
  return <ProductPage key={`${householdId}/${id}`} householdId={householdId} id={id} />
}

function ProductPage({ householdId, id }: { householdId: string; id: string }) {
  const { t } = useTranslation()
  const packSize = usePackSize()
  const householdName = useHouseholdName(householdId)
  const { data, error: loadError, reload } = useProductStock(householdId, id)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const { send, forget } = useStockUse(householdId, Number(id))
  // What the question is about, for as long as it is open.
  const [asking, setAsking] = useState<{ stock: Stock; picked: Batch | null } | null>(null)
  // What was on the screen before the last change. Until it is replaced, the next one has to wait.
  const [old, setOld] = useState<Stock | null>(null)
  const [stockError, setStockError] = useState<string | null>(null)
  // The packs for which there was no answer, so nobody knows if it worked. The same button sends the
  // very same again, until the page knows what is there.
  const [unsure, setUnsure] = useState<Stock | null>(null)
  const lastChange = useRef<HTMLDivElement>(null)

  useOnReturn(reload)

  const shown = data?.stock
  // Also after an undo, when the same packs are there again and using one is something new.
  useEffect(() => forget.current(), [forget, shown])
  useEffect(() => {
    // What was pressed can be gone after a change, and the focus with it.
    if (old && shown !== old && document.activeElement === document.body)
      lastChange.current?.focus({ preventScroll: true })
  }, [old, shown])

  if (!data && loadError) return <FormError>{loadError}</FormError>
  if (!data) return <p className="text-muted-foreground">{t('common.loading')}</p>
  const { product, stock } = data

  async function restore() {
    setBusy(true)
    setError(null)
    try {
      await api.patch(endpoints.products.byId(householdId, id), { is_archived: false })
      toast.success(t('products.restored'))
      reload()
    } catch (err) {
      setError(errorMessage(err, { 404: t('products.gone') }))
    } finally {
      setBusy(false)
    }
  }

  /** After anything that happened to the stock, whether it worked or not. */
  function onChanged(problem: string | null) {
    setStockError(problem)
    setOld(stock)
    setUnsure(null)
    setAsking(null)
    reload()
  }

  const next = stock.batches.at(0)
  const started = next && (next.opened_on !== null || firstPack(next) !== '1')
  const waiting = busy || stock === old

  /** Whether the packs on the screen are the ones to change. */
  function isReady() {
    // On a bad connection, pressing again is how to get them.
    if (!busy && stock === old && loadError) reload()
    return !waiting
  }

  function ask(picked: Batch | null) {
    if (!isReady()) return
    // Something may be gone already, and another amount would come on top of it.
    if (unsure === stock) onChanged(t('use.look'))
    else setAsking({ stock, picked })
  }

  async function takeNext(batch: Batch) {
    if (!isReady()) return
    setBusy(true)
    try {
      await send({
        kind: 'used',
        quantity: firstPack(batch),
        batch: { id: batch.id, quantity_was: batch.quantity },
      })
      onChanged(null)
    } catch (err) {
      if (isUnsure(err)) {
        setStockError(null)
        setUnsure(stock)
      } else {
        const changed = err instanceof ApiError && [404, 409].includes(err.status)
        onChanged(changed ? t('use.changed') : errorMessage(err))
      }
    } finally {
      setBusy(false)
    }
  }

  const message = unsure === stock ? t('use.unsure') : stockError
  // Only of today, because nobody looks for an undo of last week here. That is in the history.
  const change = stock.last_change?.at.startsWith(stock.today) ? stock.last_change : null
  const size = product.pack_size && t('products.perPack', { size: packSize(product.pack_size) })
  return (
    <div
      className={`flex flex-col gap-4 max-md:[&_a]:scroll-mb-40 max-md:[&_button]:scroll-mb-40 ${message ? 'max-md:pb-96' : 'max-md:pb-60'}`}
    >
      <PageTitle
        title={product.name}
        subtitle={[size, householdName].filter(Boolean).join('\n') || undefined}
      >
        {!product.is_archived && (
          <Button asChild variant="outline" size="icon">
            <Link
              to={routes.editProduct.to(householdId, id)}
              state={CAME_FROM_HERE}
              aria-label={t('products.editTitle')}
            >
              <PencilIcon aria-hidden />
            </Link>
          </Button>
        )}
      </PageTitle>
      <FormError>{loadError}</FormError>
      {product.is_archived && (
        <Card>
          <CardContent className="flex flex-col gap-4">
            <p>{t('products.isArchived')}</p>
            <FormError>{error}</FormError>
            <Button disabled={busy} onClick={() => void restore()}>
              {t('products.restore')}
            </Button>
          </CardContent>
        </Card>
      )}
      {next ? (
        <PackList
          stock={stock}
          to={(batch) => routes.changePacks.to(householdId, id, batch.id)}
          onUse={ask}
          addTo={product.is_archived ? undefined : routes.addPacks.to(householdId, id)}
        />
      ) : (
        <p className="px-2 text-muted-foreground">{t('packs.none')}</p>
      )}
      <Button asChild variant="ghost" className="self-start px-2 text-muted-foreground">
        <Link to={routes.productHistory.to(householdId, id)}>
          <HistoryIcon aria-hidden />
          {t('history.title')}
        </Link>
      </Button>
      {/* Near the thumb on a phone, where the list of products has its search field. */}
      <div className="flex flex-col gap-2 max-md:fixed max-md:inset-x-0 max-md:bottom-(--tabs-height) max-md:z-10 max-md:border-t max-md:bg-background max-md:px-3 max-md:py-2 max-md:not-has-[a,button,p,s]:hidden">
        <FormError>{message}</FormError>
        <div
          ref={lastChange}
          tabIndex={-1}
          className={change ? 'flex items-center justify-between gap-3 px-2' : undefined}
        >
          <div role="status" className="flex min-w-0 flex-1">
            {change && <ChangeText change={change} />}
          </div>
          {change?.can_undo && (
            <UndoButton
              key={change.id}
              householdId={householdId}
              changeId={change.id}
              onAnswer={onChanged}
            />
          )}
        </div>
        {next ? (
          <div className="flex flex-wrap gap-2">
            <Button
              // Not `disabled`, because that takes the focus away from somebody who just pressed it.
              aria-disabled={waiting}
              className="px-3 aria-disabled:opacity-50 max-md:flex-1"
              onClick={() => void takeNext(next)}
            >
              {started ? t('use.finish') : t('use.one')}
            </Button>
            <Button variant="outline" className="px-3 max-md:flex-1" onClick={() => ask(null)}>
              {t('use.other')}
            </Button>
          </div>
        ) : (
          !product.is_archived && (
            <Button asChild className="md:self-start">
              <Link to={routes.addPacks.to(householdId, id)} state={CAME_FROM_HERE}>
                <PlusIcon aria-hidden />
                {t('packs.addTitle')}
              </Link>
            </Button>
          )
        )}
      </div>
      {asking && (
        <UsePacks
          householdId={householdId}
          product={product}
          stock={asking.stock}
          picked={asking.picked}
          onDone={() => onChanged(null)}
          onChanged={() => onChanged(t('use.changed'))}
          onClose={(mayHaveWorked) => {
            if (mayHaveWorked) return onChanged(t('use.look'))
            setAsking(null)
            reload()
          }}
        />
      )}
    </div>
  )
}
