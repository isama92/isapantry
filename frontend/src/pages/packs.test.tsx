import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { expect, test } from 'vitest'
import type { Batch, LocationInList, MyHousehold, Product, Stock } from '@/lib/types'
import { heading, member as me, renderApp, signedInAs, stubApi } from '@/test/utils'

const API = '/api/v1/households/7'
const PAGE = '/pantry/7/products/1'

const home: MyHousehold = {
  id: 7,
  name: 'The flat',
  timezone: 'Europe/Rome',
  role: 'member',
  member_count: 2,
  is_current: true,
}
const cabin: MyHousehold = { ...home, id: 8, name: 'The cabin', is_current: false }
const milk: Product = {
  id: 1,
  name: 'Milk',
  pack_size: { amount: '1', label: 'l' },
  minimum_stock: null,
  shelf_life_days: 7,
  opened_shelf_life_days: 3,
  is_archived: false,
}
const fridge: LocationInList = { id: 1, name: 'Fridge', batch_count: 1 }
const cellar: LocationInList = { id: 2, name: 'Cellar', batch_count: 0 }
const packs: Batch = {
  id: 5,
  product_id: 1,
  quantity: '3',
  expires_on: '2027-01-20',
  location: { id: 1, name: 'Fridge' },
  opened_on: null,
  expires_on_if_opened: '2027-01-05',
}
const opened: Batch = { ...packs, quantity: '0.5', opened_on: '2027-01-01' }
const refused = (status: number) => ({ status, body: { detail: 'English' } })

/** A backend with these packs, where every change works. */
function pantry(batches: Batch[] = [packs], product: Product = milk) {
  const stock: Stock = {
    today: '2027-01-02',
    suggested_expires_on: product.shelf_life_days ? '2027-01-09' : null,
    batches,
  }
  return {
    ...signedInAs(me),
    'GET /api/v1/households': { body: [home] },
    [`GET ${API}/products/1`]: { body: product },
    [`GET ${API}/batches`]: { body: stock },
    [`GET ${API}/locations`]: { body: [fridge, cellar] },
    [`POST ${API}/batches`]: { status: 201, body: packs },
    [`PATCH ${API}/batches/5`]: { body: packs },
    [`POST ${API}/batches/5/open`]: { body: opened },
    [`DELETE ${API}/batches/5`]: { status: 204 },
  }
}
const rows = async () =>
  (await within(await screen.findByRole('main')).findAllByRole('listitem')).map(
    (row) => row.textContent,
  )
const press = async (user: ReturnType<typeof renderApp>, name: string) =>
  user.click(await screen.findByRole('button', { name }))
const quantity = () => screen.findByLabelText('How many packs')
const day = () => screen.findByLabelText('Expires on (optional)')
const place = () => screen.findByLabelText('Where (optional)')
const question = async () => within(await screen.findByRole('alertdialog'))

test('shows what is in the house, with a warning in words', async () => {
  stubApi(
    pantry([
      { ...packs, id: 1, quantity: '1', expires_on: '2026-12-31' },
      { ...packs, id: 2, quantity: '0.5', expires_on: '2027-01-02', opened_on: '2027-01-01' },
      { ...packs, id: 3, quantity: '2.5', location: null },
      { ...packs, id: 4, quantity: '6', expires_on: null },
    ]),
  )
  renderApp(PAGE)

  expect(await heading('Milk')).toBeVisible()
  expect(screen.getByText('1 l per pack')).toBeVisible()
  expect(await rows()).toEqual([
    '1 packExpired 31 Dec 2026Fridge',
    'Opened 1 JanOne pack at 50%Expires todayFridge',
    '2 packs and one at 50%Expires 20 Jan',
    '6 packsNo dateFridge',
  ])
})

test('says that there is nothing, and names the household to somebody in several', async () => {
  stubApi({ ...pantry([]), 'GET /api/v1/households': { body: [home, cabin] } })
  renderApp(PAGE)

  expect(await screen.findByText('You have none of this in the house.')).toBeVisible()
  expect(await screen.findByText(/The flat/)).toBeVisible()
})

