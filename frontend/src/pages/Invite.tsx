import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useLocation, useNavigate } from 'react-router'
import { toast } from 'sonner'
import FormError from '@/components/FormError'
import PageTitle from '@/components/PageTitle'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { api, errorMessage } from '@/lib/api'
import { endpoints } from '@/lib/endpoints'
import { routes } from '@/lib/routes'
import type { Household, InvitationInfo } from '@/lib/types'

export default function Invite() {
  const token = useLocation().hash.slice(1)
  // The key starts over when another link is opened in the same tab.
  return <Invitation key={token} token={token} />
}

/** Opening a link only shows what it is for. Joining takes a click. */
function Invitation({ token }: { token: string }) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const [info, setInfo] = useState<InvitationInfo | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [joining, setJoining] = useState(false)

  useEffect(() => {
    let cancelled = false
    api
      .post<InvitationInfo>(endpoints.invitations.preview, { token })
      .then((loaded) => {
        if (!cancelled) setInfo(loaded)
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err)
      })
    return () => {
      cancelled = true
    }
  }, [token])

  async function join() {
    setJoining(true)
    setError(null)
    try {
      const household = await api.post<Household>(endpoints.invitations.accept, { token })
      toast.success(t('invitations.joined', { household: household.name }))
      await navigate(routes.household.to(household.id), { replace: true })
    } catch (err) {
      setError(err)
      setJoining(false)
    }
  }

  const household = info?.household_name
  return (
    <div className="flex flex-col gap-4">
      <PageTitle title={t('invitations.pageTitle')} />
      {!info && !error && <p className="text-muted-foreground">{t('common.loading')}</p>}
      {info && (
        <Card>
          <CardContent className="wrap-anywhere">
            {info.already_member
              ? t('invitations.already', { household })
              : t('invitations.question', { owner: info.owner_first_name, household })}
          </CardContent>
        </Card>
      )}
      <FormError>
        {error
          ? errorMessage(error, {
              404: t('invitations.invalid'),
              409: t('invitations.already', { household }),
              // The token was cut off or changed.
              422: t('invitations.invalid'),
            })
          : null}
      </FormError>
      {info && !info.already_member ? (
        <Button size="lg" disabled={joining} onClick={() => void join()}>
          {joining ? t('invitations.joining') : t('invitations.join')}
        </Button>
      ) : (
        <Button asChild variant="outline">
          <Link to={routes.households}>{t('invitations.toHouseholds')}</Link>
        </Button>
      )}
    </div>
  )
}
