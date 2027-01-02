import { act, screen, waitFor, within } from '@testing-library/react'
import { expect, test } from 'vitest'
import type { LocationInList, MyHousehold } from '@/lib/types'
import { heading, member as me, renderApp, signedInAs, stubApi } from '@/test/utils'

const LIST = 'GET /api/v1/households'
const ROOT = '/api/v1/households/7/locations'
const PAGE = '/households/7/locations'

const home: MyHousehold = {
  id: 7,
  name: 'The flat',
  timezone: 'Europe/Rome',
  role: 'member',
  member_count: 2,
  is_current: true,
}
const cabin: MyHousehold = { ...home, id: 8, name: 'The cabin', is_current: false }
const refused = (status: number) => ({ status, body: { detail: 'English' } })

/** A backend with these locations, that really adds, renames and removes. */
function pantry(...names: string[]) {
  let locations: LocationInList[] = names.map((name, index) => ({
    id: index + 1,
    name,
    batch_count: 0,
  }))
  return {
    ...signedInAs(me),
    [LIST]: { body: [home] },
    [`GET ${ROOT}`]: () => ({ body: locations }),
    [`POST ${ROOT}`]: () => {
      const added = {
        id: locations.length + 1,
        name: `New ${locations.length + 1}`,
        batch_count: 0,
      }
      locations = [...locations, added]
      return { status: 201, body: added }
    },
    [`PATCH ${ROOT}/1`]: () => {
      locations = locations.map((one) => (one.id === 1 ? { ...one, name: 'Cellar' } : one))
      return { body: locations[0] }
    },
    [`DELETE ${ROOT}/1`]: () => {
      locations = locations.filter(({ id }) => id !== 1)
      return { status: 204 }
    },
  }
}
/** Not the whole screen, because a toast is an item of a list too. */
const rows = () =>
  within(screen.getByRole('main'))
    .queryAllByRole('listitem')
    .map((row) => row.textContent)
const button = (name: string) => screen.findByRole('button', { name })
const field = () => screen.findByLabelText('New location')

/** Opens a location, and then the question whether to remove it. */
async function remove(user: ReturnType<typeof renderApp>, name: string) {
  await user.click(await button(`Change ${name}`))
  await user.click(await button('Remove'))
  const question = within(await screen.findByRole('alertdialog', { name: `Remove ${name}?` }))
  await user.click(question.getByRole('button', { name: 'Remove' }))
}

test('the page of a household leads to its locations', async () => {
  stubApi({
    ...pantry('Fridge', 'Attic'),
    'GET /api/v1/households/7': { body: home },
    'GET /api/v1/households/7/members': { body: [] },
  })
  const user = renderApp('/households/7')

  await user.click(await screen.findByRole('link', { name: /^Locations/ }))

  expect(await heading('Locations')).toBeVisible()
  await button('Change Fridge')
  expect(rows()).toEqual(['Fridge', 'Attic'])
  // Somebody in one household knows which one it is.
  expect(screen.queryByText('The flat')).not.toBeInTheDocument()
  // The keyboard of a phone stays away until somebody wants to type.
  expect(await field()).not.toHaveFocus()
})

test('names the household for somebody who is in several', async () => {
  // Not the current one.
  const both = [
    { ...home, is_current: false },
    { ...cabin, is_current: true },
  ]
  stubApi({ ...pantry('Fridge'), [LIST]: { body: both } })
  renderApp(PAGE)

  expect(await screen.findByText('The flat')).toBeVisible()
  expect(screen.queryByText('The cabin')).not.toBeInTheDocument()
})

test('adds several in a row from an empty list', async () => {
  const api = stubApi(pantry())
  const user = renderApp(PAGE)

  expect(await screen.findByText('No locations yet')).toBeVisible()
  await user.type(await field(), 'Cellar{Enter}')
  expect(await screen.findByText('New 1 added')).toBeVisible()
  await waitFor(() => expect(rows()).toEqual(['New 1']))
  expect(screen.queryByText('No locations yet')).not.toBeInTheDocument()
  expect(await field()).toHaveValue('')
  expect(await field()).toHaveFocus()

  // With a tap on the button the focus stays in the field as well.
  await user.type(await field(), 'Attic')
  await user.click(await button('Add'))
  await waitFor(() => expect(rows()).toEqual(['New 1', 'New 2']))
  expect(await field()).toHaveFocus()
  expect(api.sent('POST', ROOT)).toEqual([{ name: 'Cellar' }, { name: 'Attic' }])
})

test('keeps what somebody types while the previous one is saved', async () => {
  let answer!: () => void
  const saved = new Promise<void>((resolve) => (answer = resolve))
  const api = stubApi({
    ...pantry(),
    [`POST ${ROOT}`]: async () => {
      await saved
      return { status: 201, body: { id: 1, name: 'Cellar' } }
    },
  })
  const user = renderApp(PAGE)

  await user.type(await field(), 'Cellar{Enter}')
  await user.clear(await field())
  await user.type(await field(), 'Attic{Enter}')
  await act(async () => answer())

  expect(await screen.findByText('Cellar added')).toBeVisible()
  expect(await field()).toHaveValue('Attic')
  // The second Enter came too early.
  expect(api.sent('POST', ROOT)).toEqual([{ name: 'Cellar' }])
})

