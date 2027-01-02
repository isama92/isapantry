import { PencilIcon } from 'lucide-react'
import { useEffect, useRef, useState, type SubmitEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import Field from '@/components/Field'
import FormError from '@/components/FormError'
import PageTitle from '@/components/PageTitle'
import LocationForm from '@/components/households/LocationForm'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { ApiError, api, errorMessage } from '@/lib/api'
import { endpoints } from '@/lib/endpoints'
import type { Location, LocationInList } from '@/lib/types'
import { useHouseholdName } from '@/lib/useHouseholdName'
import { useLoad } from '@/lib/useLoad'

// One toast for all of them, so that several in a row do not pile up over the page.
const TOAST = { id: 'location' }

/** The locations of one household. A tap on one opens it in its place, and the last row adds one. */
export default function LocationList({ householdId }: { householdId: string }) {
  const { t } = useTranslation()
  const householdName = useHouseholdName(householdId)
  const {
    data,
    error: loadError,
    reload,
  } = useLoad<LocationInList[]>(endpoints.locations.root(householdId))
  const [opened, setOpened] = useState<Location | null>(null)
  const openId = opened?.id ?? null
  // Whether the open one is being saved or removed.
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const list = useRef<HTMLDivElement>(null)
  // Where the focus goes once the form is closed: back to its row, or to the list without it.
  const next = useRef<number | 'list' | null>(null)

  useEffect(() => {
    if (openId !== null || next.current === null) return
    const row = list.current?.querySelector<HTMLElement>(`[data-location="${next.current}"]`)
    next.current = null
    ;(row ?? list.current)?.focus()
  }, [openId])

  // Nothing stays on the screen for somebody who is no longer in the household.
  const locations = loadError instanceof ApiError && loadError.status === 404 ? null : data
  const notFound = t('households.notFound')

  // Somebody else removed it, which opening it finds out.
  const vanished = opened !== null && locations?.every(({ id }) => id !== opened.id)

  useEffect(() => {
    // The form is gone, and the focus with it.
    if (vanished) list.current?.focus()
  }, [vanished])

  function open(location: Location) {
    setError(null)
    setOpened(location)
    // For how many packs are in it by now, which the question before removing says.
    reload()
  }

  function close(focus: number | 'list') {
    next.current = focus
    setOpened(null)
  }

  return (
    <div className="flex flex-col gap-4">
      <PageTitle title={t('locations.title')} subtitle={householdName} />
      {/* A 422 means that the id in the address is not a number. */}
      <FormError>
        {loadError
          ? errorMessage(loadError, { 404: notFound, 422: notFound })
          : vanished
            ? t('locations.gone', { name: opened.name })
            : error}
      </FormError>
      {!locations && !loadError && <p className="text-muted-foreground">{t('common.loading')}</p>}
      {locations && (
        <Card className="gap-0 py-0">
          <div
            ref={list}
            role="group"
            aria-label={t('locations.title')}
            tabIndex={-1}
            className="-outline-offset-3"
          >
            {locations.length === 0 ? (
              <div className="flex flex-col gap-1 px-4 pt-4">
                <h2 className="text-lg font-bold">{t('locations.firstTitle')}</h2>
                <p className="text-muted-foreground">{t('locations.firstText')}</p>
              </div>
            ) : (
              <ul className="divide-y border-b">
                {locations.map((location) => (
                  <li key={location.id}>
                    {location.id === openId ? (
                      <LocationForm
                        path={endpoints.locations.byId(householdId, location.id)}
                        location={location}
                        onRenamed={() => {
                          toast.success(t('locations.renamed'), TOAST)
                          close(location.id)
                          reload()
                        }}
                        onRemoved={() => {
                          toast.success(t('locations.removed', { name: location.name }), TOAST)
                          close('list')
                          reload()
                        }}
                        onGone={() => {
                          setError(t('locations.gone', { name: location.name }))
                          close('list')
                          reload()
                        }}
                        onCancel={() => close(location.id)}
                        busy={busy}
                        onBusy={setBusy}
                      />
                    ) : (
                      <button
                        type="button"
                        disabled={busy}
                        data-location={location.id}
                        aria-label={t('locations.change', { name: location.name })}
                        className="flex min-h-15 w-full items-center gap-3 px-4 py-3 text-left -outline-offset-3 hover:bg-muted"
                        onClick={() => open(location)}
                      >
                        <span className="min-w-0 flex-1 font-medium wrap-anywhere">
                          {location.name}
                        </span>
                        <PencilIcon aria-hidden className="size-5 shrink-0 text-muted-foreground" />
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
          <CardContent className="py-4">
            <AddLocation
              householdId={householdId}
              onAdded={() => {
                setError(null)
                if (vanished) setOpened(null)
                reload()
              }}
            />
          </CardContent>
        </Card>
      )}
    </div>
  )
}

/** Stays open and keeps the focus, so that several can be added in a row. */
function AddLocation({ householdId, onAdded }: { householdId: string; onAdded: () => void }) {
  const { t } = useTranslation()
  const [name, setName] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  async function onSubmit(event: SubmitEvent) {
    event.preventDefault()
    setSaving(true)
    setError(null)
    try {
      const added = await api.post<Location>(endpoints.locations.root(householdId), { name })
      toast.success(t('locations.added', { name: added.name }), TOAST)
      // Somebody fast is already typing the next one.
      setName((current) => (current === name ? '' : current))
      onAdded()
    } catch (err) {
      setError(errorMessage(err, { 404: t('households.notFound'), 409: t('locations.nameTaken') }))
    } finally {
      setSaving(false)
    }
  }

  return (
    <form onSubmit={(event) => void onSubmit(event)}>
      <Field
        label={t('locations.new')}
        autoComplete="off"
        enterKeyHint="done"
        required
        maxLength={255}
        error={error}
        value={name}
        onValue={(value) => {
          setError(null)
          setName(value)
        }}
      >
        <Button
          type="submit"
          disabled={saving}
          // Keeps the focus in the field, and with it the keyboard of a phone.
          onMouseDown={(event) => event.preventDefault()}
        >
          {t('locations.add')}
        </Button>
      </Field>
    </form>
  )
}
