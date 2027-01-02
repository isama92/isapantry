import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, expect, test } from 'vitest'
import type { BatchInStock, Product, StockChange } from '@/lib/types'
import {
  API,
  PAGE,
  cabin,
  home,
  milk,
  opened,
  packs,
  pantry,
  press,
  question,
  refused,
  rows,
} from '@/test/pantry'
import { heading, member as me, renderApp, signedInAs, stubApi } from '@/test/utils'

const CHANGES = `${API}/stock-changes`
const HISTORY = `${PAGE}/history`
const other = { id: 3, first_name: 'Other', last_name: 'Member' }
const used: StockChange = {
  id: 20,
  kind: 'used',
  quantity: '1',
  quantity_before: '4',
  quantity_after: '3',
  at: '2027-01-02T14:43:10.123456+01:00',
  by: { id: me.id, first_name: 'Test', last_name: 'Member' },
  is_undone: false,
  undone_by: null,
  can_undo: true,
}
const undone: StockChange = { ...used, is_undone: true, undone_by: used.by, can_undo: false }
const closed: BatchInStock = { ...packs, id: 6, quantity: '2', opened_on: null }

type Shown = { batches: BatchInStock[]; change?: StockChange | null }
/** Shows the next of these after every change that worked, and the last one from then on. */
function changing(states: Shown[], product: Product = milk) {
  const answers = [...states]
  const work = (body: unknown, status = 200) => {
    return () => {
      if (answers.length > 1) answers.shift()
      return { status, body }
    }
  }
  return {
    ...pantry([], product),
    [`GET ${API}/batches`]: () => {
      const { batches, change = null } = answers[0]
      return { body: pantry(batches, product, change)[`GET ${API}/batches`].body }
    },
    [`POST ${CHANGES}`]: work(used, 201),
    [`POST ${CHANGES}/20/undo`]: work(undone),
    [`DELETE ${API}/batches/5`]: work(undefined, 204),
  }
}
const without = (body: unknown) => {
  const { request_id, ...rest } = body as { request_id: string }
  expect(request_id).toMatch(/^[0-9a-f]{32}$/)
  return rest
}
const status = async () => within(await screen.findByRole('main')).findByRole('status')

beforeEach(() => window.scrollTo(0, 0))

test('using one pack is one tap, and undoing it another one', async () => {
  const two = { ...packs, quantity: '2' }
  const api = stubApi(
    changing([
      { batches: [packs] },
      { batches: [two], change: used },
      { batches: [packs], change: undone },
    ]),
  )
  const user = renderApp(PAGE)

  await press(user, 'Use one pack')
  await waitFor(async () => expect(await status()).toHaveTextContent('Used 1 packYou, 14:43'))
  expect((await rows())[0]).toMatch(/^2 packs/)
  expect(screen.getByRole('button', { name: 'Use one pack' })).toHaveFocus()
  expect(api.sent('POST', CHANGES).map(without)).toEqual([
    { product_id: 1, kind: 'used', quantity: '1', batch: { id: 5, quantity_was: '3' } },
  ])

  await press(user, 'Undo')
  await waitFor(async () => expect(await status()).toHaveTextContent('Undone by you'))
  expect((await rows())[0]).toMatch(/^3 packs/)
  expect(api.sent('POST', `${CHANGES}/20/undo`)).toHaveLength(1)
  // The button went away, and the focus stays where it was.
  expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument()
  await waitFor(async () => expect((await status()).parentElement).toHaveFocus())
})

test.each([
  [opened, '0.5'],
  [{ ...opened, quantity: '1' }, '1'],
  [{ ...packs, quantity: '2.25' }, '0.25'],
])('finishes a pack that was started, and never half of a closed one', async (first, quantity) => {
  const api = stubApi(changing([{ batches: [first, closed] }]))
  const user = renderApp(PAGE)

  await press(user, 'Finish opened pack')

  await waitFor(() =>
    expect(api.sent('POST', CHANGES).map(without)).toEqual([
      {
        product_id: 1,
        kind: 'used',
        quantity,
        batch: { id: 5, quantity_was: first.quantity },
      },
    ]),
  )
})