test.each([
  [409, 'There is already a location with this name.'],
  [404, /This household does not exist, or you are not in it/],
  [502, 'English'],
])('explains a location that is not added: %i', async (status, text) => {
  stubApi({ ...pantry('Fridge'), [`POST ${ROOT}`]: refused(status) })
  const user = renderApp(PAGE)

  await user.type(await field(), 'fridge{Enter}')

  expect(await screen.findByRole('alert')).toHaveTextContent(text)
  expect(await field()).toHaveValue('fridge')
  expect(await field()).toBeInvalid()
  await user.type(await field(), '!')
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
})

test('renames a location in its place', async () => {
  const api = stubApi(pantry('Fridge', 'Attic'))
  const user = renderApp(PAGE)

  await user.click(await button('Change Fridge'))
  const name = screen.getByLabelText('Name')
  expect(name).toHaveFocus()
  expect(name).toHaveValue('Fridge')
  await user.clear(name)
  await user.type(name, 'Cellar{Enter}')

  expect(await screen.findByText('Location renamed')).toBeVisible()
  await waitFor(() => expect(rows()).toEqual(['Cellar', 'Attic']))
  expect(await button('Change Cellar')).toHaveFocus()
  expect(api.sent('PATCH', `${ROOT}/1`)).toEqual([{ name: 'Cellar' }])
})

test.each(['Cancel', 'Escape'])('%s changes nothing', async (how) => {
  const api = stubApi(pantry('Fridge'))
  const user = renderApp(PAGE)

  await user.click(await button('Change Fridge'))
  await user.type(screen.getByLabelText('Name'), '!')
  if (how === 'Escape') await user.keyboard('{Escape}')
  else await user.click(await button('Cancel'))

  expect(await button('Change Fridge')).toHaveFocus()
  expect(api.calls.every(({ method }) => method === 'GET')).toBe(true)
})

test('saving a name that was not edited sends nothing', async () => {
  const api = stubApi(pantry('Fridge'))
  const user = renderApp(PAGE)

  await user.click(await button('Change Fridge'))
  await user.keyboard('{Enter}')

  expect(await button('Change Fridge')).toHaveFocus()
  expect(api.sent('PATCH', `${ROOT}/1`)).toEqual([])
  expect(screen.queryByText('Location renamed')).not.toBeInTheDocument()
})

test('opens one location at a time', async () => {
  stubApi(pantry('Fridge', 'Attic'))
  const user = renderApp(PAGE)

  await user.click(await button('Change Fridge'))
  await user.click(await button('Change Attic'))

  expect(screen.getByLabelText('Name')).toHaveValue('Attic')
})

test('stays open while it is saved, so that a refusal is seen', async () => {
  let answer!: () => void
  const saved = new Promise<void>((resolve) => (answer = resolve))
  stubApi({
    ...pantry('Fridge', 'Attic'),
    [`PATCH ${ROOT}/1`]: async () => {
      await saved
      return refused(409)
    },
  })
  const user = renderApp(PAGE)

  await user.click(await button('Change Fridge'))
  await user.type(screen.getByLabelText('Name'), '!{Enter}')
  await user.keyboard('{Escape}')
  await user.click(await button('Cancel'))
  await user.click(await button('Change Attic'))
  expect(screen.getByLabelText('Name')).toHaveValue('Fridge!')
  // The question opens, but cannot be confirmed yet.
  await user.click(await button('Remove'))
  const question = within(await screen.findByRole('alertdialog'))
  expect(question.getByRole('button', { name: 'Remove' })).toBeDisabled()
  await user.click(question.getByRole('button', { name: 'Cancel' }))
  await act(async () => answer())

  expect(await screen.findByRole('alert')).toHaveTextContent('already a location with this name')
  expect(await button('Cancel')).toBeEnabled()
  expect(await button('Change Attic')).toBeEnabled()
})

test('explains a location that is not removed, apart from its name', async () => {
  stubApi({ ...pantry('Fridge'), [`DELETE ${ROOT}/1`]: refused(502) })
  const user = renderApp(PAGE)

  await remove(user, 'Fridge')

  expect(await screen.findByRole('alert')).toHaveTextContent('English')
  expect(screen.getByLabelText('Name')).toBeValid()
  await waitFor(() => expect(screen.getByRole('button', { name: 'Remove' })).toHaveFocus())
})

