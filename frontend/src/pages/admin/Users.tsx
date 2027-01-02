import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { useAuth } from '@/auth/useAuth'
import FormError from '@/components/FormError'
import Pager from '@/components/Pager'
import PageTitle from '@/components/PageTitle'
import RowLink from '@/components/RowLink'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { errorMessage } from '@/lib/api'
import { endpoints } from '@/lib/endpoints'
import { routes } from '@/lib/routes'
import type { Page, User } from '@/lib/types'
import { usePagedSearch } from '@/lib/usePagedSearch'

export default function Users() {
  const { user: me } = useAuth()
  const { t } = useTranslation()
  const {
    data: users,
    error,
    input,
    setInput,
    page,
    setPage,
  } = usePagedSearch<Page<User>>(endpoints.adminUsers.root)

  return (
    <div className="flex flex-col gap-4">
      <PageTitle title={t('users.title')}>
        <Button asChild>
          <Link to={routes.admin.newUser}>{t('users.add')}</Link>
        </Button>
      </PageTitle>
      <Input
        type="search"
        maxLength={255}
        aria-label={t('users.search')}
        placeholder={t('users.search')}
        value={input}
        onChange={(event) => setInput(event.target.value)}
      />
      <FormError>{error ? errorMessage(error) : null}</FormError>
      {!users && !error && <p className="text-muted-foreground">{t('common.loading')}</p>}
      {users && (
        <>
          {users.items.length === 0 ? (
            <p className="text-muted-foreground">{t('users.none')}</p>
          ) : (
            <Card className="py-0">
              <ul className="divide-y">
                {users.items.map((user) => (
                  <li key={user.id}>
                    <RowLink to={routes.admin.editUser.to(user.id)}>
                      <span className="min-w-36 flex-1">
                        <span className="block truncate font-medium">
                          {user.first_name} {user.last_name}
                        </span>
                        <span className="block truncate text-sm text-muted-foreground">
                          {user.email}
                        </span>
                      </span>
                      <span className="flex flex-wrap gap-1">
                        {user.id === me?.id && <Badge variant="outline">{t('users.you')}</Badge>}
                        {user.is_admin && <Badge variant="secondary">{t('users.admin')}</Badge>}
                        {user.status === 'disabled' && (
                          <Badge variant="destructive">{t('users.disabled')}</Badge>
                        )}
                      </span>
                    </RowLink>
                  </li>
                ))}
              </ul>
            </Card>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2 px-2 text-sm text-muted-foreground">
            <span>{t('users.total', { count: users.total })}</span>
            <Pager list={users} page={page} onPage={setPage} />
          </div>
        </>
      )}
    </div>
  )
}
