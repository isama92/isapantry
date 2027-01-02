import { act, screen, waitFor, within } from '@testing-library/react'
import { expect, test } from 'vitest'
import { changeLanguage } from '@/i18n/i18n'
import type { Household, Member } from '@/lib/types'
import { heading, member as me, renderApp, signedInAs, stubApi } from '@/test/utils'

const LIST = 'GET /api/v1/households'
const HOME = 'GET /api/v1/households/7'
const MEMBERS = 'GET /api/v1/households/7/members'
const INVITATIONS = 'GET /api/v1/households/7/invitations'

const owned: Household = {
  id: 7,
  name: 'The flat',
  timezone: 'Europe/Rome',
  role: 'owner',
  member_count: 2,
}
const joined: Household = { ...owned, role: 'member' }
const person = (id: number, first_name: string, role = 'member'): Member => ({
  id,
  first_name,
  last_name: 'Test',
  role,
})
const asOwner = {
  ...signedInAs(me),
  [LIST]: { body: [owned] },
  [HOME]: { body: owned },
  [MEMBERS]: { body: [person(5, 'Ada'), person(me.id, 'Me', 'owner')] },
  [INVITATIONS]: { body: [] },
}
const asMember = {
  ...signedInAs(me),
  [LIST]: { body: [joined] },
  [HOME]: { body: joined },
  [MEMBERS]: { body: [person(5, 'Ada', 'owner'), person(me.id, 'Me')] },
}
const button = (name: string | RegExp) => screen.findByRole('button', { name })
/** Opens the question behind a button, and returns the button that confirms. */
async function ask(user: ReturnType<typeof renderApp>, name: string, confirm = name) {
  await user.click(await button(name))
  return within(await screen.findByRole('alertdialog')).getByRole('button', { name: confirm })
}

test.each(['/', '/households'])('explains having no household on %s', async (path) => {
  stubApi(signedInAs(me))
  const user = renderApp(path)

  expect(await screen.findByText('You are not in a household yet')).toBeVisible()
  await user.click(screen.getByRole('link', { name: 'Create a household' }))

  expect(await heading('New household')).toBeVisible()
})

test('does not ask for a first household when the list could not be loaded', async () => {
  stubApi({ ...signedInAs(me), [LIST]: { status: 502 } })
  renderApp('/')

  expect(await screen.findByRole('alert')).toHaveTextContent('Something went wrong')
  expect(screen.queryByText('You are not in a household yet')).not.toBeInTheDocument()
})

test('lists your households', async () => {
  const other = { ...joined, id: 8, name: 'The cabin', member_count: 1 }
  stubApi({ ...asOwner, [LIST]: { body: [owned, other] } })
  const user = renderApp('/')

  await user.click(await screen.findByRole('link', { name: 'More' }))
  await user.click(await screen.findByRole('link', { name: 'Households' }))
  expect(await heading('Households')).toBeVisible()

  const [first, second] = await screen.findAllByRole('listitem')
  expect(first).toHaveTextContent('The flat2 membersOwner')
  expect(second).toHaveTextContent(/^The cabin1 member$/)
  expect(screen.getByRole('link', { name: 'Add household' })).toBeVisible()
  await user.click(screen.getByRole('link', { name: /The flat/ }))
  expect(await heading('The flat')).toBeVisible()
})

test('explains a list that could not be loaded', async () => {
  stubApi({ ...signedInAs(me), [LIST]: { status: 502 } })
  renderApp('/households')

  expect(await screen.findByRole('alert')).toHaveTextContent('Something went wrong')
  expect(screen.queryByText('You are not in a household yet')).not.toBeInTheDocument()
})

test('creates a household in the timezone of the browser', async () => {
  const api = stubApi({ ...asOwner, 'POST /api/v1/households': { status: 201, body: owned } })
  const user = renderApp('/households/new')

  await user.type(await screen.findByLabelText('Name'), 'The flat')
  await user.click(screen.getByRole('button', { name: 'Create a household' }))

  expect(await screen.findByText('Household created')).toBeVisible()
  expect(await heading('The flat')).toBeVisible()
  expect(api.sent('POST', '/api/v1/households')).toEqual([
    {
      name: 'The flat',
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      language: 'en',
    },
  ])
})