test('looks again when somebody comes back to the app', async () => {
  const answers = [packs, { ...packs, quantity: '2' }]
  let lost = false
  const first = pantry()
  stubApi({
    ...first,
    [`GET ${API}/batches`]: () =>
      lost
        ? refused(502)
        : { body: { ...first[`GET ${API}/batches`].body, batches: [answers.shift()] } },
  })
  renderApp(PAGE)
  expect(await rows()).toEqual(['3 packsExpires 20 JanFridge'])

  fireEvent(document, new Event('visibilitychange'))
  await waitFor(async () => expect(await rows()).toEqual(['2 packsExpires 20 JanFridge']))

  // A phone that wakes up has no network for a moment.
  lost = true
  fireEvent(document, new Event('visibilitychange'))
  expect(await screen.findByRole('alert')).toBeVisible()
  expect(await rows()).toEqual(['2 packsExpires 20 JanFridge'])
})

test('shows nothing to somebody who is no longer in the household', async () => {
  const first = pantry()
  const answers = [first[`GET ${API}/batches`]]
  stubApi({ ...first, [`GET ${API}/batches`]: () => answers.shift() ?? refused(404) })
  renderApp(PAGE)
  await rows()

  fireEvent(document, new Event('visibilitychange'))

  expect(await screen.findByRole('alert')).toHaveTextContent(/not in its household/)
  expect(screen.queryByText('3 packs')).not.toBeInTheDocument()
})

test('one pack is two taps', async () => {
  const api = stubApi(pantry([], { ...milk, shelf_life_days: null }))
  const user = renderApp(PAGE)

  await user.click(await screen.findByRole('link', { name: 'Add packs' }))
  await press(user, 'Add')

  expect(await screen.findByText('Packs added')).toBeVisible()
  expect(await heading('Milk')).toBeVisible()
  expect(api.sent('POST', `${API}/batches`)).toEqual([
    { product_id: 1, quantity: '1', expires_on: null, location_id: null },
  ])
})

test('adds packs with a suggested date and a location', async () => {
  const api = stubApi(pantry())
  const user = renderApp(`${PAGE}/packs/new`)

  expect(await day()).toHaveValue('2027-01-09')
  expect(await day()).toHaveAccessibleDescription('A suggestion: this usually keeps for 7 days.')
  await press(user, 'One pack more')
  await user.clear(await quantity())
  await user.type(await quantity(), '1,5')
  expect(screen.getByText('1 pack and one at 50%')).toBeVisible()
  await press(user, 'One pack more')
  expect(await quantity()).toHaveValue('2.5')
  await user.selectOptions(await place(), 'Cellar')
  await press(user, 'Add')

  await waitFor(() =>
    expect(api.sent('POST', `${API}/batches`)).toEqual([
      { product_id: 1, quantity: '2.5', expires_on: '2027-01-09', location_id: 2 },
    ]),
  )
})

test('a suggested date can go, or become another one', async () => {
  const api = stubApi(pantry())
  const user = renderApp(`${PAGE}/packs/new`)

  await press(user, 'Clear the date')
  expect(await day()).toHaveValue('')
  expect(await day()).toHaveFocus()
  expect(screen.queryByText(/A suggestion/)).not.toBeInTheDocument()
  fireEvent.change(await day(), { target: { value: '2026-12-30' } })
  // No longer the suggestion.
  expect(screen.queryByText(/A suggestion/)).not.toBeInTheDocument()
  await press(user, 'Clear the date')
  await press(user, 'Add')

  await waitFor(() =>
    expect(api.sent('POST', `${API}/batches`)).toEqual([
      { product_id: 1, quantity: '1', expires_on: null, location_id: null },
    ]),
  )
})

test('a household without locations is not asked where', async () => {
  stubApi({ ...pantry(), [`GET ${API}/locations`]: { body: [] } })
  renderApp(`${PAGE}/packs/new`)

  expect(await quantity()).toHaveValue('1')
  expect(screen.queryByLabelText(/Where/)).not.toBeInTheDocument()
})

test.each(['', '0', '1.000'])('points at a quantity that makes no sense: "%s"', async (value) => {
  const api = stubApi(pantry())
  const user = renderApp(`${PAGE}/packs/new`)

  await user.clear(await quantity())
  if (value) await user.type(await quantity(), value)
  // Nothing happens, because there is nothing to take one from.
  await press(user, 'One pack less')
  await press(user, 'Add')

  expect(await quantity()).toHaveFocus()
  expect(await quantity()).toHaveAccessibleDescription(/amount above 0/)
  expect(api.sent('POST', `${API}/batches`)).toEqual([])
  await press(user, 'One pack more')
  expect(await quantity()).toHaveValue('1')
  expect(await quantity()).toBeValid()
})

