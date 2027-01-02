import { useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router'
import type { Page } from '@/lib/types'
import { useLoad } from '@/lib/useLoad'

const SEARCH_DELAY_MS = 300

/**
 * A list with a search field. `path` may have a query of its own. What was searched for is kept with
 * the page in the history, so that it is still there for somebody who comes back from a row.
 */
export function usePagedSearch<T extends Page<unknown>>(path: string) {
  const navigate = useNavigate()
  const state = useLocation().state as { search?: string } | null
  const [input, setInput] = useState(state?.search ?? '')
  const [query, setQuery] = useState({ search: input, page: 1 })

  useEffect(() => {
    const search = input.trim()
    if (search === query.search) return
    const timer = setTimeout(() => {
      setQuery({ search, page: 1 })
      void navigate('.', { replace: true, state: { search } })
    }, SEARCH_DELAY_MS)
    return () => clearTimeout(timer)
  }, [input, query.search, navigate])

  const params = new URLSearchParams({ page: String(query.page) })
  if (query.search) params.set('search', query.search)
  const { data, error } = useLoad<T>(`${path}${path.includes('?') ? '&' : '?'}${params}`)
  return {
    data,
    error,
    input,
    setInput,
    search: query.search,
    page: query.page,
    setPage: (page: number) => setQuery({ ...query, page }),
  }
}