test('a second tap waits for the packs that are there now', async () => {
  let answer!: () => void
  const states = changing([{ batches: [packs] }, { batches: [{ ...packs, quantity: '2' }] }])
  const api = stubApi({
    ...states,
    [`POST ${CHANGES}`]: async () => {
      await new Promise<void>((resolve) => (answer = resolve))
      return states[`POST ${CHANGES}`]()
    },
  })
  const user = renderApp(PAGE)

  await press(user, 'Use one pack')
  await press(user, 'Use one pack')
  expect(api.sent('POST', CHANGES)).toHaveLength(1)
  answer()
  await waitFor(async () => expect((await rows())[0]).toMatch(/^2 packs/))

  await press(user, 'Use one pack')
  const sent = api.sent('POST', CHANGES) as { request_id: string; batch: object }[]
  expect(sent[1].batch).toEqual({ id: 5, quantity_was: '2' })
  expect(sent[1].request_id).not.toBe(sent[0].request_id)
})

test('the big button sends the same again after a lost answer', async () => {
  const lost = [refused(502)]
  const api = stubApi({
    ...changing([{ batches: [packs] }]),
    [`POST ${CHANGES}`]: () => lost.shift() ?? { status: 201, body: used },
  })
  const user = renderApp(PAGE)

  await press(user, 'Use one pack')
  expect(await screen.findByRole('alert')).toHaveTextContent(/never counts twice/)
  await press(user, 'Use one pack')
  await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument())

  const sent = api.sent('POST', CHANGES)
  expect(sent).toHaveLength(2)
  expect(sent[1]).toEqual(sent[0])
})

test('a lost answer is over once the page shows what is there', async () => {
  let worked = false
  stubApi({
    ...pantry(),
    [`GET ${API}/batches`]: () =>
      pantry(worked ? [] : [packs], milk, worked ? used : null)[`GET ${API}/batches`],
    [`POST ${CHANGES}`]: () => {
      worked = true
      return refused(502)
    },
  })
  const user = renderApp(PAGE)

  await press(user, 'Use one pack')
  expect(await screen.findByRole('alert')).toBeVisible()
  fireEvent(document, new Event('visibilitychange'))

  await waitFor(async () => expect(await status()).toHaveTextContent('Used 1 pack'))
  // It would be about a button that is no longer there.
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
})

test('a second tap also waits for the page to load again', async () => {
  let load!: () => void
  let first = true
  const api = stubApi({
    ...pantry(),
    [`GET ${API}/batches`]: async () => {
      const before = first
      first = false
      if (!before) await new Promise<void>((resolve) => (load = resolve))
      return pantry([{ ...packs, quantity: before ? '3' : '2' }])[`GET ${API}/batches`]
    },
    [`POST ${CHANGES}`]: { status: 201, body: used },
  })
  const user = renderApp(PAGE)

  await press(user, 'Use one pack')
  await waitFor(() => expect(load).toBeDefined())
  // It works, but the packs on the screen are still the old ones.
  await press(user, 'Use one pack')
  expect(api.sent('POST', CHANGES)).toHaveLength(1)
  load()
  await waitFor(async () => expect((await rows())[0]).toMatch(/^2 packs/))
})

test.each([
  ['an answer', { status: 201, body: used }],
  ['a lost answer', refused(502)],
])('after %s and an undo, the same packs can be used again', async (_, answer) => {
  const api = stubApi({
    ...changing([{ batches: [packs], change: used }]),
    [`POST ${CHANGES}`]: answer,
  })
  const user = renderApp(PAGE)

  await press(user, 'Use one pack')
  await waitFor(() => expect(api.sent('POST', CHANGES)).toHaveLength(1))
  await press(user, 'Undo')
  await waitFor(() => expect(api.sent('POST', `${CHANGES}/20/undo`)).toHaveLength(1))
  await waitFor(async () => {
    await press(user, 'Use one pack')
    expect(api.sent('POST', CHANGES)).toHaveLength(2)
  })

  const [one, two] = api.sent('POST', CHANGES) as { request_id: string }[]
  // Or the server would think that it did this already.
  expect(two.request_id).not.toBe(one.request_id)
  expect(without(two)).toEqual(without(one))
})

test.each([
  [409, /Somebody changed these packs/],
  [404, /Somebody changed these packs/],
  [422, 'English'],
])('the big button explains a refusal: %i', async (code, text) => {
  stubApi({
    ...changing([{ batches: [packs] }]),
    [`POST ${CHANGES}`]: refused(code),
  })
  const user = renderApp(PAGE)

  await press(user, 'Use one pack')

  expect(await screen.findByRole('alert')).toHaveTextContent(text)
})

