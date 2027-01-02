import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useEffect } from 'react'
import { MemoryRouter, useNavigate } from 'react-router'
import { vi } from 'vitest'
import App from '@/App'
import AuthProvider from '@/auth/AuthProvider'
import { Toaster } from '@/components/ui/sonner'
import type { User } from '@/lib/types'

export const member: User = {
  id: 2,
  email: 'member@example.com',
  first_name: 'Test',
  last_name: 'Member',
  is_admin: false,
  status: 'active',
  language: null,
  theme: null,
  accent_color: null,
}
export const admin: User = {
  ...member,
  id: 1,
  email: 'admin@example.com',
  last_name: 'Admin',
  is_admin: true,
}

type Answer = { status?: number; body?: unknown }
/** Keyed by method and path without the query, such as "GET /api/v1/profile". */
type Answers = Record<string, Answer | (() => Answer | Promise<Answer>)>

export function json(status: number, body?: unknown): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), { status })
}

/** Stands in for the backend. A request without an answer fails, and so does its test. */
export function stubApi(answers: Answers) {
  const calls: { method: string; url: string; body?: unknown; headers: Headers }[] = []
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    const method = init.method ?? 'GET'
    const body = init.body ? (JSON.parse(init.body as string) as unknown) : undefined
    calls.push({ method, url, body, headers: new Headers(init.headers) })
    const answer = answers[`${method} ${url.split('?')[0]}`]
    if (!answer) throw new Error(`no answer for ${method} ${url}`)
    const given = typeof answer === 'function' ? answer() : answer
    const { signal } = init
    const gaveUp = new Promise<never>((_, reject) =>
      signal?.addEventListener('abort', () => reject(signal.reason as Error)),
    )
    const { status = 200, body: content } = await Promise.race([given, gaveUp])
    return json(status, content)
  })
  return {
    calls,
    /** The bodies of all requests with this method and path. */
    sent: (method: string, url: string) =>
      calls.filter((call) => call.method === method && call.url === url).map((call) => call.body),
  }
}

export const signedOut: Answers = {
  'GET /api/v1/auth/me': { status: 401, body: { detail: 'Not authenticated' } },
  'GET /api/v1/auth/methods': { body: { sso_provider: null } },
}
export const withProvider: Answers = {
  ...signedOut,
  'GET /api/v1/auth/methods': { body: { sso_provider: 'Authentik' } },
}
/** In no household, which the start page asks for. */
export const signedInAs = (user: User): Answers => ({
  'GET /api/v1/auth/me': { body: user },
  'GET /api/v1/households': { body: [] },
})

/** The back button of the browser. */
export let goBack: () => void
function BackButton() {
  const navigate = useNavigate()
  useEffect(() => {
    goBack = () => void navigate(-1)
  }, [navigate])
  return null
}

/** The whole application at an address, because the pages depend on the routes and the user. */
export function renderApp(path: string) {
  render(
    <MemoryRouter initialEntries={[path]}>
      <AuthProvider>
        <App />
        <BackButton />
      </AuthProvider>
      <Toaster />
    </MemoryRouter>,
  )
  return userEvent.setup()
}

export const heading = (name: string | RegExp) => screen.findByRole('heading', { level: 1, name })
