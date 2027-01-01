import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate, useParams } from 'react-router'
import { toast } from 'sonner'
import { useAuth } from '@/auth/useAuth'
import FormError from '@/components/FormError'
import UserForm, { type UserPayload } from '@/components/UserForm'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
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
    <>
      <h1 className="mb-6 text-2xl font-semibold">{t('users.editTitle')}</h1>
      {user && <UserForm user={user} onSave={save} />}
      {!user && !error && <p className="text-muted-foreground">{t('common.loading')}</p>}
      {user && user.id !== me?.id && (
        <section className="mt-8 flex flex-col items-start gap-3 border-t pt-6">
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
            <AlertDialog>
              <AlertDialogTrigger asChild>
                <Button variant="destructive">{t('users.disable')}</Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle className="max-w-full break-words">
                    {t('users.disableTitle', { name: `${user.first_name} ${user.last_name}` })}
                  </AlertDialogTitle>
                  <AlertDialogDescription>{t('users.disableText')}</AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
                  <AlertDialogAction
                    variant="destructive"
                    onClick={() => void change(() => api.delete(endpoint), t('users.disableDone'))}
                  >
                    {t('users.disable')}
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          )}
        </section>
      )}
      <div className="mt-4">
        <FormError>{error}</FormError>
      </div>
    </>
  )
}