test('removing the last row shows the undo on the page that somebody lands on', async () => {
  const removed = { ...used, kind: 'removed', quantity: '3' }
  stubApi(
    changing([
      { batches: [packs] },
      { batches: [], change: removed },
      { batches: [packs], change: { ...removed, ...undone, kind: 'removed' } },
    ]),
  )
  const user = renderApp(PAGE)

  await user.click(await screen.findByRole('link', { name: /^3 packs/ }))
  await press(user, 'Remove')
  expect(await heading('Milk')).toBeVisible()
  expect(await status()).toHaveTextContent('Removed 3 packs')
  expect(screen.getByRole('link', { name: 'Add packs' })).toBeVisible()

  await press(user, 'Undo')
  await waitFor(async () => expect((await rows())[0]).toMatch(/^3 packs/))
})

test('an older change is only in the history', async () => {
  stubApi(changing([{ batches: [packs], change: { ...used, at: '2027-01-01T23:59:00+01:00' } }]))
  renderApp(PAGE)

  await rows()
  expect(await status()).toBeEmptyDOMElement()
  expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument()
})

test.each([
  [409, /Something else changed since/],
  [404, /no longer there, or you are no longer/],
])('explains an undo that is refused: %i', async (code, text) => {
  stubApi({
    ...changing([{ batches: [packs], change: used }]),
    [`POST ${CHANGES}/20/undo`]: refused(code),
  })
  const user = renderApp(PAGE)

  await press(user, 'Undo')

  expect(await screen.findByRole('alert')).toHaveTextContent(text)
})

/** The quick choices, with what each one leaves. */
const choices = async () =>
  (await question())
    .getAllByRole('button')
    .map((one) => one.textContent)
    .filter((text) => /leaves|finishes|rest|finisce/.test(text))

test.each([
  // One pack, so a percentage can only be about that one.
  [
    '1',
    null,
    ['A quarterleaves 75%', 'Halfleaves 50%', 'Three quartersleaves 25%', 'One packfinishes it'],
  ],
  ['0.5', '2027-01-01', ['A quarterleaves 25%', 'All of itfinishes it']],
  ['0.25', null, ['All of itfinishes it']],
  // Several, so it says what is left of all of them.
  [
    '2',
    null,
    [
      'A quarterleaves 1 pack and one at 75%',
      'Halfleaves 1 pack and one at 50%',
      'Three quartersleaves 1 pack and one at 25%',
      'One packleaves 1 pack',
    ],
  ],
  ['2.5', null, ['A quarterleaves 2 packs and one at 25%', 'Finish opened packleaves 2 packs']],
  ['1.05', null, ['Finish opened packleaves 1 pack']],
])('says what is left of a row of %s', async (quantity, opened_on, expected) => {
  stubApi(changing([{ batches: [{ ...packs, quantity, opened_on }] }]))
  const user = renderApp(PAGE)

  await user.click(await screen.findByRole('button', { name: /^Use, / }))

  expect(await choices()).toEqual(expected)
})

test('nothing is finished while there are other packs', async () => {
  stubApi(changing([{ batches: [opened, closed] }]))
  const user = renderApp(PAGE)

  await press(user, 'Other amount')

  expect(await choices()).toEqual(['A quarterleaves 25%', 'All of itleaves the others'])
})

test('uses half a pack of the row that somebody picked', async () => {
  const api = stubApi(changing([{ batches: [opened, closed] }, { batches: [opened] }]))
  const user = renderApp(PAGE)

  await press(user, 'Use, 2 packs')
  const ask = await question()
  expect(ask.getByText('From')).toBeVisible()
  await user.click(ask.getByRole('button', { name: /^Half/ }))

  await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
  expect(api.sent('POST', CHANGES).map(without)).toEqual([
    { product_id: 1, kind: 'used', quantity: '0.5', batch: { id: 6, quantity_was: '2' } },
  ])
})