test('sends the language on the screen, also for somebody who never chose one', async () => {
  await changeLanguage('it')
  const api = stubApi({ ...asOwner, 'POST /api/v1/households': { status: 201, body: owned } })
  const user = renderApp('/households/new')

  await user.type(await screen.findByLabelText('Nome'), 'Casa')
  await user.click(screen.getByRole('button', { name: 'Crea una casa' }))

  expect(await screen.findByText('Casa creata')).toBeVisible()
  expect(api.sent('POST', '/api/v1/households')).toEqual([
    expect.objectContaining({ language: 'it' }),
  ])
})

test('explains a refused timezone in the language of the user', async () => {
  const detail = [
    { type: 'value_error', loc: ['body', 'timezone'], msg: 'Value error, unknown timezone' },
  ]
  stubApi({
    ...signedInAs({ ...me, language: 'it' }),
    'POST /api/v1/households': { status: 422, body: { detail } },
  })
  const user = renderApp('/households/new')

  await user.type(await screen.findByLabelText('Nome'), 'Casa')
  await user.click(screen.getByRole('button', { name: 'Crea una casa' }))

  expect(await screen.findByRole('alert')).toHaveTextContent(
    "Fuso orario: Scegli un fuso orario dall'elenco",
  )
  expect(screen.getByRole('button', { name: 'Crea una casa' })).toBeEnabled()
})

test('saves only what the owner changed', async () => {
  const api = stubApi({ ...asOwner, 'PATCH /api/v1/households/7': { body: owned } })
  const user = renderApp('/households/7')

  await user.selectOptions(await screen.findByLabelText('Timezone'), 'Asia/Tokyo')
  await user.click(screen.getByRole('button', { name: 'Save' }))

  expect(await screen.findByText('Household saved')).toBeVisible()
  expect(api.sent('PATCH', '/api/v1/households/7')).toEqual([{ timezone: 'Asia/Tokyo' }])
  expect(api.sent('GET', '/api/v1/households/7')).toHaveLength(2)
})

test.each([
  [403, /no longer the owner/],
  [404, /does not exist, or you are not in it/],
])('explains a change that is refused with %i', async (status, text) => {
  stubApi({ ...asOwner, 'PATCH /api/v1/households/7': { status, body: { detail: 'English' } } })
  const user = renderApp('/households/7')

  await user.type(await screen.findByLabelText('Name'), '!')
  await user.click(screen.getByRole('button', { name: 'Save' }))

  expect(await screen.findByRole('alert')).toHaveTextContent(text)
})

test.each([404, 422])('says that a household is not there, for a %i', async (status) => {
  stubApi({ ...signedInAs(me), [HOME]: { status, body: { detail: 'English' } } })
  renderApp('/households/7')

  expect(await screen.findByRole('alert')).toHaveTextContent('This household does not exist')
})

test('a member sees who is there, and can only leave', async () => {
  const api = stubApi({ ...asMember, 'POST /api/v1/households/7/leave': { status: 204 } })
  const user = renderApp('/households/7')

  const [first, second] = await screen.findAllByRole('listitem')
  expect(first).toHaveTextContent('Ada TestOwner')
  expect(second).toHaveTextContent('Me TestYou')
  expect(screen.getByText('Timezone: Rome')).toBeVisible()
  for (const name of [/Make Ada/, /Remove/, /Delete/, /Save/, /Create a link/])
    expect(screen.queryByRole('button', { name })).not.toBeInTheDocument()
  // Not even asked for, because the answer would be a refusal.
  expect(api.calls.some((call) => call.url.endsWith('/invitations'))).toBe(false)

  await user.click(await ask(user, 'Leave household'))

  expect(await screen.findByText('You left the household')).toBeVisible()
  expect(await heading('Households')).toBeVisible()
  expect(api.sent('POST', '/api/v1/households/7/leave')).toHaveLength(1)
})

test('leaving asks first', async () => {
  const api = stubApi(asMember)
  const user = renderApp('/households/7')

  await ask(user, 'Leave household')
  await user.click(screen.getByRole('button', { name: 'Cancel' }))

  expect(api.calls.filter((call) => call.method === 'POST')).toEqual([])
  expect(await heading('The flat')).toBeVisible()
})

test('explains why somebody who became the owner cannot leave', async () => {
  stubApi({
    ...asMember,
    'POST /api/v1/households/7/leave': { status: 409, body: { detail: 'English' } },
  })
  const user = renderApp('/households/7')

  await user.click(await ask(user, 'Leave household'))

  expect(await screen.findByRole('alert')).toHaveTextContent('You are the owner now')
})

