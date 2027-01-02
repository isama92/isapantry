import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { useAuth } from '@/auth/useAuth'
import FormError from '@/components/FormError'
import PageTitle from '@/components/PageTitle'
import RowLink from '@/components/RowLink'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { api, errorMessage } from '@/lib/api'
import { endpoints } from '@/lib/endpoints'
import { routes } from '@/lib/routes'
import type { Page, User } from '@/lib/types'

const SEARCH_DELAY_MS = 300

export default function Users() {
  const { user: me } = useAuth()
  const { t } = useTranslation()
  const [input, setInput] = useState('')
  const [query, setQuery] = useState({ search: '', page: 1 })
  const [users, setUsers] = useState<Page<User> | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const search = input.trim()
    const timer = setTimeout(
      () => setQuery((prev) => (prev.search === search ? prev : { search, page: 1 })),
      SEARCH_DELAY_MS,
    )
    return () => clearTimeout(timer)
  }, [input])

  useEffect(() => {
    // An answer to an older question must not replace a newer one.
    let cancelled = false
    const params = new URLSearchParams({ page: String(query.page) })
    if (query.search) params.set('search', query.search)
    api
      .get<Page<User>>(`${endpoints.adminUsers.root}?${params}`)
      .then((page) => {
        if (cancelled) return
        setUsers(page)
        setError(null)
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(errorMessage(err))
      })
    return () => {
      cancelled = true
    }
  }, [query])

  const pages = users ? Math.max(1, Math.ceil(users.total / users.page_size)) : 1

  return (
    <div className="flex flex-col gap-4">
      <PageTitle title={t('users.title')}>
        <Button asChild>
          <Link to={routes.admin.newUser}>{t('users.add')}</Link>
        </Button>
      </PageTitle>
      <Input
        type="search"
        aria-label={t('users.search')}
        placeholder={t('users.search')}
        value={input}
        onChange={(event) => setInput(event.target.value)}
      />
      <FormError>{error}</FormError>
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
            {pages > 1 && (
              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={query.page <= 1}
                  onClick={() => setQuery({ ...query, page: query.page - 1 })}
                >
                  {t('users.previous')}
                </Button>
                <span>{t('users.page', { page: query.page, pages })}</span>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={query.page >= pages}
                  onClick={() => setQuery({ ...query, page: query.page + 1 })}
                >
                  {t('users.next')}
                </Button>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  )
}