test('throws away a typed amount that goes on in the next packs', async () => {
  const api = stubApi(changing([{ batches: [opened, closed] }]))
  const user = renderApp(PAGE)

  await press(user, 'Other amount')
  const ask = await question()
  await user.click(ask.getByRole('radio', { name: 'Throw away' }))
  await user.click(ask.getByRole('button', { name: 'Another amount' }))
  const field = ask.getByLabelText('How many packs')
  expect(field).toHaveFocus()
  expect(field).toHaveAccessibleDescription(
    'There is this much: 2 packs and 50% of another. Half a pack is 0.5.',
  )
  for (const [typed, problem] of [
    ['x', /amount above 0/],
    ['2,51', /more than there is: 2 packs and 50% of another/],
  ] as const) {
    await user.clear(field)
    await user.type(field, `${typed}{Enter}`)
    expect(field).toHaveAccessibleDescription(problem)
    expect(field).toHaveFocus()
  }
  // One more would be more than there is.
  await user.clear(field)
  await user.type(field, '1.75')
  await user.click(ask.getByRole('button', { name: 'One pack more' }))
  expect(field).toHaveValue('1.75')
  await user.click(ask.getAllByRole('button', { name: 'Throw away' })[0])

  await waitFor(() =>
    expect(api.sent('POST', CHANGES).map(without)).toEqual([
      { product_id: 1, kind: 'thrown_away', quantity: '1.75' },
    ]),
  )
})

test('a typed amount from a picked row stays in that row', async () => {
  const api = stubApi(changing([{ batches: [opened, closed] }]))
  const user = renderApp(PAGE)

  await press(user, 'Use, 2 packs')
  const ask = await question()
  await user.click(ask.getByRole('button', { name: 'Another amount' }))
  const field = ask.getByLabelText('How many packs')
  await user.clear(field)
  await user.type(field, '2.5{Enter}')
  expect(field).toHaveAccessibleDescription('That is more than there is: 2 packs.')
  await user.clear(field)
  await user.type(field, '1.5{Enter}')

  await waitFor(() =>
    expect(api.sent('POST', CHANGES).map(without)).toEqual([
      { product_id: 1, kind: 'used', quantity: '1.5', batch: { id: 6, quantity_was: '2' } },
    ]),
  )
})

test('the question closes when somebody changed the packs in it', async () => {
  stubApi({ ...changing([{ batches: [packs] }]), [`POST ${CHANGES}`]: refused(409) })
  const user = renderApp(PAGE)

  await press(user, 'Use, 3 packs')
  await user.click((await question()).getByRole('button', { name: /^Half/ }))

  expect(await screen.findByRole('alert')).toHaveTextContent(/Somebody changed these packs/)
  expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
})

test.each([
  [{ status: 409, body: { available: '0.5' } }, 'That is more than there is: half a pack.'],
  [{ status: 409, body: { available: '0' } }, 'There is nothing left.'],
  [refused(404), /no longer there, or you are no longer/],
  [refused(422), 'English'],
])('a typed amount that is refused stays', async (answer, text) => {
  stubApi({ ...changing([{ batches: [packs] }]), [`POST ${CHANGES}`]: answer })
  const user = renderApp(PAGE)

  await press(user, 'Other amount')
  const ask = await question()
  await user.click(ask.getByRole('button', { name: 'Another amount' }))
  await user.type(ask.getByLabelText('How many packs'), '{Enter}')

  expect(await ask.findByRole('alert')).toHaveTextContent(text)
  expect(ask.getByLabelText('How many packs')).toHaveValue('1')
})

test('a typed amount without an answer can be sent again, and never by accident as a new one', async () => {
  const api = stubApi({
    ...changing([{ batches: [packs] }]),
    [`POST ${CHANGES}`]: refused(502),
  })
  const user = renderApp(PAGE)
  await press(user, 'Other amount')
  await user.click((await question()).getByRole('button', { name: 'Another amount' }))
  const enter = async (times: number) => {
    await user.type((await question()).getByLabelText('How many packs'), '{Enter}')
    await waitFor(() => expect(api.sent('POST', CHANGES)).toHaveLength(times))
    expect(await (await question()).findByText(/never counts twice/)).toBeVisible()
  }

  await enter(1)
  await enter(2)
  const sent = api.sent('POST', CHANGES)
  expect(sent[1]).toEqual(sent[0])
})

