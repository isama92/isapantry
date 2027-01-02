import { useTranslation } from 'react-i18next'
import { useNavigate, useParams } from 'react-router'
import { toast } from 'sonner'
import FormError from '@/components/FormError'
import HouseholdForm, { type HouseholdPayload } from '@/components/households/HouseholdForm'
import Invitations from '@/components/households/Invitations'
import LeaveOrDelete from '@/components/households/LeaveOrDelete'
import Members from '@/components/households/Members'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { api, errorMessage } from '@/lib/api'
import { endpoints } from '@/lib/endpoints'
import { routes } from '@/lib/routes'
import { timezoneLabel } from '@/lib/timezones'
import type { Household as HouseholdData } from '@/lib/types'
import { useLoad } from '@/lib/useLoad'

export default function Household() {
  const { id = '' } = useParams()
  // The key starts over for another household, with what was loaded or typed for this one.
  return <HouseholdPage key={id} path={endpoints.households.byId(id)} />
}

function HouseholdPage({ path }: { path: string }) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { data: household, error, reload } = useLoad<HouseholdData>(path)

  if (!household) {
    if (!error) return <p className="text-muted-foreground">{t('common.loading')}</p>
    // A 422 means that the id in the address is not a number.
    const notFound = t('households.notFound')
    return <FormError>{errorMessage(error, { 404: notFound, 422: notFound })}</FormError>
  }

  async function save(payload: Partial<HouseholdPayload>) {
    await api.patch(path, payload)
    toast.success(t('households.saved'))
    reload()
  }

  const isOwner = household.role === 'owner'
  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold break-words">{household.name}</h1>
        {!isOwner && (
          <p className="mt-1 text-sm text-muted-foreground">
            {t('households.timezone')}: {timezoneLabel(household.timezone)}
          </p>
        )}
      </div>
      <Members path={path} isOwner={isOwner} onTransferred={reload} />
      {isOwner && (
        <>
          <Invitations path={path} />
          <Card>
            <CardHeader>
              <CardTitle>
                <h2>{t('households.settings')}</h2>
              </CardTitle>
            </CardHeader>
            <CardContent>
              <HouseholdForm household={household} submitLabel={t('common.save')} onSave={save} />
            </CardContent>
          </Card>
        </>
      )}
      <LeaveOrDelete
        path={path}
        household={household}
        onGone={() => void navigate(routes.households, { replace: true })}
      />
    </div>
  )
}
