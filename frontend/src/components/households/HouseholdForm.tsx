import { useId, useState, type SubmitEvent } from 'react'
import { useTranslation } from 'react-i18next'
import Field from '@/components/Field'
import FormError from '@/components/FormError'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import {
  NativeSelect,
  NativeSelectOptGroup,
  NativeSelectOption,
} from '@/components/ui/native-select'
import { errorMessage } from '@/lib/api'
import { browserTimezone, timezoneGroups, timezoneLabel } from '@/lib/timezones'
import type { Household } from '@/lib/types'

export type HouseholdPayload = { name: string; timezone: string }

type Props = {
  /** The household to edit, or nothing for a new one. */
  household?: Household
  submitLabel: string
  /** Gets only what changed. */
  onSave: (payload: Partial<HouseholdPayload>) => Promise<void>
}

export default function HouseholdForm({ household, submitLabel, onSave }: Props) {
  const { t } = useTranslation()
  const timezoneId = useId()
  const [name, setName] = useState(household?.name ?? '')
  const [timezone, setTimezone] = useState(() => household?.timezone ?? browserTimezone())
  const [groups] = useState(() => timezoneGroups(timezone))
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  async function onSubmit(event: SubmitEvent) {
    event.preventDefault()
    setSaving(true)
    setError(null)
    try {
      await onSave({
        ...(name !== household?.name && { name }),
        ...(timezone !== household?.timezone && { timezone }),
      })
    } catch (err) {
      setError(errorMessage(err, { 403: t('households.onlyOwner'), 404: t('households.notFound') }))
    } finally {
      setSaving(false)
    }
  }

  return (
    <form className="flex flex-col gap-4" onSubmit={(event) => void onSubmit(event)}>
      <Field
        label={t('households.name')}
        hint={t('households.nameHint')}
        autoComplete="off"
        required
        maxLength={255}
        value={name}
        onValue={setName}
      />
      <div className="flex flex-col gap-2">
        <Label htmlFor={timezoneId}>{t('households.timezone')}</Label>
        <NativeSelect
          id={timezoneId}
          aria-describedby={`${timezoneId}-hint`}
          className="w-full"
          value={timezone}
          onChange={(event) => setTimezone(event.target.value)}
        >
          {groups.map(([area, zones]) => (
            <NativeSelectOptGroup key={area} label={area}>
              {zones.map((zone) => (
                <NativeSelectOption key={zone} value={zone}>
                  {timezoneLabel(zone)}
                </NativeSelectOption>
              ))}
            </NativeSelectOptGroup>
          ))}
        </NativeSelect>
        <p id={`${timezoneId}-hint`} className="text-sm text-muted-foreground">
          {t('households.timezoneHint')}
        </p>
      </div>
      <FormError>{error}</FormError>
      <Button type="submit" disabled={saving}>
        {saving ? t('common.saving') : submitLabel}
      </Button>
    </form>
  )
}
