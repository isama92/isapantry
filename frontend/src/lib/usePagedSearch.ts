import { useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router'
import type { Page } from '@/lib/types'
import { useKeepPlace } from '@/lib/useKeepPlace'
import { useLoad } from '@/lib/useLoad'

const SEARCH_DELAY_MS = 300

/** Otherwise the new rows start above the screen for somebody who was further down. */
const toTop = () => window.scrollTo(0, 0)

type Query = { search: string; filter: string; page: number }

/** In the history. A link to another list can pass it along with the `path` of that one. */
export type SearchState = { path: string; search: string } & Partial<Query>

const onlySearch = ({ search }: Query): Record<string, string> => (search ? { search } : {})

/**
 * A list with a search field, and with a filter when `paramsOf` says what that asks the backend for.
 * `path` may have a query of its own. What was searched for, the filter and the page are kept with the
 * page in the history, so that they are still there for somebody who comes back from a row. They only
 * count for the same `path`, because the same page can show the list of another household. `canShow` is
 * for a page that needs something else as well before it can show the rows.
 */
export function usePagedSearch<T extends Page<unknown>>(
  path: string,
  paramsOf = onlySearch,
  canShow = true,
) {
  const navigate = useNavigate()
  const location = useLocation()
  const state = location.state as SearchState | null
  const kept = state?.path === path ? state : null
  const [input, setInput] = useState(kept?.search ?? '')
  const [query, setQuery] = useState<Query>({
    search: input,
    filter: kept?.filter ?? '',
    page: kept?.page ?? 1,
  })

  // A tap on the tab of the page that is open already. It starts over, and so does its history.
  const [entry, setEntry] = useState(location.key)
  if (entry !== location.key) {
    setEntry(location.key)
    if (!kept) {
      setInput('')
      setQuery({ search: '', filter: '', page: 1 })
    }
  }

  function show(next: Query) {
    setQuery(next)
    toTop()
    void navigate('.', { replace: true, state: { path, ...next } satisfies SearchState })
  }

  useEffect(() => {
    const search = input.trim()
    if (search === query.search) return
    const timer = setTimeout(() => show({ ...query, search, page: 1 }), SEARCH_DELAY_MS)
    return () => clearTimeout(timer)
  })

  const params = new URLSearchParams({ page: String(query.page), ...paramsOf(query) })
  const wanted = `${path}${path.includes('?') ? '&' : '?'}${params}`
  const { data, loadedPath, sentAt, error, failedPath, reload, refresh, isLoading } =
    useLoad<T>(wanted)
  // The last page is gone when somebody else took away the rows that were on it.
  const pages = data ? Math.max(1, Math.ceil(data.total / data.page_size)) : 1
  if (loadedPath === wanted && query.page > pages) setQuery({ ...query, page: pages })
  useKeepPlace(canShow && loadedPath === wanted && query.page <= pages)

  const queryOf = (address: string | null) => new URLSearchParams(address?.split('?')[1])
  const loaded = queryOf(loadedPath)
  return {
    data,
    error,
    reload,
    refresh,
    isLoading,
    sentAt,
    input,
    setInput,
    search: query.search,
    /** What the rows in `data` were asked for, which are still the previous ones during a load. */
    loaded,
    /** What the error is an answer to. */
    failed: queryOf(failedPath),
    /** What they were searched for. */
    searched: loaded.get('search') ?? '',
    filter: query.filter,
    setFilter: (filter: string) => show({ ...query, filter, page: 1 }),
    page: query.page,
    setPage: (page: number) => show({ ...query, page }),
  }
}
