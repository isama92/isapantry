import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { useAuth } from '@/auth/useAuth'
import FormError from '@/components/FormError'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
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
      <div className="flex items-center justify-between gap-2">
        <h1 className="text-2xl font-semibold">{t('users.title')}</h1>
        <Button asChild>
          <Link to={routes.admin.newUser}>{t('users.add')}</Link>
        </Button>
      </div>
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
            <ul className="divide-y rounded-xl border">
              {users.items.map((user) => (
                <li key={user.id}>
                  <Link
                    to={routes.admin.editUser.to(user.id)}
                    className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-muted"
                  >
                    <span className="min-w-0">
                      <span className="block truncate font-medium">
                        {user.first_name} {user.last_name}
                      </span>
                      <span className="block truncate text-sm text-muted-foreground">
                        {user.email}
                      </span>
                    </span>
                    <span className="flex shrink-0 flex-wrap justify-end gap-1">
                      {user.id === me?.id && <Badge variant="outline">{t('users.you')}</Badge>}
                      {user.is_admin && <Badge variant="secondary">{t('users.admin')}</Badge>}
                      {user.status === 'disabled' && (
                        <Badge variant="destructive">{t('users.disabled')}</Badge>
                      )}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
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
