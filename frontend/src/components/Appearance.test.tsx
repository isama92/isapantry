import { act, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, expect, test } from 'vitest'
import { THEMES } from '@/lib/themes'
import type { User } from '@/lib/types'
import { heading, member, renderApp, signedInAs, stubApi } from '@/test/utils'

const PROFILE = '/api/v1/profile'
const PATCH = `PATCH ${PROFILE}`
const chosen: User = { ...member, theme: 'frappe', accent_color: 'peach' }
const shown = () => {
  const { theme, accent } = document.documentElement.dataset
  return { theme, accent }
}
const swatch = (name: string) => screen.findByRole('radio', { name })

/** Keeps the account, and answers a request only when the test says so. */
function slowAccount(start: User) {
  let account = start
  const waiting: ((status: number) => void)[] = []
  const api = stubApi({
    ...signedInAs(start),
    'POST /api/v1/auth/logout': { status: 204 },
    [PATCH]: () =>
      new Promise((resolve) => {
        const change = api.sent('PATCH', PROFILE).at(-1) as Partial<User>
        waiting.push((status) => {
          if (status === 200) account = { ...account, ...change }
          resolve(status === 200 ? { body: account } : { status })
        })
      }),
  })
  return { api, waiting }
}

beforeEach(() => document.querySelector('meta[name="theme-color"]')?.remove())

