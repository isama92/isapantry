import { act, screen, waitFor } from '@testing-library/react'
import { expect, test } from 'vitest'
import type { User } from '@/lib/types'
import { admin, heading, member, renderApp, signedInAs, stubApi } from '@/test/utils'

const LIST = 'GET /api/v1/admin/users'
const page = (items: User[], total = items.length) => ({
  body: { items, total, page: 1, page_size: 20 },
})
const asAdmin = { ...signedInAs(admin), [LIST]: page([admin, member]) }
const disabled: User = { ...member, status: 'disabled' }

test('lists the users', async () => {
  stubApi({ ...signedInAs(admin), [LIST]: page([admin, disabled]) })
  renderApp('/admin/users')

  const [own, other] = await screen.findAllByRole('listitem')
  expect(own).toHaveTextContent('Test Adminadmin@example.comYouAdmin')
  expect(other).toHaveTextContent('Test Membermember@example.comDisabled')
  expect(screen.getByText('2 users')).toBeVisible()
  expect(screen.queryByRole('button', { name: 'Next' })).not.toBeInTheDocument()
})

test('searches from the first page', async () => {
  const api = stubApi({ ...signedInAs(admin), [LIST]: page([member], 45) })
  const user = renderApp('/admin/users')

  await user.click(await screen.findByRole('button', { name: 'Next' }))
  expect(await screen.findByText('Page 2 of 3')).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Previous' }))
  await user.click(screen.getByRole('button', { name: 'Next' }))
  await user.type(screen.getByLabelText('Search by name or email'), 'ada l')

  await waitFor(() =>
    expect(api.calls.map((call) => call.url).slice(1)).toEqual([
      '/api/v1/admin/users?page=1',
      '/api/v1/admin/users?page=2',
      '/api/v1/admin/users?page=1',
      '/api/v1/admin/users?page=2',
      // Once, and not for every letter.
      '/api/v1/admin/users?page=1&search=ada+l',
    ]),
  )
})

test('says that nobody was found', async () => {
  stubApi({ ...signedInAs(admin), [LIST]: page([]) })
  renderApp('/admin/users')

  expect(await screen.findByText('No users found.')).toBeVisible()
})

test('explains a list that could not be loaded', async () => {
  stubApi({ ...signedInAs(admin), [LIST]: { status: 502 } })
  renderApp('/admin/users')

  expect(await screen.findByRole('alert')).toHaveTextContent('Something went wrong')
  expect(screen.queryByText('Loading…')).not.toBeInTheDocument()
})

test('creates a user', async () => {
  const api = stubApi({ ...asAdmin, 'POST /api/v1/admin/users': { status: 201, body: member } })
  const user = renderApp('/admin/users')

  await user.click(await screen.findByRole('link', { name: 'Add user' }))
  await user.type(await screen.findByLabelText('First name'), 'Ada')
  await user.type(screen.getByLabelText('Last name'), 'Lovelace')
  await user.type(screen.getByLabelText('Email'), 'ada@example.com')
  await user.type(screen.getByLabelText('Password'), 'a password')
  await user.click(screen.getByLabelText('Admin: can manage users'))
  await user.click(screen.getByRole('button', { name: 'Save' }))

  expect(await screen.findByText('User created')).toBeVisible()
  expect(await heading('Users')).toBeVisible()
  expect(api.sent('POST', '/api/v1/admin/users')).toEqual([
    {
      first_name: 'Ada',
      last_name: 'Lovelace',
      email: 'ada@example.com',
      password: 'a password',
      is_admin: true,
    },
  ])
})

test('edits a user without touching the password', async () => {
  const api = stubApi({
    ...asAdmin,
    'GET /api/v1/admin/users/2': { body: member },
    'PATCH /api/v1/admin/users/2': { body: member },
  })
  const user = renderApp('/admin/users')

  await user.click(await screen.findByRole('link', { name: /Test Member/ }))
  await user.type(await screen.findByLabelText('Last name'), 's')
  await user.click(screen.getByRole('button', { name: 'Save' }))

  expect(await screen.findByText('User saved')).toBeVisible()
  expect(api.sent('PATCH', '/api/v1/admin/users/2')).toEqual([
    // Only what changed. The rest could undo what another admin did in the meantime.
    { last_name: 'Members' },
  ])
})

test('explains an email address that is taken', async () => {
  stubApi({
    ...asAdmin,
    'GET /api/v1/admin/users/2': { body: member },
    'PATCH /api/v1/admin/users/2': { status: 409, body: { detail: 'English' } },
  })
  const user = renderApp('/admin/users/2')

  await user.click(await screen.findByRole('button', { name: 'Save' }))

  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Another user already has this email address.',
  )
  expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled()
})

