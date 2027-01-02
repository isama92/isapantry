import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router'
import { toast } from 'sonner'
import PageTitle from '@/components/PageTitle'
import UserForm, { type UserPayload } from '@/components/UserForm'
import { Card, CardContent } from '@/components/ui/card'
import { api } from '@/lib/api'
import { endpoints } from '@/lib/endpoints'
import { routes } from '@/lib/routes'

export default function UserCreate() {
  const { t } = useTranslation()
  const navigate = useNavigate()

  async function create(payload: Partial<UserPayload>) {
    await api.post(endpoints.adminUsers.root, payload)
    toast.success(t('users.created'))
    await navigate(routes.admin.users)
  }

  return (
    <div className="flex flex-col gap-4">
      <PageTitle title={t('users.newTitle')} />
      <Card>
        <CardContent>
          <UserForm onSave={create} />
        </CardContent>
      </Card>
    </div>
  )
}