test('after a lost answer, nothing can be used until the page has loaded again', async () => {
  let offline = false
  const stock = pantry()[`GET ${API}/batches`]
  const api = stubApi({
    ...pantry(),
    [`GET ${API}/batches`]: () => (offline ? refused(502) : stock),
    [`POST ${CHANGES}`]: () => {
      offline = true
      return refused(502)
    },
  })
  const user = renderApp(PAGE)
  await press(user, 'Other amount')
  await user.click((await question()).getByRole('button', { name: 'Another amount' }))
  await user.type((await question()).getByLabelText('How many packs'), '{Enter}')
  await (await question()).findByRole('alert')
  await user.click((await question()).getByRole('button', { name: 'Cancel' }))

  expect(await screen.findByText(/Look at what is there now/)).toBeVisible()
  await waitFor(() => expect(screen.getAllByRole('alert')).toHaveLength(2))
  for (const name of ['Other amount', 'Use, 3 packs', 'Use one pack']) {
    await press(user, name)
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  }
  expect(api.sent('POST', CHANGES)).toHaveLength(1)

  // Pressing again is also how the page gets there.
  offline = false
  await press(user, 'Other amount')
  await waitFor(() => expect(screen.getAllByRole('alert')).toHaveLength(1))
  await press(user, 'Other amount')
  expect(await question()).toBeDefined()
})

test.each([
  ['another amount', '2{Enter}', null],
  ['throwing away', '', 'Throw away'],
  ['a quick choice', '', /^Half/],
])('after a lost answer, %s first looks at what is there', async (_, typed, button) => {
  const api = stubApi({
    ...changing([{ batches: [packs] }]),
    [`POST ${CHANGES}`]: refused(502),
  })
  const user = renderApp(PAGE)
  await press(user, 'Other amount')
  const ask = await question()
  await user.click(ask.getByRole('button', { name: 'Another amount' }))
  await user.type(ask.getByLabelText('How many packs'), '{Enter}')
  await ask.findByText(/never counts twice/)

  if (button === 'Throw away') await user.click(ask.getByRole('radio', { name: button }))
  if (button) await user.click(ask.getByRole('button', { name: button }))
  else {
    await user.clear(ask.getByLabelText('How many packs'))
    await user.type(ask.getByLabelText('How many packs'), typed)
  }

  expect(await screen.findByText(/Look at what is there now/)).toBeVisible()
  expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  expect(api.sent('POST', CHANGES)).toHaveLength(1)
})

test.each(['Other amount', 'Use, 3 packs'])(
  'after a lost answer of the big button, "%s" first looks at what is there',
  async (name) => {
    let worked = false
    stubApi({
      ...pantry(),
      [`GET ${API}/batches`]: () =>
        pantry([worked ? { ...packs, quantity: '2' } : packs])[`GET ${API}/batches`],
      [`POST ${CHANGES}`]: () => {
        worked = true
        return refused(502)
      },
    })
    const user = renderApp(PAGE)
    await press(user, 'Use one pack')
    await screen.findByText(/never counts twice/)

    await press(user, name)

    expect(await screen.findByText(/Look at what is there now/)).toBeVisible()
    await waitFor(async () => expect((await rows())[0]).toMatch(/^2 packs/))
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    await press(user, 'Other amount')
    expect((await question()).getByText('2 packs')).toBeVisible()
  },
)

test('cancelling goes back to the button that was pressed', async () => {
  stubApi(changing([{ batches: [opened, closed] }]))
  const user = renderApp(PAGE)

  for (const name of ['Use, 2 packs', 'Other amount']) {
    await press(user, name)
    await question()
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.getByRole('button', { name })).toHaveFocus())
  }
})

test('an archived product can be used and undone, and gets no more', async () => {
  stubApi(changing([{ batches: [packs], change: used }], { ...milk, is_archived: true }))
  renderApp(PAGE)

  expect(await screen.findByRole('button', { name: 'Use one pack' })).toBeVisible()
  expect(screen.getByRole('button', { name: 'Undo' })).toBeVisible()
  expect(screen.queryByRole('link', { name: 'Add packs' })).not.toBeInTheDocument()
})

const page = (items: StockChange[], total = items.length) => ({
  body: { items, total, page: 1, page_size: 50 },
})

