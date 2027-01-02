import { screen, waitFor } from '@testing-library/react'
import { expect, test } from 'vitest'
import { useAuth } from '@/auth/useAuth'
import { admin, heading, member, renderApp, signedInAs, signedOut, stubApi } from '@/test/utils'
import { render } from '@testing-library/react'

async function fillIn(user: ReturnType<typeof renderApp>) {
  await user.type(await screen.findByLabelText('Email'), 'member@example.com')
  await user.type(screen.getByLabelText('Password'), 'a password')
}

test('signs in and goes to the page that was asked for', async () => {
  const api = stubApi({ ...signedOut, 'POST /api/v1/auth/login': { body: member } })
  const user = renderApp('/profile')

  await fillIn(user)
  await user.click(screen.getByLabelText('Keep me signed in'))
  await user.click(screen.getByRole('button', { name: 'Sign in' }))

  expect(await heading('Your profile')).toBeVisible()
  expect(api.sent('POST', '/api/v1/auth/login')).toEqual([
    { email: 'member@example.com', password: 'a password', remember: true },
  ])
})

test('submits with Enter, also from the checkbox', async () => {
  const api = stubApi({ ...signedOut, 'POST /api/v1/auth/login': { body: member } })
  const user = renderApp('/login')

  await fillIn(user)
  screen.getByLabelText('Keep me signed in').focus()
  await user.keyboard('{Enter}')

  expect(await screen.findByText('Hello Test')).toBeVisible()
  expect(api.sent('POST', '/api/v1/auth/login')).toMatchObject([{ remember: false }])
})

test.each([
  [401, 'The email or password is not correct.'],
  [429, 'Too many attempts. Please try again later.'],
])('explains a %i and lets the user try again', async (status, message) => {
  stubApi({ ...signedOut, 'POST /api/v1/auth/login': { status, body: { detail: 'English' } } })
  const user = renderApp('/login')

  await fillIn(user)
  await user.click(screen.getByRole('button', { name: 'Sign in' }))

  expect(await screen.findByRole('alert')).toHaveTextContent(message)
  expect(screen.getByRole('button', { name: 'Sign in' })).toBeEnabled()
  // A wrong password is not an ended session.
  expect(screen.queryByText(/session has ended/)).not.toBeInTheDocument()
})

test('cannot be submitted twice', async () => {
  stubApi({ ...signedOut, 'POST /api/v1/auth/login': () => new Promise(() => {}) })
  const user = renderApp('/login')

  await fillIn(user)
  await user.click(screen.getByRole('button', { name: 'Sign in' }))

  expect(screen.getByRole('button', { name: 'Signing in…' })).toBeDisabled()
})

test('shows nothing until it is known who is signed in', async () => {
  stubApi({ 'GET /api/v1/auth/me': () => new Promise(() => {}) })
  renderApp('/login')

  expect(screen.queryByRole('heading')).not.toBeInTheDocument()
})

test('skips the login page with a session', async () => {
  stubApi(signedInAs(member))
  renderApp('/login')

  expect(await screen.findByText('Hello Test')).toBeVisible()
})

test('uses the language and theme of the user, and keeps them for the login page', async () => {
  stubApi({
    ...signedInAs({ ...member, language: 'it', theme: 'frappe', accent_color: 'peach' }),
    'POST /api/v1/auth/logout': { status: 204 },
  })
  const root = document.documentElement
  const user = renderApp('/more')

  expect(await heading('Altro')).toBeVisible()
  expect(root.lang).toBe('it')
  expect(root.dataset).toMatchObject({ theme: 'frappe', accent: 'peach' })
  await user.click(screen.getByRole('button', { name: 'Esci' }))

  expect(await heading('Accedi')).toBeVisible()
  expect(localStorage.getItem('isapantry-language')).toBe('it')
  expect(localStorage.getItem('isapantry-theme')).toBe('frappe')
  expect(root.dataset).toMatchObject({ theme: 'frappe', accent: 'peach' })
})

test('does not keep the theme of somebody else', async () => {
  localStorage.setItem('isapantry-theme', 'mocha')
  localStorage.setItem('isapantry-accent', 'red')
  stubApi(signedInAs(member))
  renderApp('/')

  expect(await screen.findByText('Hello Test')).toBeVisible()
  // This user follows the device, which is a light one here.
  expect(document.documentElement.dataset).toMatchObject({ theme: 'latte', accent: 'blue' })
  expect(localStorage.getItem('isapantry-theme')).toBeNull()
})

test('stays signed in when signing out fails', async () => {
  stubApi({ ...signedInAs(member), 'POST /api/v1/auth/logout': { status: 502 } })
  const user = renderApp('/more')

  await user.click(await screen.findByRole('button', { name: 'Sign out' }))

  expect(await screen.findByText('Could not sign you out. Please try again.')).toBeVisible()
  expect(await heading('More')).toBeVisible()
})

test('goes back to the login page when the session has ended', async () => {
  stubApi({
    ...signedInAs(member),
    'PATCH /api/v1/profile': { status: 401, body: { detail: 'Not authenticated' } },
  })
  const user = renderApp('/profile')

  await user.click(await screen.findByRole('button', { name: 'Save' }))

  expect(await heading('Sign in')).toBeVisible()
  expect(await screen.findByText(/Your session has ended/)).toBeVisible()
})

test.each(['/admin/users', '/admin/users/new', '/admin/users/1'])(
  'keeps a normal user away from %s',
  async (path) => {
    const api = stubApi(signedInAs(member))
    renderApp(path)

    expect(await screen.findByText('Hello Test')).toBeVisible()
    expect(screen.queryByRole('link', { name: 'Users' })).not.toBeInTheDocument()
    expect(api.calls.filter((call) => call.url.includes('/admin/'))).toEqual([])
  },
)

test('shows an admin the way to the users', async () => {
  stubApi({
    ...signedInAs(admin),
    'GET /api/v1/admin/users': { body: { items: [], total: 0, page: 1, page_size: 20 } },
  })
  const user = renderApp('/')

  await user.click(await screen.findByRole('link', { name: 'More' }))
  await user.click(await screen.findByRole('link', { name: 'Users' }))

  expect(await heading('Users')).toBeVisible()
})

test('sends an unknown address to the start page', async () => {
  stubApi(signedInAs(member))
  renderApp('/nothing/here')

  await waitFor(async () => expect(await screen.findByText('Hello Test')).toBeVisible())
})

test('useAuth explains a missing provider', () => {
  function Lost() {
    useAuth()
    return null
  }
  expect(() => render(<Lost />)).toThrow(/AuthProvider/)
})
