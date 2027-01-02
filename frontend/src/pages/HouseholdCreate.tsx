import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router'
import { toast } from 'sonner'
import HouseholdForm, { type HouseholdPayload } from '@/components/households/HouseholdForm'
import { api } from '@/lib/api'
import { endpoints } from '@/lib/endpoints'
import { routes } from '@/lib/routes'
import type { Household } from '@/lib/types'

export default function HouseholdCreate() {
  const { t } = useTranslation()
  const navigate = useNavigate()

  async function create(payload: Partial<HouseholdPayload>) {
    const household = await api.post<Household>(endpoints.households.root, payload)
    toast.success(t('households.created'))
    // To its own page, because inviting somebody is the next step.
    await navigate(routes.household.to(household.id), { replace: true })
  }

  return (
    <>
      <h1 className="mb-6 text-2xl font-semibold">{t('households.newTitle')}</h1>
      <HouseholdForm submitLabel={t('households.create')} onSave={create} />
    </>
  )
}