test('the history says who did what, by day', async () => {
  const change = (fields: Partial<StockChange>): StockChange => ({
    ...used,
    can_undo: false,
    ...fields,
  })
  stubApi({
    ...pantry(),
    'GET /api/v1/households': { body: [home, cabin] },
    [`GET ${CHANGES}`]: page([
      change({ id: 31, quantity: '0.5', is_undone: true, undone_by: other }),
      change({ id: 30, kind: 'thrown_away', quantity: '0.25', by: other, can_undo: true }),
      change({ id: 29, kind: 'corrected', quantity_before: '2.5', quantity_after: '0.75' }),
      change({ id: 28, kind: 'opened', at: '2027-01-01T09:05:00+01:00' }),
      change({ id: 27, kind: 'edited', at: '2027-01-01T09:04:00+01:00', by: null }),
      change({ id: 26, kind: 'removed', quantity: '1.05', at: '2026-12-31T09:00:00+01:00' }),
      change({ id: 25, kind: 'added', quantity: '0.1', at: '2026-12-31T08:00:00+01:00' }),
      change({ id: 24, kind: 'from the future', at: '2026-12-31T07:00:00+01:00' }),
    ]),
  })
  const user = renderApp(PAGE)

  await user.click(await screen.findByRole('link', { name: 'History' }))

  expect(await heading('History')).toBeVisible()
  expect(screen.getByText(/Milk/)).toHaveTextContent('The flat')
  expect(screen.getAllByRole('heading', { level: 2 }).map((one) => one.textContent)).toEqual([
    'Today',
    '1 Jan',
    '31 Dec 2026',
  ])
  expect(await rows()).toEqual([
    'Used half a packYou, 14:43Undone by Other Member',
    'Threw away a quarter of a packOther Member, 14:43Undo',
    'Corrected from 2 packs and 50% of another to three quarters of a packYou, 14:43',
    'Opened a packYou, 09:05',
    'Changed the detailsSomebody, 09:04',
    'Removed 1 pack and 5% of anotherYou, 09:00',
    'Added 10% of a packYou, 08:00',
    'ChangedYou, 07:00',
  ])
})

test('undoes from the history, and looks again after a refusal', async () => {
  const lists = [page([used]), page([used]), page([undone])]
  const answers = [refused(409), { body: undone }]
  stubApi({
    ...pantry(),
    [`GET ${CHANGES}`]: () => (lists.length > 1 ? lists.shift()! : lists[0]),
    [`POST ${CHANGES}/20/undo`]: () => answers.shift()!,
  })
  const user = renderApp(HISTORY)

  await press(user, 'Undo')
  expect(await screen.findByRole('alert')).toHaveTextContent(/Something else changed since/)
  await waitFor(() => expect(lists).toHaveLength(1))
  await press(user, 'Undo')

  expect(await screen.findByText('Undone by you')).toBeVisible()
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  expect(screen.getByRole('group', { name: 'History' })).toHaveFocus()
})

test('a long history has pages', async () => {
  const api = stubApi({ ...pantry(), [`GET ${CHANGES}`]: page([used], 51) })
  const user = renderApp(HISTORY)

  await press(user, 'Next')

  await waitFor(() => expect(api.sent('GET', `${CHANGES}?product_id=1&page=2`)).toHaveLength(1))
})

test('a product where nothing happened yet', async () => {
  stubApi({ ...pantry(), [`GET ${CHANGES}`]: page([]) })
  renderApp(HISTORY)

  expect(await screen.findByText('Nothing has happened yet.')).toBeVisible()
})

test.each([
  ['GET', CHANGES, 502, 'English'],
  ['GET', `${API}/products/1`, 404, 'This product does not exist'],
])('explains a history that does not load: %s %s', async (method, path, code, text) => {
  stubApi({
    ...pantry(),
    [`GET ${CHANGES}`]: page([used]),
    [`${method} ${path}`]: refused(code),
  })
  renderApp(HISTORY)

  expect(await screen.findByRole('alert')).toHaveTextContent(text)
})

test('a history that fails to load again keeps what it shows', async () => {
  const lists = [page([used])]
  stubApi({ ...pantry(), [`GET ${CHANGES}`]: () => lists.shift() ?? refused(502) })
  renderApp(HISTORY)
  await rows()

  fireEvent(document, new Event('visibilitychange'))

  expect(await screen.findByRole('alert')).toBeVisible()
  expect(await rows()).toHaveLength(1)
})

test('says it in Italian too', async () => {
  const italian = { ...me, language: 'it' as const }
  stubApi({
    ...changing([{ batches: [{ ...packs, quantity: '2' }], change: used }]),
    ...signedInAs(italian),
    'GET /api/v1/households': { body: [home] },
  })
  const user = renderApp(PAGE)

  await waitFor(async () =>
    expect(await status()).toHaveTextContent('Usato: 1 confezioneTu, 14:43'),
  )
  await press(user, 'Usa, 2 confezioni')

  expect(await choices()).toEqual([
    'Un quartorestano 1 confezione e una al 75%',
    'Metàrestano 1 confezione e una al 50%',
    'Tre quartirestano 1 confezione e una al 25%',
    'Una confezioneresta 1 confezione',
  ])
})