test('the owner removes a member', async () => {
  const people = [person(5, 'Ada'), person(me.id, 'Me', 'owner')]
  const api = stubApi({
    ...asOwner,
    [MEMBERS]: () => ({ body: people }),
    'DELETE /api/v1/households/7/members/5': () => {
      people.shift()
      return { status: 204 }
    },
  })
  const user = renderApp('/households/7')

  // Not for yourself.
  expect(await screen.findAllByRole('button', { name: /^Remove/ })).toHaveLength(1)
  await user.click(await ask(user, 'Remove Ada Test', 'Remove'))

  expect(await screen.findByText('Member removed')).toBeVisible()
  await waitFor(() => expect(screen.queryByText('Ada Test')).not.toBeInTheDocument())
  expect(api.sent('DELETE', '/api/v1/households/7/members/5')).toHaveLength(1)
})

test('explains that a member is already gone, and loads the list again', async () => {
  const api = stubApi({
    ...asOwner,
    'DELETE /api/v1/households/7/members/5': { status: 404, body: { detail: 'English' } },
  })
  const user = renderApp('/households/7')

  await user.click(await ask(user, 'Remove Ada Test', 'Remove'))

  expect(await screen.findByRole('alert')).toHaveTextContent('no longer in the household')
  await waitFor(() => expect(api.sent('GET', '/api/v1/households/7/members')).toHaveLength(2))
})

test('the owner makes somebody else the owner, and becomes a member', async () => {
  let current = owned
  const api = stubApi({
    ...asOwner,
    [HOME]: () => ({ body: current }),
    'PUT /api/v1/households/7/owner': () => {
      current = joined
      return { body: joined }
    },
  })
  const user = renderApp('/households/7')

  await user.click(await ask(user, 'Make Ada Test the owner', 'Make owner'))

  expect(await screen.findByText('The household has a new owner')).toBeVisible()
  expect(await button('Leave household')).toBeVisible()
  expect(screen.queryByRole('button', { name: 'Create a link' })).not.toBeInTheDocument()
  expect(api.sent('PUT', '/api/v1/households/7/owner')).toEqual([{ user_id: 5 }])
})

test('deleting wants the name', async () => {
  const api = stubApi({ ...asOwner, 'POST /api/v1/households/7/delete': { status: 204 } })
  const user = renderApp('/households/7')

  expect(await screen.findByText(/first make somebody else the owner/)).toBeVisible()
  const confirm = await ask(user, 'Delete household')
  expect(screen.getByText(/cannot be undone/)).toBeVisible()
  const field = screen.getByLabelText('Type The flat to confirm')
  expect(confirm).toBeDisabled()
  await user.type(field, 'the flat')
  expect(confirm).toBeDisabled()
  await user.clear(field)
  await user.type(field, 'The  flat ')
  await user.click(confirm)

  expect(await screen.findByText('Household deleted')).toBeVisible()
  expect(await heading('Households')).toBeVisible()
  expect(api.sent('POST', '/api/v1/households/7/delete')).toEqual([{ name: 'The  flat ' }])
})

test('the typed name is gone when the question is opened again', async () => {
  stubApi({
    ...asOwner,
    [HOME]: { body: { ...owned, member_count: 1 } },
    'POST /api/v1/households/7/delete': { status: 400, body: { detail: 'English' } },
  })
  const user = renderApp('/households/7')

  const confirm = await ask(user, 'Delete household')
  await user.type(screen.getByLabelText('Type The flat to confirm'), 'The flat')
  await user.click(confirm)

  expect(await screen.findByRole('alert')).toHaveTextContent('not the name of the household')
  // There is nobody to hand it over to.
  expect(screen.queryByText(/first make somebody else the owner/)).not.toBeInTheDocument()
  expect(await ask(user, 'Delete household')).toBeDisabled()
})

test.each([{ body: [owned] }, { status: 502 }])(
  'ignores an answer that comes after leaving the page: %o',
  async (answer) => {
    let arrive: (late: typeof answer) => void = () => {}
    stubApi({
      ...signedInAs(me),
      [LIST]: () => new Promise((resolve) => (arrive = resolve)),
    })
    const user = renderApp('/households')
    await user.click(await screen.findByRole('link', { name: 'More' }))

    await act(async () => arrive(answer))

    expect(await heading('More')).toBeVisible()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  },
)
