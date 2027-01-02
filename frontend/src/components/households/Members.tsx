import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useAuth } from '@/auth/useAuth'
import ConfirmButton from '@/components/ConfirmButton'
import FormError from '@/components/FormError'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { api, errorMessage } from '@/lib/api'
import type { Member } from '@/lib/types'
import { useLoad } from '@/lib/useLoad'

type Props = { path: string; isOwner: boolean; onTransferred: () => void }

export default function Members({ path, isOwner, onTransferred }: Props) {
  const { user: me } = useAuth()
  const { t } = useTranslation()
  const { data: members, error: loadError, reload } = useLoad<Member[]>(`${path}/members`)
  const [error, setError] = useState<string | null>(null)

  async function change(request: () => Promise<unknown>, done: string) {
    setError(null)
    try {
      await request()
      toast.success(done)
    } catch (err) {
      const gone = t('households.notMember')
      setError(errorMessage(err, { 400: gone, 403: t('households.onlyOwner'), 404: gone }))
    }
    // After a refusal too, because then the list is out of date.
    reload()
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>{t('households.people')}</h2>
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <FormError>{error ?? (loadError ? errorMessage(loadError) : null)}</FormError>
        {members && (
          <ul className="divide-y">
            {members.map((member) => {
              const name = `${member.first_name} ${member.last_name}`
              return (
                <li key={member.id} className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0">
                  <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                    <span className="max-w-full font-semibold break-words">{name}</span>
                    <span className="flex shrink-0 gap-1">
                      {member.id === me?.id && (
                        <Badge variant="outline">{t('households.you')}</Badge>
                      )}
                      {member.role === 'owner' && (
                        <Badge variant="secondary">{t('households.owner')}</Badge>
                      )}
                    </span>
                  </div>
                  {isOwner && member.id !== me?.id && (
                    <div className="flex flex-wrap gap-2 *:flex-1">
                      <ConfirmButton
                        variant="outline"
                        label={t('households.makeOwner')}
                        aria-label={t('households.makeOwnerLabel', { name })}
                        title={t('households.makeOwnerTitle', { name })}
                        text={t('households.makeOwnerText')}
                        onConfirm={() =>
                          void change(async () => {
                            await api.put(`${path}/owner`, { user_id: member.id })
                            onTransferred()
                          }, t('households.madeOwner'))
                        }
                      />
                      <ConfirmButton
                        variant="destructive"
                        label={t('households.remove')}
                        aria-label={t('households.removeLabel', { name })}
                        title={t('households.removeTitle', { name })}
                        text={t('households.removeText')}
                        onConfirm={() =>
                          void change(
                            () => api.delete(`${path}/members/${member.id}`),
                            t('households.removed'),
                          )
                        }
                      />
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  )
}