test('keeps a name that is taken in the field', async () => {
  stubApi({ ...pantry('Fridge', 'Attic'), [`PATCH ${ROOT}/1`]: refused(409) })
  const user = renderApp(PAGE)

  await user.click(await button('Change Fridge'))
  await user.clear(screen.getByLabelText('Name'))
  await user.type(screen.getByLabelText('Name'), 'attic{Enter}')

  expect(await screen.findByRole('alert')).toHaveTextContent('already a location with this name')
  expect(screen.getByLabelText('Name')).toHaveValue('attic')
  expect(await button('Save')).toBeEnabled()
  await user.type(screen.getByLabelText('Name'), '!')
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
})

test('removes a location', async () => {
  const api = stubApi(pantry('Fridge'))
  const user = renderApp(PAGE)

  await remove(user, 'Fridge')

  expect(await screen.findByText('Fridge removed')).toBeVisible()
  // The last one too.
  expect(await screen.findByText('No locations yet')).toBeVisible()
  expect(api.sent('DELETE', `${ROOT}/1`)).toHaveLength(1)
  expect(screen.getByRole('group', { name: 'Locations' })).toHaveFocus()
})

test.each([
  [1, /stays in your pantry, without a location. That is 1 entry/],
  [3, /stays in your pantry, without a location. Those are 3 entries/],
])('the question says what stays behind: %i', async (batch_count, text) => {
  // Somebody else put it there after this page opened.
  const counts = [0, batch_count]
  stubApi({
    ...pantry(),
    [`GET ${ROOT}`]: () => ({
      body: [{ id: 1, name: 'Fridge', batch_count: counts.shift() ?? batch_count }],
    }),
  })
  const user = renderApp(PAGE)

  await user.click(await button('Change Fridge'))
  await user.click(await button('Remove'))

  expect(await screen.findByText(text)).toBeVisible()
})

test('removing asks first, and Escape only closes the question', async () => {
  const api = stubApi(pantry('Fridge'))
  const user = renderApp(PAGE)

  await user.click(await button('Change Fridge'))
  await user.click(await button('Remove'))
  expect(await screen.findByRole('alertdialog')).toBeVisible()
  await user.keyboard('{Escape}')

  await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
  expect(screen.getByLabelText('Name')).toBeVisible()
  expect(api.sent('DELETE', `${ROOT}/1`)).toEqual([])
})

test.each(['PATCH', 'DELETE'])('says so when it was removed already: %s', async (method) => {
  const fridge = [{ id: 1, name: 'Fridge', batch_count: 0 }]
  // Once more when it is opened.
  const answers = [fridge, fridge, []]
  stubApi({
    ...pantry(),
    [`GET ${ROOT}`]: () => ({ body: answers.shift() ?? [] }),
    [`${method} ${ROOT}/1`]: refused(404),
  })
  const user = renderApp(PAGE)

  if (method === 'DELETE') await remove(user, 'Fridge')
  else {
    await user.click(await button('Change Fridge'))
    await user.type(screen.getByLabelText('Name'), '!{Enter}')
  }

  expect(await screen.findByRole('alert')).toHaveTextContent('Fridge is no longer there.')
  expect(await screen.findByText('No locations yet')).toBeVisible()
  // It does not stay after the next change.
  await user.type(await field(), 'Cellar{Enter}')
  await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument())
})

test('says so when it turns out to be gone on opening it', async () => {
  const answers = [[{ id: 1, name: 'Fridge', batch_count: 0 }]]
  stubApi({ ...pantry(), [`GET ${ROOT}`]: () => ({ body: answers.shift() ?? [] }) })
  const user = renderApp(PAGE)

  await user.click(await button('Change Fridge'))

  expect(await screen.findByRole('alert')).toHaveTextContent('Fridge is no longer there.')
  expect(screen.queryByLabelText('Name')).not.toBeInTheDocument()
  expect(screen.getByRole('group', { name: 'Locations' })).toHaveFocus()
  await user.type(await field(), 'Cellar{Enter}')
  await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument())
})

test('shows nothing to somebody who is no longer in the household', async () => {
  const fridge = { body: [{ id: 1, name: 'Fridge', batch_count: 0 }] }
  const answers = [fridge, fridge, refused(404)]
  stubApi({
    ...pantry(),
    [`GET ${ROOT}`]: () => answers.shift()!,
    [`PATCH ${ROOT}/1`]: refused(404),
  })
  const user = renderApp(PAGE)

  await user.click(await button('Change Fridge'))
  await user.type(screen.getByLabelText('Name'), '!{Enter}')

  await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(/you are not in it/))
  expect(rows()).toEqual([])
  expect(screen.queryByLabelText('New location')).not.toBeInTheDocument()
})

test.each([
  [404, /you are not in it/],
  [422, /you are not in it/],
  [502, 'English'],
])('explains a list that fails with %i', async (status, text) => {
  stubApi({ ...pantry(), [`GET ${ROOT}`]: refused(status) })
  renderApp(PAGE)

  expect(await screen.findByRole('alert')).toHaveTextContent(text)
  expect(screen.queryByText('No locations yet')).not.toBeInTheDocument()
  expect(screen.queryByLabelText('New location')).not.toBeInTheDocument()
})
