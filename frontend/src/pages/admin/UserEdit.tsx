import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate, useParams } from 'react-router'
import { toast } from 'sonner'
import { useAuth } from '@/auth/useAuth'
import ConfirmButton from '@/components/ConfirmButton'
import FormError from '@/components/FormError'
import PageTitle from '@/components/PageTitle'
import UserForm, { type UserPayload } from '@/components/UserForm'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { api, errorMessage } from '@/lib/api'
import { endpoints } from '@/lib/endpoints'
import { routes } from '@/lib/routes'
import type { User } from '@/lib/types'

export default function UserEdit() {
  const { user: me, adopt } = useAuth()
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { id = '' } = useParams()
  const endpoint = endpoints.adminUsers.byId(id)
  const [user, setUser] = useState<User | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    api
      .get<User>(endpoint)
      .then((loaded) => {
        if (!cancelled) setUser(loaded)
      })
      .catch((err: unknown) => {
        // A 422 means that the id in the address is not a number.
        const notFound = t('users.notFound')
        if (!cancelled) setError(errorMessage(err, { 404: notFound, 422: notFound }))
      })
    return () => {
      cancelled = true
    }
  }, [endpoint, t])

  async function save(payload: Partial<UserPayload>) {
    const saved = await api.patch<User>(endpoint, payload)
    if (saved.id === me?.id) adopt(saved)
    toast.success(t('users.saved'))
    await navigate(routes.admin.users)
  }

  async function change(request: () => Promise<unknown>, done: string) {
    setError(null)
    try {
      await request()
      toast.success(done)
      await navigate(routes.admin.users)
    } catch (err) {
      setError(errorMessage(err))
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <PageTitle title={t('users.editTitle')} />
      {user && (
        <Card>
          <CardContent>
            <UserForm user={user} onSave={save} />
          </CardContent>
        </Card>
      )}
      {!user && !error && <p className="text-muted-foreground">{t('common.loading')}</p>}
      {user && user.id !== me?.id && (
        <section className="flex flex-col items-start gap-3 px-2 pt-2">
          {user.status === 'disabled' ? (
            <>
              <p className="text-sm text-muted-foreground">{t('users.enableText')}</p>
              <Button
                variant="outline"
                onClick={() =>
                  void change(
                    () => api.patch(endpoint, { status: 'active' }),
                    t('users.enableDone'),
                  )
                }
              >
                {t('users.enable')}
              </Button>
            </>
          ) : (
            <ConfirmButton
              variant="destructive"
              label={t('users.disable')}
              title={t('users.disableTitle', { name: `${user.first_name} ${user.last_name}` })}
              text={t('users.disableText')}
              onConfirm={() => void change(() => api.delete(endpoint), t('users.disableDone'))}
            />
          )}
        </section>
      )}
      <FormError>{error}</FormError>
    </div>
  )
}