test.each([
  [409, /Somebody archived this product/],
  [404, /no longer there, or you are no longer/],
  [502, 'English'],
])('explains packs that are not added: %i', async (status, text) => {
  stubApi({ ...pantry(), [`POST ${API}/batches`]: refused(status) })
  const user = renderApp(`${PAGE}/packs/new`)

  await user.selectOptions(await place(), 'Cellar')
  await press(user, 'Add')

  expect(await screen.findByRole('alert')).toHaveTextContent(text)
  expect(await place()).toHaveDisplayValue('Cellar')
  expect(screen.getByRole('button', { name: 'Add' })).toBeEnabled()
})

test('explains a location that was removed in the meantime', async () => {
  const lists = [[fridge, cellar], [fridge]]
  stubApi({
    ...pantry(),
    [`GET ${API}/locations`]: () => ({ body: lists.shift() }),
    [`POST ${API}/batches`]: refused(404),
  })
  const user = renderApp(`${PAGE}/packs/new`)

  await user.selectOptions(await place(), 'Cellar')
  await press(user, 'Add')

  expect(await screen.findByRole('alert')).toHaveTextContent('This location is no longer there.')
  expect(await place()).toHaveDisplayValue('No location')
  expect(screen.queryByRole('option', { name: 'Cellar' })).not.toBeInTheDocument()
})

test('a household that is gone is not blamed on the location', async () => {
  const lists = [{ body: [fridge, cellar] }]
  stubApi({
    ...pantry(),
    [`GET ${API}/locations`]: () => lists.shift() ?? refused(404),
    [`POST ${API}/batches`]: refused(404),
  })
  const user = renderApp(`${PAGE}/packs/new`)

  await user.selectOptions(await place(), 'Cellar')
  await press(user, 'Add')

  expect(await screen.findByRole('alert')).toHaveTextContent(/you are no longer in this household/)
})

test('saves only what changed, and the quantity with what it was', async () => {
  const api = stubApi(pantry())
  const user = renderApp(PAGE)

  await user.click(await screen.findByRole('link', { name: /^3 packs/ }))
  expect(await heading('Change packs')).toBeVisible()
  expect(await quantity()).toHaveValue('3')
  expect(await day()).toHaveValue('2027-01-20')
  expect(await place()).toHaveDisplayValue('Fridge')
  await press(user, 'One pack less')
  await press(user, 'Save')

  expect(await screen.findByText('Packs saved')).toBeVisible()
  expect(await heading('Milk')).toBeVisible()
  expect(api.sent('PATCH', `${API}/batches/5`)).toEqual([{ quantity: '2', quantity_was: '3' }])
})

test('moves packs, and takes their date away', async () => {
  const api = stubApi(pantry())
  const user = renderApp(`${PAGE}/packs/5`)

  await user.selectOptions(await place(), 'No location')
  await press(user, 'Clear the date')
  await press(user, 'Save')

  await waitFor(() =>
    expect(api.sent('PATCH', `${API}/batches/5`)).toEqual([
      { expires_on: null, location_id: null },
    ]),
  )
})

test.each(['Save', 'Cancel'])('%s without a change sends nothing', async (name) => {
  const api = stubApi(pantry())
  const user = renderApp(`${PAGE}/packs/5`)

  await quantity()
  await press(user, name)

  expect(await heading('Milk')).toBeVisible()
  expect(api.calls.every(({ method }) => method === 'GET')).toBe(true)
  expect(screen.queryByText('Packs saved')).not.toBeInTheDocument()
})

test.each([
  [409, /Somebody changed these packs/],
  [404, 'These packs are no longer there.'],
])('explains packs that are not saved: %i', async (status, text) => {
  stubApi({ ...pantry(), [`PATCH ${API}/batches/5`]: refused(status) })
  const user = renderApp(`${PAGE}/packs/5`)

  await quantity()
  await press(user, 'One pack more')
  await press(user, 'Save')

  expect(await screen.findByRole('alert')).toHaveTextContent(text)
  expect(await quantity()).toHaveValue('4')
})

