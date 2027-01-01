import { useId, useState, type SubmitEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { useAuth } from '@/auth/useAuth'
import Field from '@/components/Field'
import FormError from '@/components/FormError'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import { errorMessage } from '@/lib/api'
import { routes } from '@/lib/routes'
import type { User } from '@/lib/types'

export type UserPayload = {
  email: string
  first_name: string
  last_name: string
  is_admin: boolean
  password?: string
}

type Props = {
  /** The user to edit, or nothing for a new one. */
  user?: User
  /** Has to leave the page when it succeeds. The form only recovers from an error. */
  onSave: (payload: Partial<UserPayload>) => Promise<void>
}

export default function UserForm({ user, onSave }: Props) {
  const { user: me } = useAuth()
  const { t } = useTranslation()
  const adminId = useId()
  const [email, setEmail] = useState(user?.email ?? '')
  const [firstName, setFirstName] = useState(user?.first_name ?? '')
  const [lastName, setLastName] = useState(user?.last_name ?? '')
  const [password, setPassword] = useState('')
  const [isAdmin, setIsAdmin] = useState(user?.is_admin ?? false)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const isSelf = user !== undefined && user.id === me?.id

  async function onSubmit(event: SubmitEvent) {
    event.preventDefault()
    setSaving(true)
    setError(null)
    try {
      const fields = { email, first_name: firstName, last_name: lastName, is_admin: isAdmin }
      // Only what changed here. The rest may be out of date by now, and saving it would undo
      // what another admin did, such as taking away admin rights.
      const changed = Object.entries(fields).filter(
        ([name, value]) => value !== user?.[name as keyof typeof fields],
      )
      await onSave({ ...Object.fromEntries(changed), ...(password && { password }) })
    } catch (err) {
      setError(errorMessage(err, { 404: t('users.notFound'), 409: t('users.emailTaken') }))
      setSaving(false)
    }
  }

  return (
    <form className="flex flex-col gap-4" onSubmit={(event) => void onSubmit(event)}>
      <Field
        label={t('common.firstName')}
        autoComplete="off"
        required
        maxLength={255}
        value={firstName}
        onValue={setFirstName}
      />
      <Field
        label={t('common.lastName')}
        autoComplete="off"
        required
        maxLength={255}
        value={lastName}
        onValue={setLastName}
      />
      <Field
        label={t('common.email')}
        type="email"
        autoComplete="off"
        required
        value={email}
        onValue={setEmail}
      />
      {/* Your own password is changed on the profile page, which keeps you signed in. */}
      {!isSelf && (
        <Field
          label={user ? t('users.newPassword') : t('common.password')}
          hint={user ? t('users.passwordHint') : t('common.passwordMin')}
          type="password"
          autoComplete="new-password"
          required={!user}
          minLength={8}
          value={password}
          onValue={setPassword}
        />
      )}
      <div className="flex min-h-10 items-center gap-3">
        <Checkbox
          id={adminId}
          checked={isAdmin}
          disabled={isSelf}
          onCheckedChange={(checked) => setIsAdmin(checked === true)}
        />
        <Label htmlFor={adminId}>{t('users.adminLabel')}</Label>
      </div>
      {isSelf && <p className="text-sm text-muted-foreground">{t('users.ownAdmin')}</p>}
      <FormError>{error}</FormError>
      <div className="flex gap-2">
        <Button type="submit" disabled={saving}>
          {saving ? t('common.saving') : t('common.save')}
        </Button>
        <Button asChild variant="ghost">
          <Link to={routes.admin.users}>{t('common.cancel')}</Link>
        </Button>
      </div>
    </form>
  )
}
