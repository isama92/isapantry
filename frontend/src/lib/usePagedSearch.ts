import { useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router'
import type { Page } from '@/lib/types'
import { useLoad } from '@/lib/useLoad'

const SEARCH_DELAY_MS = 300

/** Otherwise the new rows start above the screen for somebody who was further down. */
const toTop = () => window.scrollTo(0, 0)

/** In the history. A link to another list can pass it along with the `path` of that one. */
export type SearchState = { path: string; search: string }

/**
 * A list with a search field. `path` may have a query of its own. What was searched for is kept with
 * the page in the history, so that it is still there for somebody who comes back from a row. It only counts
 * for the same `path`, because the same page can show the list of another household.
 */
export function usePagedSearch<T extends Page<unknown>>(path: string) {
  const navigate = useNavigate()
  const state = useLocation().state as SearchState | null
  const [input, setInput] = useState(state?.path === path ? state.search : '')
  const [query, setQuery] = useState({ search: input, page: 1 })

  useEffect(() => {
    const search = input.trim()
    if (search === query.search) return
    const timer = setTimeout(() => {
      setQuery({ search, page: 1 })
      toTop()
      void navigate('.', { replace: true, state: { path, search } satisfies SearchState })
    }, SEARCH_DELAY_MS)
    return () => clearTimeout(timer)
  }, [input, query.search, navigate, path])

  const params = new URLSearchParams({ page: String(query.page) })
  if (query.search) params.set('search', query.search)
  const wanted = `${path}${path.includes('?') ? '&' : '?'}${params}`
  const { data, loadedPath, error, reload } = useLoad<T>(wanted)
  // The last page is gone when somebody else took away the rows that were on it.
  const pages = data ? Math.max(1, Math.ceil(data.total / data.page_size)) : 1
  if (loadedPath === wanted && query.page > pages) setQuery({ ...query, page: pages })

  return {
    data,
    error,
    reload,
    input,
    setInput,
    search: query.search,
    /** What the rows in `data` were searched for. */
    searched: new URLSearchParams(loadedPath?.split('?')[1]).get('search') ?? '',
    page: query.page,
    setPage: (page: number) => {
      setQuery({ ...query, page })
      toTop()
    },
  }
}
