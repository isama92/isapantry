import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router'
import { toast } from 'sonner'
import PageTitle from '@/components/PageTitle'
import HouseholdForm, { type HouseholdPayload } from '@/components/households/HouseholdForm'
import { Card, CardContent } from '@/components/ui/card'
import { api } from '@/lib/api'
import { endpoints } from '@/lib/endpoints'
import { routes } from '@/lib/routes'
import type { Household } from '@/lib/types'

export default function HouseholdCreate() {
  const { t, i18n } = useTranslation()
  const navigate = useNavigate()

  async function create(payload: Partial<HouseholdPayload>) {
    const household = await api.post<Household>(endpoints.households.root, {
      ...payload,
      // What is on the screen, for the names of the first locations.
      language: i18n.language,
    })
    toast.success(t('households.created'))
    // To its own page, because inviting somebody is the next step.
    await navigate(routes.household.to(household.id), { replace: true })
  }

  return (
    <div className="flex flex-col gap-4">
      <PageTitle title={t('households.newTitle')} />
      <Card>
        <CardContent>
          <HouseholdForm submitLabel={t('households.create')} onSave={create} />
        </CardContent>
      </Card>
    </div>
  )
}
