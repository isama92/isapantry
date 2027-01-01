import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import Field from '@/components/Field'
import FormError from '@/components/FormError'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { api, errorMessage } from '@/lib/api'
import { routes } from '@/lib/routes'
import type { Invitation } from '@/lib/types'
import { useLoad } from '@/lib/useLoad'

export default function Invitations({ path }: { path: string }) {
  const { t, i18n } = useTranslation()
  const root = `${path}/invitations`
  const { data: invitations, error: loadError, reload } = useLoad<Invitation[]>(root)
  const [link, setLink] = useState<{ id: number; url: string } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function change(request: () => Promise<void>) {
    setBusy(true)
    setError(null)
    try {
      await request()
    } catch (err) {
      setError(errorMessage(err, { 403: t('households.onlyOwner'), 404: t('households.notFound') }))
    } finally {
      setBusy(false)
    }
    reload()
  }

  const create = () =>
    change(async () => {
      const { id, token } = await api.post<Invitation & { token: string }>(root)
      setLink({ id, url: `${window.location.origin}${routes.invite}#${token}` })
    })

  const revoke = (id: number) =>
    change(async () => {
      await api.delete(`${root}/${id}`)
      if (link?.id === id) setLink(null)
      toast.success(t('invitations.revoked'))
    })

  async function copy(url: string) {
    setError(null)
    try {
      // Missing over plain HTTP, which then ends up below as well.
      await navigator.clipboard.writeText(url)
      toast.success(t('invitations.copied'))
    } catch {
      setError(t('invitations.copyError'))
    }
  }

  const until = (invitation: Invitation) =>
    new Date(invitation.expires_at).toLocaleString(
      i18n.language === 'en' ? 'en-GB' : i18n.language,
      {
        dateStyle: 'medium',
        timeStyle: 'short',
      },
    )

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>{t('invitations.title')}</h2>
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <p className="text-sm text-muted-foreground">{t('invitations.text')}</p>
        {link && (
          <div className="flex flex-col gap-3 rounded-lg border p-3">
            <Field
              label={t('invitations.newLink')}
              hint={t('invitations.once')}
              value={link.url}
              readOnly
              onFocus={(event) => event.target.select()}
            />
            <Button onClick={() => void copy(link.url)}>{t('invitations.copy')}</Button>
          </div>
        )}
        {invitations && invitations.length > 0 && (
          <ul className="divide-y">
            {invitations.map((invitation) => (
              <li key={invitation.id} className="flex items-center justify-between gap-3 py-2">
                <span className="text-sm">
                  {t('invitations.expires', { date: until(invitation) })}
                </span>
                <Button
                  variant="outline"
                  disabled={busy}
                  aria-label={t('invitations.revokeLabel', { date: until(invitation) })}
                  onClick={() => void revoke(invitation.id)}
                >
                  {t('invitations.revoke')}
                </Button>
              </li>
            ))}
          </ul>
        )}
        <FormError>{error ?? (loadError ? errorMessage(loadError) : null)}</FormError>
        <Button
          variant={link ? 'outline' : 'default'}
          disabled={busy}
          onClick={() => void create()}
        >
          {t('invitations.create')}
        </Button>
      </CardContent>
    </Card>
  )
}