test('opens a pack with the suggested date', async () => {
  const api = stubApi(pantry())
  const user = renderApp(`${PAGE}/packs/5`)

  await press(user, 'Open a pack')
  const ask = await question()
  expect(ask.getByText(/The other 2 keep their date/)).toBeVisible()
  const then = ask.getByLabelText('Then expires on (optional)')
  expect(then).toHaveValue('2027-01-05')
  expect(then).toHaveAccessibleDescription('A suggestion: keeps for 3 days once opened.')
  await user.click(ask.getByRole('button', { name: 'Open a pack' }))

  expect(await screen.findByText('Pack opened')).toBeVisible()
  expect(await heading('Milk')).toBeVisible()
  expect(api.sent('POST', `${API}/batches/5/open`)).toEqual([
    { quantity_was: '3', expires_on: '2027-01-05' },
  ])
})

test.each([
  ['2', /The other one keeps its date/],
  ['2.5', /The pack at 50% is then marked as opened. The 2 full ones keep/],
  ['1.05', /The pack at 5% is then marked as opened. The full one keeps/],
  ['1', 'This one is then marked as opened.'],
  ['0.5', 'This one is then marked as opened.'],
])('says which one of %s is opened', async (amount, text) => {
  stubApi(pantry([{ ...packs, quantity: amount }]))
  const user = renderApp(`${PAGE}/packs/5`)

  await press(user, 'Open a pack')

  expect((await question()).getByText(text)).toBeVisible()
})

test.each([
  ['keeps the date without a number of days', null],
  ['is never later than the date it has', 300],
])('the suggestion %s', async (_, opened_shelf_life_days) => {
  const same = { ...packs, expires_on_if_opened: packs.expires_on }
  const api = stubApi(pantry([same], { ...milk, opened_shelf_life_days }))
  const user = renderApp(`${PAGE}/packs/5`)

  await press(user, 'Open a pack')
  const ask = await question()
  expect(ask.getByText('A suggestion: the date that it already has.')).toBeVisible()
  fireEvent.change(ask.getByLabelText(/Then expires on/), { target: { value: '2027-01-04' } })
  expect(ask.queryByText(/A suggestion/)).not.toBeInTheDocument()
  await user.click(ask.getByRole('button', { name: 'Open a pack' }))

  await waitFor(() =>
    expect(api.sent('POST', `${API}/batches/5/open`)).toEqual([
      { quantity_was: '3', expires_on: '2027-01-04' },
    ]),
  )
})

test('opens a pack without any date', async () => {
  const dateless = { ...packs, expires_on: null, expires_on_if_opened: null }
  const api = stubApi(pantry([dateless], { ...milk, opened_shelf_life_days: null }))
  const user = renderApp(`${PAGE}/packs/5`)

  await press(user, 'Open a pack')
  await user.click((await question()).getByRole('button', { name: 'Open a pack' }))

  await waitFor(() =>
    expect(api.sent('POST', `${API}/batches/5/open`)).toEqual([
      { quantity_was: '3', expires_on: null },
    ]),
  )
})

test('cancelling the question forgets the date that was typed there', async () => {
  const api = stubApi(pantry())
  const user = renderApp(`${PAGE}/packs/5`)

  await press(user, 'Open a pack')
  await user.click((await question()).getByRole('button', { name: 'Clear the date' }))
  await user.click((await question()).getByRole('button', { name: 'Cancel' }))
  await press(user, 'Open a pack')

  expect((await question()).getByLabelText(/Then expires on/)).toHaveValue('2027-01-05')
  expect(api.sent('POST', `${API}/batches/5/open`)).toEqual([])
})

test('never loses or saves what was typed by opening a pack', async () => {
  const api = stubApi(pantry())
  const user = renderApp(`${PAGE}/packs/5`)

  await user.selectOptions(await place(), 'Cellar')
  expect(screen.getByRole('button', { name: 'Open a pack' })).toBeDisabled()
  expect(screen.getByText(/Save or cancel your changes first/)).toBeVisible()

  await user.selectOptions(await place(), 'Fridge')
  expect(screen.getByRole('button', { name: 'Open a pack' })).toBeEnabled()
  expect(api.calls.every(({ method }) => method === 'GET')).toBe(true)
})

