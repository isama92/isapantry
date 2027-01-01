import { useState, type SubmitEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Navigate, useLocation } from 'react-router'
import { useAuth } from '@/auth/useAuth'
import Field from '@/components/Field'
import FormError from '@/components/FormError'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { errorMessage } from '@/lib/api'
import { routes } from '@/lib/routes'

export default function Login() {
  const { user, loading, login } = useAuth()
  const { t } = useTranslation()
  const location = useLocation()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [remember, setRemember] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  if (loading) return null
  if (user) {
    // Set by RequireAuth, never read from the address, so it cannot point to another site.
    const from = (location.state as { from?: string } | null)?.from
    return <Navigate to={from ?? routes.home} replace />
  }

  async function onSubmit(event: SubmitEvent) {
    event.preventDefault()
    setSubmitting(true)
    setError(null)
    try {
      await login(email, password, remember)
    } catch (err) {
      setError(errorMessage(err, { 401: t('login.invalid'), 429: t('errors.throttled') }))
      setSubmitting(false)
    }
  }

  return (
    <main className="mx-auto flex min-h-svh max-w-sm flex-col justify-center gap-4 p-4">
      <p className="text-center font-heading text-2xl font-semibold">isapantry</p>
      <Card>
        <CardHeader>
          <CardTitle>
            <h1>{t('login.title')}</h1>
          </CardTitle>
        </CardHeader>
        <CardContent>
          <form className="flex flex-col gap-4" onSubmit={(event) => void onSubmit(event)}>
            <Field
              label={t('common.email')}
              type="email"
              autoComplete="username"
              required
              value={email}
              onValue={setEmail}
            />
            <Field
              label={t('common.password')}
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onValue={setPassword}
            />
            {/* The browser's own checkbox, because Enter in it submits the form. */}
            <label className="flex min-h-10 items-center gap-3 text-sm font-medium">
              <input
                type="checkbox"
                className="size-5 accent-primary"
                checked={remember}
                onChange={(event) => setRemember(event.target.checked)}
              />
              {t('login.remember')}
            </label>
            <FormError>{error}</FormError>
            <Button type="submit" size="lg" disabled={submitting}>
              {submitting ? t('login.submitting') : t('login.submit')}
            </Button>
          </form>
        </CardContent>
      </Card>
      <p className="text-center text-sm text-muted-foreground">{t('login.hint')}</p>
    </main>
  )
}
