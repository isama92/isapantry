import { useState, type SubmitEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useAuth } from '@/auth/useAuth'
import Appearance from '@/components/Appearance'
import Field from '@/components/Field'
import FormError from '@/components/FormError'
import PageTitle from '@/components/PageTitle'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { api, errorMessage } from '@/lib/api'
import { endpoints } from '@/lib/endpoints'
import type { User } from '@/lib/types'

export default function Profile() {
  const { user } = useAuth()
  const { t } = useTranslation()
  if (!user) return null
  return (
    <div className="flex flex-col gap-4">
      <PageTitle title={t('profile.title')} />
      <NameCard user={user} />
      <Appearance />
      <PasswordCard />
    </div>
  )
}

function NameCard({ user }: { user: User }) {
  const { saveProfile } = useAuth()
  const { t } = useTranslation()
  const [firstName, setFirstName] = useState(user.first_name)
  const [lastName, setLastName] = useState(user.last_name)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  async function onSubmit(event: SubmitEvent) {
    event.preventDefault()
    setSaving(true)
    setError(null)
    try {
      const saved = await saveProfile({ first_name: firstName, last_name: lastName })
      if (saved) toast.success(t('profile.nameSaved'))
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>{t('profile.personal')}</h2>
        </CardTitle>
      </CardHeader>
      <CardContent>
        <form className="flex flex-col gap-4" onSubmit={(event) => void onSubmit(event)}>
          <Field
            label={t('common.email')}
            hint={t('profile.emailHint')}
            value={user.email}
            readOnly
          />
          <Field
            label={t('common.firstName')}
            autoComplete="given-name"
            required
            maxLength={255}
            value={firstName}
            onValue={setFirstName}
          />
          <Field
            label={t('common.lastName')}
            autoComplete="family-name"
            required
            maxLength={255}
            value={lastName}
            onValue={setLastName}
          />
          <FormError>{error}</FormError>
          <Button type="submit" disabled={saving}>
            {saving ? t('common.saving') : t('common.save')}
          </Button>
        </form>
      </CardContent>
    </Card>
  )
}

function PasswordCard() {
  const { t } = useTranslation()
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [repeat, setRepeat] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  async function onSubmit(event: SubmitEvent) {
    event.preventDefault()
    if (next !== repeat) {
      setError(t('profile.passwordMismatch'))
      return
    }
    setSaving(true)
    setError(null)
    try {
      const body = { current_password: current, new_password: next }
      await api.patch<User>(endpoints.profile, body)
      toast.success(t('profile.passwordChanged'))
      setCurrent('')
      setNext('')
      setRepeat('')
    } catch (err) {
      setError(errorMessage(err, { 400: t('profile.passwordWrong'), 429: t('errors.throttled') }))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>{t('profile.password')}</h2>
        </CardTitle>
      </CardHeader>
      <CardContent>
        <form className="flex flex-col gap-4" onSubmit={(event) => void onSubmit(event)}>
          <Field
            label={t('profile.currentPassword')}
            type="password"
            autoComplete="current-password"
            required
            value={current}
            onValue={setCurrent}
          />
          <Field
            label={t('profile.newPassword')}
            hint={t('common.passwordMin')}
            type="password"
            autoComplete="new-password"
            required
            minLength={8}
            value={next}
            onValue={setNext}
          />
          <Field
            label={t('profile.repeatPassword')}
            type="password"
            autoComplete="new-password"
            required
            value={repeat}
            onValue={setRepeat}
          />
          <p className="text-sm text-muted-foreground">{t('profile.passwordHint')}</p>
          <FormError>{error}</FormError>
          <Button type="submit" disabled={saving}>
            {saving ? t('common.saving') : t('profile.changePassword')}
          </Button>
        </form>
      </CardContent>
    </Card>
  )
}
