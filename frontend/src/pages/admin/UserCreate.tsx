import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router'
import { toast } from 'sonner'
import UserForm, { type UserPayload } from '@/components/UserForm'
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
    <>
      <h1 className="mb-6 text-2xl font-semibold">{t('users.newTitle')}</h1>
      <UserForm onSave={create} />
    </>
  )
}
