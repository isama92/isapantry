import { useEffect, useState, type SubmitEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Navigate, useLocation, useSearchParams } from 'react-router'
import { useAuth } from '@/auth/useAuth'
import Field from '@/components/Field'
import FormError from '@/components/FormError'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { errorMessage } from '@/lib/api'
import { endpoints } from '@/lib/endpoints'
import { routes } from '@/lib/routes'
import { forgetReturnPath, readReturnPath, rememberReturnPath, ssoErrorKey } from '@/lib/sso'
import type { AuthMethods } from '@/lib/types'
import { useLoad } from '@/lib/useLoad'

export default function Login() {
  const { user, loading, login } = useAuth()
  const { t } = useTranslation()
  const location = useLocation()
  const [params] = useSearchParams()
  const ssoError = params.get('sso_error')
  const backFromProvider = ssoError !== null || params.has('sso')
  const [from] = useState(() => {
    // Set by RequireAuth, never read from the address, so it cannot point to another site.
    const asked = (location.state as { from?: string } | null)?.from
    return asked ?? (backFromProvider ? readReturnPath() : null) ?? routes.home
  })
  // When this fails there is still the password, so nobody needs to hear about it.
  const { data: methods } = useLoad<AuthMethods>(endpoints.auth.methods)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [remember, setRemember] = useState(false)
  const [error, setError] = useState<string | null>(ssoError && t(ssoErrorKey(ssoError)))
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    // Used now, or left behind by somebody who never came back from the provider. After a refusal
    // it stays, for the next attempt.
    if (user || !backFromProvider) forgetReturnPath()
  }, [user, backFromProvider])

  if (loading) return null
  if (user) return <Navigate to={from} replace />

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
          {methods?.sso_provider && (
            <>
              <p className="my-4 text-center text-sm text-muted-foreground">{t('login.or')}</p>
              {/* A link and not a request, because the whole page goes to the provider. */}
              <Button asChild variant="outline" size="lg" className="h-auto min-h-11 w-full">
                <a href={endpoints.auth.ssoStart} onClick={() => rememberReturnPath(from)}>
                  <span className="min-w-0 py-2 wrap-anywhere whitespace-normal">
                    {t('login.sso', { provider: methods.sso_provider })}
                  </span>
                </a>
              </Button>
            </>
          )}
        </CardContent>
      </Card>
      <p className="text-center text-sm text-muted-foreground">{t('login.hint')}</p>
    </main>
  )
}