test.each([
  [409, /Somebody changed these packs/],
  [404, 'These packs are no longer there.'],
])('explains a pack that is not opened, in the question: %i', async (status, text) => {
  let answer!: () => void
  const waiting = new Promise<void>((resolve) => (answer = resolve))
  stubApi({
    ...pantry(),
    [`POST ${API}/batches/5/open`]: async () => {
      await waiting
      return refused(status)
    },
  })
  const user = renderApp(`${PAGE}/packs/5`)

  await press(user, 'Open a pack')
  const ask = await question()
  await user.click(ask.getByRole('button', { name: 'Open a pack' }))
  // It stays until there is an answer, or nobody would see why it failed.
  expect(ask.getByRole('button', { name: 'Open a pack' })).toBeDisabled()
  await user.keyboard('{Escape}')
  await act(async () => answer())

  expect(await ask.findByRole('alert')).toHaveTextContent(text)
  expect(ask.getByRole('button', { name: 'Open a pack' })).toBeEnabled()
})

test('an opened pack stays one pack, until it was not opened after all', async () => {
  const api = stubApi(pantry([opened]))
  const user = renderApp(`${PAGE}/packs/5`)

  expect(await quantity()).toHaveValue('0.5')
  expect(screen.queryByRole('button', { name: 'Open a pack' })).not.toBeInTheDocument()
  await press(user, 'One pack more')
  expect(await quantity()).toHaveValue('0.5')
  await user.clear(await quantity())
  await user.type(await quantity(), '2')
  await press(user, 'Save')
  expect(await quantity()).toHaveAccessibleDescription('An opened pack is one pack at most.')
  expect(api.sent('PATCH', `${API}/batches/5`)).toEqual([])

  await user.click(screen.getByRole('checkbox', { name: 'Opened 1 Jan' }))
  expect(await quantity()).toBeValid()
  await press(user, 'Save')

  await waitFor(() =>
    expect(api.sent('PATCH', `${API}/batches/5`)).toEqual([
      { quantity: '2', quantity_was: '0.5', opened: false },
    ]),
  )
})

test('removing asks first', async () => {
  const api = stubApi(pantry())
  const user = renderApp(`${PAGE}/packs/5`)

  await press(user, 'Remove')
  const ask = await question()
  expect(ask.getByText(/You cannot undo this/)).toBeVisible()
  expect(api.sent('DELETE', `${API}/batches/5`)).toHaveLength(0)
  await user.click(ask.getByRole('button', { name: 'Remove' }))

  expect(await screen.findByText('Packs removed')).toBeVisible()
  expect(await heading('Milk')).toBeVisible()
  expect(api.sent('DELETE', `${API}/batches/5`)).toHaveLength(1)
})

test('explains packs that are not removed', async () => {
  stubApi({ ...pantry(), [`DELETE ${API}/batches/5`]: refused(404) })
  const user = renderApp(`${PAGE}/packs/5`)

  await press(user, 'Remove')
  await user.click((await question()).getByRole('button', { name: 'Remove' }))

  expect(await screen.findByRole('alert')).toHaveTextContent('These packs are no longer there.')
})

test('an address with packs that are not there', async () => {
  stubApi(pantry())
  renderApp(`${PAGE}/packs/6`)

  expect(await screen.findByRole('alert')).toHaveTextContent('These packs are no longer there.')
})

test.each(['packs/new', 'packs/5'])('explains a page that does not load: %s', async (last) => {
  stubApi({ ...pantry(), [`GET ${API}/locations`]: refused(502) })
  renderApp(`${PAGE}/${last}`)

  expect(await screen.findByRole('alert')).toHaveTextContent('English')
})

test.each(['edit', 'packs/new', 'packs/5'])(
  'says that a product is not there: %s',
  async (last) => {
    stubApi({ ...pantry(), [`GET ${API}/products/1`]: refused(404) })
    renderApp(`${PAGE}/${last}`)

    expect(await screen.findByRole('alert')).toHaveTextContent('This product does not exist')
  },
)

/** An answer that comes when the test says so. */
function later<T>(answer: T) {
  let send!: () => void
  const waiting = new Promise<void>((resolve) => (send = resolve))
  return { handler: async () => waiting.then(() => answer), send }
}

