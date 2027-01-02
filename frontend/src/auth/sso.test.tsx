import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { beforeEach, expect, test } from 'vitest'
import {
  heading,
  member,
  renderApp,
  signedInAs,
  signedOut,
  stubApi,
  withProvider,
} from '@/test/utils'

const INVITE = '/invite#the-token'
const invitation = {
  'POST /api/v1/invitations/preview': {
    body: { household_name: 'Home', owner_first_name: 'Ada', already_member: false },
  },
}
const button = () => screen.findByRole('link', { name: 'Sign in with Authentik' })

beforeEach(() => sessionStorage.clear())

/** Clicks the button, and leaves the page as the browser does on the way to the provider. */
async function goToProvider(path: string) {
  const api = stubApi(withProvider)
  renderApp(path)
  const link = await button()
  // jsdom cannot leave the page.
  link.addEventListener('click', (event) => event.preventDefault())
  fireEvent.click(link)
  cleanup()
  return { api, href: link.getAttribute('href') }
}

test('shows nothing of it without a provider', async () => {
  const api = stubApi(signedOut)
  renderApp('/login')

  await waitFor(() => expect(api.calls).toHaveLength(2))
  expect(await heading('Sign in')).toBeVisible()
  expect(screen.queryByRole('link')).not.toBeInTheDocument()
  expect(screen.queryByText('or')).not.toBeInTheDocument()
})

test('the password still works when the methods cannot be loaded', async () => {
  stubApi({
    ...signedInAs(member),
    ...signedOut,
    'GET /api/v1/auth/methods': { status: 502 },
    'POST /api/v1/auth/login': { body: member },
  })
  const user = renderApp('/login')

  await user.type(await screen.findByLabelText('Email'), 'member@example.com')
  await user.type(screen.getByLabelText('Password'), 'a password')
  await user.click(screen.getByRole('button', { name: 'Sign in' }))

  expect(await screen.findByText('Hello Test')).toBeVisible()
})

test('an invitation survives the way through the provider, without showing its token', async () => {
  const { api, href } = await goToProvider(INVITE)
  expect(href).toBe('/api/v1/auth/oidc/start')

  const back = stubApi({ ...signedInAs(member), ...invitation })
  renderApp('/login?sso=ok')

  expect(await screen.findByText(/Home/)).toBeVisible()
  expect(back.sent('POST', '/api/v1/invitations/preview')).toEqual([{ token: 'the-token' }])
  for (const { url } of [...api.calls, ...back.calls]) expect(url).not.toContain('the-token')
  // Used once.
  expect(sessionStorage).toHaveLength(0)
})

test('a refusal is explained, and the password login still goes to the invitation', async () => {
  await goToProvider(INVITE)
  stubApi({
    ...signedInAs(member),
    ...withProvider,
    ...invitation,
    'POST /api/v1/auth/login': { body: member },
  })
  const user = renderApp('/login?sso_error=no_account')

  expect(await screen.findByRole('alert')).toHaveTextContent(
    'There is no account here with your email address. Ask an admin to create one.',
  )
  // Also after the page is loaded again.
  expect(sessionStorage).toHaveLength(1)
  await user.type(screen.getByLabelText('Email'), 'member@example.com')
  await user.type(screen.getByLabelText('Password'), 'a password')
  await user.click(screen.getByRole('button', { name: 'Sign in' }))

  expect(await screen.findByText(/Home/)).toBeVisible()
  expect(sessionStorage).toHaveLength(0)
})

test('an address that was left behind is not for the next person', async () => {
  await goToProvider('/profile')
  expect(sessionStorage).toHaveLength(1)

  stubApi(signedOut)
  renderApp('/login')

  expect(await heading('Sign in')).toBeVisible()
  expect(sessionStorage).toHaveLength(0)
})

test('somebody who is signed in already does not go to an address that was left behind', async () => {
  await goToProvider('/profile')

  stubApi(signedInAs(member))
  renderApp('/login')

  expect(await screen.findByText('Hello Test')).toBeVisible()
  expect(sessionStorage).toHaveLength(0)
})

test.each([
  null,
  'profile',
  'https://evil.example/profile',
  '//evil.example/profile',
  '/\\evil.example/profile',
  '/\t/evil.example/profile',
])('does not leave this site for %j', async (path) => {
  if (path) sessionStorage.setItem('isapantry-return-path', path)
  stubApi(signedInAs(member))

  renderApp('/login?sso=ok')

  expect(await screen.findByText('Hello Test')).toBeVisible()
})

test.each([
  ['account_disabled', 'Your account is disabled. Ask an admin to enable it.'],
  ['already_linked', /linked to another account at the sign-in provider/],
  ['email_unverified', /does not say that your email address is verified/],
  ['provider', /through the provider did not work/],
  ['state', /took too long, or was started in another browser/],
  ['throttled', /Too many attempts/],
  ['something new', 'Could not sign you in. Please try again.'],
])('explains the refusal %s', async (code, message) => {
  stubApi(withProvider)
  renderApp(`/login?sso_error=${encodeURIComponent(code)}`)

  expect(await screen.findByRole('alert')).toHaveTextContent(message)
  expect(await button()).toBeVisible()
})
