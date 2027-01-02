import { act, screen, waitFor } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import type { Household } from '@/lib/types'
import { heading, member, renderApp, signedInAs, signedOut, stubApi } from '@/test/utils'

const PREVIEW = 'POST /api/v1/invitations/preview'
const ACCEPT = 'POST /api/v1/invitations/accept'
const INVITATIONS = '/api/v1/households/7/invitations'

const household: Household = {
  id: 7,
  name: 'The flat',
  timezone: 'Europe/Rome',
  role: 'member',
  member_count: 2,
}
const info = { household_name: 'The flat', owner_first_name: 'Ada', already_member: false }
const page = {
  'GET /api/v1/households/7': { body: household },
  'GET /api/v1/households/7/members': { body: [] },
}
const refused = (status: number) => ({ status, body: { detail: 'English' } })

test('opening a link asks, and joining takes a click', async () => {
  const api = stubApi({
    ...signedInAs(member),
    ...page,
    [PREVIEW]: { body: info },
    [ACCEPT]: { body: household },
  })
  const user = renderApp('/invite#secret')

  expect(await screen.findByText('Ada invites you to join The flat.')).toBeVisible()
  expect(api.sent('POST', '/api/v1/invitations/accept')).toEqual([])
  await user.click(screen.getByRole('button', { name: 'Join' }))

  expect(await screen.findByText('You joined The flat')).toBeVisible()
  expect(await heading('The flat')).toBeVisible()
  expect(api.sent('POST', '/api/v1/invitations/accept')).toEqual([{ token: 'secret' }])
})

test('keeps the token through the login, and out of every address', async () => {
  const api = stubApi({
    ...signedOut,
    'POST /api/v1/auth/login': { body: member },
    [PREVIEW]: { body: info },
  })
  const user = renderApp('/invite#secret')

  await user.type(await screen.findByLabelText('Email'), 'member@example.com')
  await user.type(screen.getByLabelText('Password'), 'a password')
  await user.click(screen.getByRole('button', { name: 'Sign in' }))

  expect(await screen.findByText(/Ada invites you/)).toBeVisible()
  expect(api.sent('POST', '/api/v1/invitations/preview')).toEqual([{ token: 'secret' }])
  expect(api.calls.filter((call) => call.url.includes('secret'))).toEqual([])
})

test.each([404, 422])('explains a link that does not work, for a %i', async (status) => {
  stubApi({ ...signedInAs(member), [PREVIEW]: refused(status) })
  const user = renderApp('/invite#secret')

  expect(await screen.findByRole('alert')).toHaveTextContent('This invitation does not work')
  expect(screen.queryByRole('button', { name: 'Join' })).not.toBeInTheDocument()
  await user.click(screen.getByRole('link', { name: 'Go to your households' }))
  expect(await heading('Households')).toBeVisible()
})

test('tells a member that they are already in', async () => {
  stubApi({ ...signedInAs(member), [PREVIEW]: { body: { ...info, already_member: true } } })
  renderApp('/invite#secret')

  expect(await screen.findByText(/You are already in The flat/)).toBeVisible()
  expect(screen.queryByRole('button', { name: 'Join' })).not.toBeInTheDocument()
})

test.each([
  [404, 'This invitation does not work'],
  [409, 'You are already in The flat'],
])('explains a join that is refused with %i', async (status, text) => {
  stubApi({ ...signedInAs(member), [PREVIEW]: { body: info }, [ACCEPT]: refused(status) })
  const user = renderApp('/invite#secret')

  await user.click(await screen.findByRole('button', { name: 'Join' }))

  expect(await screen.findByRole('alert')).toHaveTextContent(text)
  expect(screen.getByRole('button', { name: 'Join' })).toBeEnabled()
})

test.each([{ body: info }, refused(404)])(
  'ignores an answer that comes after leaving the page: %o',
  async (answer) => {
    let arrive: (late: typeof answer) => void = () => {}
    stubApi({
      ...signedInAs(member),
      [PREVIEW]: () => new Promise((resolve) => (arrive = resolve)),
    })
    const user = renderApp('/invite#secret')
    await user.click(await screen.findByRole('link', { name: 'Pantry' }))

    await act(async () => arrive(answer))

    expect(await screen.findByText('Hello Test')).toBeVisible()
    expect(screen.queryByText(/invites you/)).not.toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  },
)

// The page of the household, for its owner.

const invitation = {
  id: 3,
  created_at: '2027-01-02T10:00:00Z',
  expires_at: '2027-01-09T10:00:00Z',
}

function ownerPage(answers: Parameters<typeof stubApi>[0] = {}) {
  const open: (typeof invitation)[] = []
  const api = stubApi({
    ...signedInAs(member),
    ...page,
    'GET /api/v1/households/7': { body: { ...household, role: 'owner' } },
    [`GET ${INVITATIONS}`]: () => ({ body: open }),
    [`POST ${INVITATIONS}`]: () => {
      open.push(invitation)
      return { status: 201, body: { ...invitation, token: 'secret' } }
    },
    [`DELETE ${INVITATIONS}/3`]: () => {
      open.pop()
      return { status: 204 }
    },
    ...answers,
  })
  const user = renderApp('/households/7')
  return { api, user }
}

test('creates a link, copies it and revokes it', async () => {
  const { api, user } = ownerPage()
  const url = `${window.location.origin}/invite#secret`

  await user.click(await screen.findByRole('button', { name: 'Create a link' }))
  expect(await screen.findByLabelText('New invitation link')).toHaveValue(url)
  expect(await screen.findByText(/Works until 9 Jan 2027/)).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Copy link' }))
  expect(await screen.findByText('Link copied')).toBeVisible()
  expect(await navigator.clipboard.readText()).toBe(url)

  await user.click(screen.getByRole('button', { name: /^Revoke/ }))

  expect(await screen.findByText('Link revoked')).toBeVisible()
  // The link itself goes too, or somebody would still send it.
  await waitFor(() => expect(screen.queryByText(/Works until/)).not.toBeInTheDocument())
  expect(screen.queryByLabelText('New invitation link')).not.toBeInTheDocument()
  expect(api.sent('DELETE', `${INVITATIONS}/3`)).toHaveLength(1)
})

test('selects the link when it cannot be copied', async () => {
  const { user } = ownerPage()
  await user.click(await screen.findByRole('button', { name: 'Create a link' }))
  const field = await screen.findByLabelText<HTMLInputElement>('New invitation link')
  vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('not allowed'))

  await user.click(screen.getByRole('button', { name: 'Copy link' }))

  expect(await screen.findByRole('alert')).toHaveTextContent('Could not copy the link')
  await user.click(field)
  expect(field.selectionEnd).toBe(field.value.length)
})

test('explains that a former owner cannot invite', async () => {
  const { user } = ownerPage({ [`POST ${INVITATIONS}`]: refused(403) })

  await user.click(await screen.findByRole('button', { name: 'Create a link' }))

  expect(await screen.findByRole('alert')).toHaveTextContent('You are no longer the owner')
  expect(screen.queryByLabelText('New invitation link')).not.toBeInTheDocument()
})

test('explains invitations that could not be loaded', async () => {
  ownerPage({ [`GET ${INVITATIONS}`]: { status: 502 } })

  expect(await screen.findByRole('alert')).toHaveTextContent('Something went wrong')
})