test('admins cannot lock themselves out', async () => {
  stubApi({
    ...asAdmin,
    'GET /api/v1/admin/users/1': { body: admin },
    'PATCH /api/v1/admin/users/1': { body: { ...admin, first_name: 'Root' } },
  })
  const user = renderApp('/admin/users/1')

  expect(await screen.findByLabelText('Admin: can manage users')).toBeDisabled()
  expect(screen.getByText('You cannot remove your own admin rights.')).toBeVisible()
  expect(screen.queryByRole('button', { name: 'Disable user' })).not.toBeInTheDocument()
  expect(screen.queryByLabelText('New password')).not.toBeInTheDocument()

  // Their new name shows everywhere.
  await user.click(screen.getByRole('button', { name: 'Save' }))
  await user.click(await screen.findByRole('link', { name: 'Pantry' }))
  expect(await screen.findByText('Hello Root')).toBeVisible()
})

test('disables a user after asking', async () => {
  const api = stubApi({
    ...asAdmin,
    'GET /api/v1/admin/users/2': { body: member },
    'DELETE /api/v1/admin/users/2': { status: 204 },
  })
  const user = renderApp('/admin/users/2')

  await user.click(await screen.findByRole('button', { name: 'Disable user' }))
  expect(await screen.findByText('Disable Test Member?')).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Cancel' }))
  expect(api.sent('DELETE', '/api/v1/admin/users/2')).toHaveLength(0)

  await user.click(screen.getByRole('button', { name: 'Disable user' }))
  await user.click(await screen.findByRole('button', { name: 'Disable user' }))

  expect(await screen.findByText('User disabled')).toBeVisible()
  expect(api.sent('DELETE', '/api/v1/admin/users/2')).toHaveLength(1)
})

test('enables a disabled user', async () => {
  const api = stubApi({
    ...asAdmin,
    'GET /api/v1/admin/users/2': { body: disabled },
    'PATCH /api/v1/admin/users/2': { body: member },
  })
  const user = renderApp('/admin/users/2')

  await user.click(await screen.findByRole('button', { name: 'Enable user' }))

  expect(await screen.findByText('User enabled')).toBeVisible()
  expect(api.sent('PATCH', '/api/v1/admin/users/2')).toEqual([{ status: 'active' }])
})

test('explains when enabling fails', async () => {
  stubApi({
    ...asAdmin,
    'GET /api/v1/admin/users/2': { body: disabled },
    'PATCH /api/v1/admin/users/2': { status: 502 },
  })
  const user = renderApp('/admin/users/2')

  await user.click(await screen.findByRole('button', { name: 'Enable user' }))

  expect(await screen.findByRole('alert')).toHaveTextContent('Something went wrong')
})

test.each([
  ['99', 404],
  ['abc', 422],
])('explains that user %s does not exist', async (id, status) => {
  stubApi({ ...asAdmin, [`GET /api/v1/admin/users/${id}`]: { status, body: { detail: [] } } })
  renderApp(`/admin/users/${id}`)

  expect(await screen.findByRole('alert')).toHaveTextContent('This user does not exist.')
  expect(screen.queryByText('Loading…')).not.toBeInTheDocument()
})

test.each([
  ['answer', page([admin])],
  ['error', { status: 502 }],
])('a late %s to an older search changes nothing', async (_, late) => {
  let answerLate = () => {}
  let requests = 0
  stubApi({
    ...signedInAs(admin),
    [LIST]: () => {
      requests += 1
      if (requests > 1) return page([member])
      return new Promise((resolve) => (answerLate = () => resolve(late)))
    },
  })
  const user = renderApp('/admin/users')

  await user.type(await screen.findByLabelText('Search by name or email'), 'member')
  expect(await screen.findByRole('link', { name: /Test Member/ })).toBeVisible()
  await act(async () => answerLate())

  expect(screen.getAllByRole('listitem')).toHaveLength(1)
  expect(screen.getByRole('link', { name: /Test Member/ })).toBeVisible()
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
})

test.each([
  ['answer', { body: member }],
  ['error', { status: 404 }],
])('a late %s does not disturb the next page', async (_, late) => {
  let answerLate = () => {}
  stubApi({
    ...asAdmin,
    'GET /api/v1/admin/users/2': () => new Promise((resolve) => (answerLate = () => resolve(late))),
  })
  const user = renderApp('/admin/users/2')

  expect(await screen.findByText('Loading…')).toBeVisible()
  await user.click(screen.getByRole('link', { name: 'More' }))
  await act(async () => answerLate())

  expect(await heading('More')).toBeVisible()
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
})