test('an answer that comes after leaving does not go back once more', async () => {
  const { handler, send } = later({ body: packs })
  stubApi({
    ...pantry(),
    [`GET ${API}/products`]: {
      body: { items: [{ ...milk, in_stock: true }], total: 1, page: 1, page_size: 50, archived: 0 },
    },
    [`PATCH ${API}/batches/5`]: handler,
  })
  const user = renderApp('/')

  await user.click(await screen.findByRole('link', { name: /^Milk/ }))
  await user.click(await screen.findByRole('link', { name: /^3 packs/ }))
  await press(user, 'One pack more')
  await press(user, 'Save')
  // The page before this one would show what was there.
  expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled()
  await user.click(screen.getByRole('link', { name: 'Pantry' }))
  expect(await heading('Pantry')).toBeVisible()
  await act(async () => send())

  expect(await screen.findByText('Packs saved')).toBeVisible()
  expect(await heading('Pantry')).toBeVisible()
})

test('packs are not removed while they are being saved', async () => {
  const { handler, send } = later(refused(502))
  const api = stubApi({ ...pantry(), [`PATCH ${API}/batches/5`]: handler })
  const user = renderApp(`${PAGE}/packs/5`)

  await quantity()
  await press(user, 'One pack more')
  await press(user, 'Save')
  await press(user, 'Remove')
  const confirm = (await question()).getByRole('button', { name: 'Remove' })
  expect(confirm).toBeDisabled()
  await act(async () => send())

  await waitFor(() => expect(confirm).toBeEnabled())
  expect(api.sent('DELETE', `${API}/batches/5`)).toHaveLength(0)
})

test('a new day brings a new suggestion, but never over a date that somebody chose', async () => {
  const first = pantry()
  const stock = first[`GET ${API}/batches`].body
  const days = ['2027-01-09', '2027-01-10', '2027-01-11']
  stubApi({
    ...first,
    [`GET ${API}/batches`]: () => ({ body: { ...stock, suggested_expires_on: days.shift() } }),
  })
  renderApp(`${PAGE}/packs/new`)
  expect(await day()).toHaveValue('2027-01-09')

  fireEvent(document, new Event('visibilitychange'))
  await waitFor(async () => expect(await day()).toHaveValue('2027-01-10'))

  fireEvent.change(await day(), { target: { value: '2027-02-01' } })
  fireEvent(document, new Event('visibilitychange'))
  await waitFor(() => expect(days).toEqual([]))
  expect(await day()).toHaveValue('2027-02-01')
})

test('looking again keeps what was typed, and still says what it was based on', async () => {
  const first = pantry()
  const stock = first[`GET ${API}/batches`].body
  const answers = [
    { body: stock },
    { body: { ...stock, batches: [{ ...packs, quantity: '2' }] } },
    refused(502),
  ]
  const api = stubApi({
    ...first,
    [`GET ${API}/batches`]: () => answers.shift() ?? { body: stock },
  })
  const user = renderApp(`${PAGE}/packs/5`)
  await quantity()
  await press(user, 'One pack more')

  fireEvent(document, new Event('visibilitychange'))
  await waitFor(() => expect(answers).toHaveLength(1))
  fireEvent(document, new Event('visibilitychange'))
  await waitFor(() => expect(answers).toHaveLength(0))
  expect(await quantity()).toHaveValue('4')
  await press(user, 'Save')

  await waitFor(() =>
    expect(api.sent('PATCH', `${API}/batches/5`)).toEqual([{ quantity: '4', quantity_was: '3' }]),
  )
})

test('the question about opening a pack follows a new day too', async () => {
  const first = pantry()
  const stock = first[`GET ${API}/batches`].body
  const days = ['2027-01-05', '2027-01-06']
  const api = stubApi({
    ...first,
    [`GET ${API}/batches`]: () => ({
      body: { ...stock, batches: [{ ...packs, expires_on_if_opened: days.shift() ?? null }] },
    }),
  })
  const user = renderApp(`${PAGE}/packs/5`)
  await press(user, 'Open a pack')
  const ask = await question()
  expect(ask.getByLabelText(/Then expires on/)).toHaveValue('2027-01-05')

  fireEvent(document, new Event('visibilitychange'))

  await waitFor(() => expect(ask.getByLabelText(/Then expires on/)).toHaveValue('2027-01-06'))
  await user.click(ask.getByRole('button', { name: 'Open a pack' }))
  await waitFor(() =>
    expect(api.sent('POST', `${API}/batches/5/open`)).toEqual([
      { quantity_was: '3', expires_on: '2027-01-06' },
    ]),
  )
})