test('has the language, the theme and the accent, in that order', async () => {
  stubApi(signedInAs(chosen))
  renderApp('/profile')

  const language = await screen.findByLabelText('Language')
  const theme = screen.getByLabelText('Theme')
  const accent = screen.getByRole('group', { name: /Accent colour/ })
  expect(language.compareDocumentPosition(theme)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
  expect(theme.compareDocumentPosition(accent)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
  expect(
    within(theme)
      .getAllByRole('option')
      .map((option) => option.textContent),
  ).toEqual(['Same as this device', 'Latte', 'Frappé', 'Macchiato', 'Mocha'])
  expect(theme).toHaveValue('frappe')
  expect(within(accent).getAllByRole('radio')).toHaveLength(14)
  expect(await swatch('Peach')).toBeChecked()
})

test('shows a theme at once, and saves only that', async () => {
  const { api, waiting } = slowAccount(chosen)
  const user = renderApp('/profile')

  await user.selectOptions(await screen.findByLabelText('Theme'), 'Mocha')
  expect(shown()).toEqual({ theme: 'mocha', accent: 'peach' })
  await waitFor(() => expect(waiting).toHaveLength(1))
  expect(screen.queryByText('Appearance saved')).not.toBeInTheDocument()
  waiting[0](200)

  expect(await screen.findByText('Appearance saved')).toBeVisible()
  expect(api.sent('PATCH', PROFILE)).toEqual([{ theme: 'mocha' }])
  expect(shown()).toEqual({ theme: 'mocha', accent: 'peach' })
})

test('selects the default for somebody who has not chosen', async () => {
  stubApi(signedInAs(member))
  renderApp('/profile')

  expect(await screen.findByLabelText('Theme')).toHaveValue('latte')
  expect(await swatch('Flamingo')).toBeChecked()
  expect(shown()).toEqual({ theme: 'latte', accent: 'flamingo' })
})

test('saves following the device as a choice of its own', async () => {
  const { api, waiting } = slowAccount(chosen)
  const user = renderApp('/profile')

  await user.selectOptions(await screen.findByLabelText('Theme'), 'Same as this device')
  await waitFor(() => expect(waiting).toHaveLength(1))
  waiting[0](200)

  expect(await screen.findByText('Appearance saved')).toBeVisible()
  expect(api.sent('PATCH', PROFILE)).toEqual([{ theme: 'device' }])
  // The device is a light one here.
  expect(shown()).toEqual({ theme: 'latte', accent: 'peach' })
  expect(screen.getByLabelText('Theme')).toHaveValue('device')
  expect(localStorage.getItem('isapantry-theme')).toBe('device')
})

test('goes back to the default when the first choice could not be saved', async () => {
  stubApi({ ...signedInAs(member), [PATCH]: { status: 502 } })
  const user = renderApp('/profile')

  await user.selectOptions(await screen.findByLabelText('Theme'), 'Mocha')

  expect(await screen.findByRole('alert')).toBeVisible()
  expect(shown()).toEqual({ theme: 'latte', accent: 'flamingo' })
  expect(localStorage.getItem('isapantry-theme')).toBeNull()
})

test('brings the old theme and accent back when saving fails', async () => {
  stubApi({ ...signedInAs(chosen), [PATCH]: { status: 502 } })
  const user = renderApp('/profile')

  await user.click(await swatch('Green'))

  expect(await screen.findByRole('alert')).toHaveTextContent('Something went wrong')
  expect(shown()).toEqual({ theme: 'frappe', accent: 'peach' })
  expect(await swatch('Peach')).toBeChecked()
  expect(localStorage.getItem('isapantry-accent')).toBe('peach')
})

test('sends quick choices one after the other, and ends with what was saved', async () => {
  const { api, waiting } = slowAccount(chosen)
  const user = renderApp('/profile')

  await user.click(await swatch('Green'))
  await user.click(await swatch('Teal'))
  await user.selectOptions(screen.getByLabelText('Theme'), 'Latte')
  await waitFor(() => expect(waiting).toHaveLength(1))
  waiting[0](200)
  await waitFor(() => expect(waiting).toHaveLength(2))
  // The answer about green must not undo what came after it.
  expect(shown()).toEqual({ theme: 'latte', accent: 'teal' })
  waiting[1](502)
  await waitFor(() => expect(waiting).toHaveLength(3))
  waiting[2](200)

  await waitFor(() => expect(shown()).toEqual({ theme: 'latte', accent: 'green' }))
  expect(screen.getByRole('alert')).toHaveTextContent('Something went wrong')
  expect(api.sent('PATCH', PROFILE)).toEqual([
    { accent_color: 'green' },
    { accent_color: 'teal' },
    { theme: 'latte' },
  ])
})

test('stays signed out when the rest of the queue fails in another way', async () => {
  const { api, waiting } = slowAccount(chosen)
  const user = renderApp('/profile')

  await user.click(await swatch('Green'))
  await user.click(await swatch('Teal'))
  await waitFor(() => expect(waiting).toHaveLength(1))
  waiting[0](401)

  expect(await heading('Sign in')).toBeVisible()
  expect(shown()).toEqual({ theme: 'frappe', accent: 'peach' })
  // The second one is not even sent.
  await act(async () => {})
  expect(api.sent('PATCH', PROFILE)).toHaveLength(1)
  expect(await heading('Sign in')).toBeVisible()
})

test.each([200, 502])('ignores a %i that comes after signing out', async (status) => {
  const { waiting } = slowAccount(chosen)
  const user = renderApp('/profile')

  await user.click(await swatch('Green'))
  await waitFor(() => expect(waiting).toHaveLength(1))
  await user.click(screen.getByRole('link', { name: 'More' }))
  await user.click(await screen.findByRole('button', { name: 'Sign out' }))
  expect(await heading('Sign in')).toBeVisible()
  await act(async () => waiting[0](status))

  expect(await heading('Sign in')).toBeVisible()
  expect(shown()).toEqual({ theme: 'frappe', accent: 'peach' })
  expect(screen.queryByText('Appearance saved')).not.toBeInTheDocument()
  expect(screen.queryByText(/last change on the profile/)).not.toBeInTheDocument()
})

test('says why the colours change back on another page', async () => {
  const { waiting } = slowAccount(chosen)
  const user = renderApp('/profile')

  await user.click(await swatch('Green'))
  await waitFor(() => expect(waiting).toHaveLength(1))
  await user.click(screen.getByRole('link', { name: 'Pantry' }))
  expect(await screen.findByText('Hello Test')).toBeVisible()
  waiting[0](502)

  expect(await screen.findByText(/last change on the profile page could not/)).toBeVisible()
  expect(shown()).toEqual({ theme: 'frappe', accent: 'peach' })
})

test('keeps a new name when the accent before it could not be saved', async () => {
  const { waiting } = slowAccount(chosen)
  const user = renderApp('/profile')

  await user.click(await swatch('Green'))
  const name = screen.getByLabelText('First name')
  await user.clear(name)
  await user.type(name, 'Renamed')
  await user.click(screen.getByRole('button', { name: 'Save' }))
  await waitFor(() => expect(waiting).toHaveLength(1))
  waiting[0](502)
  await waitFor(() => expect(waiting).toHaveLength(2))
  waiting[1](200)
  expect(await screen.findByText('Name saved')).toBeVisible()
  await user.click(screen.getByRole('link', { name: 'Pantry' }))

  expect(await screen.findByText('Hello Renamed')).toBeVisible()
  expect(shown()).toEqual({ theme: 'frappe', accent: 'peach' })
})

test('goes back to what another tab chose, not to the account as it was read', async () => {
  const { waiting } = slowAccount(chosen)
  const user = renderApp('/profile')
  const green = await swatch('Green')
  localStorage.setItem('isapantry-theme', 'mocha')
  act(() => void window.dispatchEvent(new StorageEvent('storage', { key: 'isapantry-theme' })))

  await user.click(green)
  await waitFor(() => expect(waiting).toHaveLength(1))
  waiting[0](502)

  expect(await screen.findByRole('alert')).toBeVisible()
  expect(shown()).toEqual({ theme: 'mocha', accent: 'peach' })
  expect(localStorage.getItem('isapantry-theme')).toBe('mocha')
})

test('keeps the order when the page is left and opened again', async () => {
  const { api, waiting } = slowAccount(chosen)
  const user = renderApp('/profile')

  await user.click(await swatch('Green'))
  await user.click(screen.getByRole('link', { name: 'More' }))
  await user.click(await screen.findByRole('link', { name: 'Profile' }))
  await user.click(await swatch('Teal'))
  await waitFor(() => expect(waiting).toHaveLength(1))
  waiting[0](200)
  await waitFor(() => expect(waiting).toHaveLength(2))
  expect(shown().accent).toBe('teal')
  await act(async () => waiting[1](200))

  await waitFor(() => expect(shown().accent).toBe('teal'))
  expect(api.sent('PATCH', PROFILE)).toEqual([{ accent_color: 'green' }, { accent_color: 'teal' }])
})

test('hides the accents for a theme that has none', async () => {
  const [latte] = THEMES
  Object.assign(latte, { accents: false })
  try {
    stubApi(signedInAs({ ...member, theme: 'latte' }))
    renderApp('/profile')

    expect(await screen.findByLabelText('Theme')).toHaveValue('latte')
    expect(screen.queryByRole('radio')).not.toBeInTheDocument()
  } finally {
    Object.assign(latte, { accents: true })
  }
})

test('does not sign somebody in again whose session has ended', async () => {
  stubApi({ ...signedInAs(chosen), [PATCH]: { status: 401 } })
  const user = renderApp('/profile')

  await user.click(await swatch('Green'))

  expect(await heading('Sign in')).toBeVisible()
  await waitFor(() => expect(shown()).toEqual({ theme: 'frappe', accent: 'peach' }))
  expect(await heading('Sign in')).toBeVisible()
})
