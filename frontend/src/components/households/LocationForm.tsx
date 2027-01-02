import { useState, type SubmitEvent } from 'react'
import { useTranslation } from 'react-i18next'
import ConfirmButton from '@/components/ConfirmButton'
import Field from '@/components/Field'
import FormError from '@/components/FormError'
import { Button } from '@/components/ui/button'
import { ApiError, api, errorMessage } from '@/lib/api'
import type { LocationInList } from '@/lib/types'

type Props = {
  path: string
  location: LocationInList
  /** While a request runs the form stays open, or nobody would see why it failed. */
  busy: boolean
  onBusy: (busy: boolean) => void
  onRenamed: () => void
  onRemoved: () => void
  /** It was removed already, or this person is no longer in the household. */
  onGone: () => void
  onCancel: () => void
}

/** Renames or removes one location, in its place in the list. */
export default function LocationForm({
  path,
  location,
  busy,
  onBusy,
  onRenamed,
  onRemoved,
  onGone,
  onCancel,
}: Props) {
  const { t } = useTranslation()
  const [opened] = useState(location.name)
  const [name, setName] = useState(opened)
  const [error, setError] = useState<{ about: 'name' | 'remove'; text: string } | null>(null)

  async function run(about: 'name' | 'remove', request: () => Promise<unknown>, done: () => void) {
    onBusy(true)
    setError(null)
    try {
      await request()
      done()
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        onGone()
      } else {
        setError({ about, text: errorMessage(err, { 409: t('locations.nameTaken') }) })
      }
    } finally {
      onBusy(false)
    }
  }

  function onSubmit(event: SubmitEvent) {
    event.preventDefault()
    // Somebody else may have renamed it since, and sending the old name would undo that.
    if (name === opened) {
      onCancel()
      return
    }
    void run('name', () => api.patch(path, { name }), onRenamed)
  }

  return (
    <form
      className="flex flex-col gap-3 px-4 py-4"
      onSubmit={onSubmit}
      onKeyDown={(event) => {
        // Not the Escape that closes the question, which React passes on to here.
        if (event.key === 'Escape' && !busy && event.currentTarget.contains(event.target as Node))
          onCancel()
      }}
    >
      <Field
        label={t('households.name')}
        autoComplete="off"
        autoFocus
        enterKeyHint="done"
        required
        maxLength={255}
        error={error?.about === 'name' ? error.text : null}
        value={name}
        onValue={(value) => {
          setError(null)
          setName(value)
        }}
      />
      <div className="flex flex-wrap gap-2">
        <Button type="submit" className="flex-1" disabled={busy}>
          {busy ? t('common.saving') : t('common.save')}
        </Button>
        <Button type="button" variant="ghost" disabled={busy} onClick={onCancel}>
          {t('common.cancel')}
        </Button>
      </div>
      <FormError>{error?.about === 'remove' ? error.text : null}</FormError>
      {/* Never disabled, because it gets the focus back when the question closes. */}
      <ConfirmButton
        type="button"
        variant="destructive"
        label={t('locations.remove')}
        title={t('locations.removeTitle', { name: location.name })}
        text={
          location.batch_count > 0
            ? t('locations.removeKeeps', { count: location.batch_count })
            : t('locations.removeText')
        }
        blocked={busy}
        onConfirm={() => void run('remove', () => api.delete(path), onRemoved)}
      />
    </form>
  )
}
