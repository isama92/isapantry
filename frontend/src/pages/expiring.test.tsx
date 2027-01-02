import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import i18n from '@/i18n/i18n'
import type { ExpiringBatch, StockChange } from '@/lib/types'
import {
  API,
  cabin,
  home,
  inPantry,
  overview,
  packs,
  pantry,
  press,
  question,
  refused,
  rows,
} from '@/test/pantry'
import { goBack, heading, member as me, renderApp, stubApi } from '@/test/utils'

const LIST = `GET ${API}/expiring`
const CHANGES = `${API}/stock-changes`
const PAGE = '/pantry/7/expiring'

const batch = (name: string, days_left: number, more: Partial<ExpiringBatch> = {}) => ({
  id: 5,
  product_id: 1,
  product_name: name,
  quantity: '1',
  expires_on: new Date(Date.UTC(2027, 0, 2 + days_left)).toISOString().slice(0, 10),
  location: packs.location,
  opened_on: null,
  is_archived: false,
  days_left,
  has_others: false,
  ...more,
})
const used: StockChange = {
  id: 20,
  kind: 'used',
  quantity: '1',
  quantity_before: '1',
  quantity_after: '0',
  at: '2027-01-02T14:43:10.123456+01:00',
  by: { id: me.id, first_name: 'Test', last_name: 'Member' },
  is_undone: false,
  undone_by: null,
  can_undo: true,
}
const undone = { ...used, is_undone: true, undone_by: used.by, can_undo: false }
const last = (product_name: string, change: StockChange = used) => ({
  last_change: { product_name, change },
})
const answer = (items: ExpiringBatch[], more: object = {}) => ({
  body: {
    items,
    total: items.length,
    page: 1,
    page_size: 100,
    today: '2027-01-02',
    soon_days: 7,
    last_change: null,
    ...more,
  },
})
type Answer = ReturnType<typeof answer> | ReturnType<typeof refused>

/** Answers with the next of these each time, and with the last one from then on. */
function stubExpiring(answers: Answer[], more: object = {}) {
  const left = [...answers]
  return stubApi({
    ...pantry(),
    [LIST]: () => (left.length > 1 ? left.shift()! : left[0]),
    [`POST ${CHANGES}`]: { status: 201, body: used },
    [`POST ${CHANGES}/20/undo`]: { body: undone },
    ...more,
  })
}
const loads = (api: ReturnType<typeof stubApi>) =>
  api.calls.filter(({ url }) => url.startsWith(`${API}/expiring`)).length
const status = async () => within(await screen.findByRole('main')).findByRole('status')
const comeBack = () => fireEvent(document, new Event('visibilitychange'))
const finger = (target: HTMLElement) => ({ identifier: 1, target, clientX: 0, clientY: 0 })
const touch = (target: HTMLElement) =>
  fireEvent.touchStart(target, { touches: [finger(target)], changedTouches: [finger(target)] })
const letGo = (target: HTMLElement) =>
  fireEvent.touchEnd(target, { touches: [], changedTouches: [finger(target)] })
const without = (body: unknown) => {
  const { request_id, ...rest } = body as { request_id: string }
  expect(request_id).toMatch(/^[0-9a-f]{32}$/)
  return rest
}

beforeEach(() => {
  Object.defineProperty(window, 'scrollY', { value: 0, configurable: true })
})
afterEach(() => vi.useRealTimers())

test('says what has expired and what is about to, in the words that people use', async () => {
  stubExpiring([
    answer([
      batch('Parmesan', -400, { id: 1 }),
      batch('Ham', -2, { id: 2 }),
      batch('Cream', -1, { id: 3, is_archived: true }),
      batch('Eggs', 0, { id: 4, location: null }),
      batch('Milk', 1, { id: 5, quantity: '0.5', opened_on: '2026-12-31' }),
      batch('Spinach', 2, { id: 6 }),
      batch('Milk', 7, { id: 7, quantity: '2' }),
    ]),
  ])
  renderApp(PAGE)

  expect(await heading('Expiring soon')).toBeVisible()
  const sections = [await screen.findByRole('heading', { name: 'Expired' })].concat(
    screen.getByRole('heading', { name: 'In the next 7 days' }),
  )
  const texts = sections.map((title) =>
    within(title.parentElement!)
      .getAllByRole('link')
      .map((row) => row.textContent),
  )
  expect(texts).toEqual([
    [
      'Parmesan Expired 28 Nov 2025 1 pack, Fridge',
      'Ham Expired 31 Dec 2026 1 pack, Fridge',
      'Cream Expired yesterday 1 pack, Fridge (archived)',
    ],
    [
      'Eggs Today 1 pack',
      'Milk Tomorrow One pack at 50%, opened 31 Dec 2026, Fridge',
      'Spinach In 2 days, 4 Jan 1 pack, Fridge',
      'Milk In 7 days, 9 Jan 2 packs, Fridge',
    ],
  ])
  // Not only the colour.
  expect(screen.getByText('Expired yesterday').querySelector('svg')).toBeInTheDocument()
  expect(screen.getByText('Today').querySelector('svg')).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Use, Milk, 2 packs, In 7 days, 9 Jan' })).toBeVisible()
  expect(screen.queryByText('Nothing expires soon')).not.toBeInTheDocument()
  // Nobody is told which household it is when there is only one.
  expect(screen.queryByText('The flat')).not.toBeInTheDocument()
})

test('the same in Italian', async () => {
  stubExpiring(
    [
      answer([
        batch('Ricotta', -2, { id: 5 }),
        batch('Panna', -1, { id: 1 }),
        batch('Uova', 0, { id: 2 }),
        batch('Latte', 1, { id: 3, quantity: '0.8', opened_on: '2027-01-01' }),
        batch('Yogurt', 3, { id: 4 }),
      ]),
    ],
    { 'GET /api/v1/auth/me': { body: { ...me, language: 'it' } } },
  )
  renderApp(PAGE)

  expect(await heading('In scadenza')).toBeVisible()
  expect(await screen.findByRole('heading', { name: 'Scaduti' })).toBeVisible()
  expect(screen.getByRole('heading', { name: 'Nei prossimi 7 giorni' })).toBeVisible()
  expect(screen.getAllByRole('link', { name: /Fridge$/ }).map((row) => row.textContent)).toEqual([
    'Ricotta Scaduto il 31 dic 2026 1 confezione, Fridge',
    'Panna Scaduto ieri 1 confezione, Fridge',
    'Uova Oggi 1 confezione, Fridge',
    "Latte Domani Una confezione all'80%, aperta l'1 gen, Fridge",
    'Yogurt Tra 3 giorni, 5 gen 1 confezione, Fridge',
  ])
})

test.each([
  [1, 0, '1 expired', '1 scaduto'],
  [2, 0, '2 expired', '2 scaduti'],
  [0, 1, '1 expiring soon', '1 in scadenza'],
  [0, 3, '3 expiring soon', '3 in scadenza'],
  [1, 1, '1 expired, 1 expiring soon', '1 scaduto, 1 in scadenza'],
  [2, 6, '2 expired, 6 expiring soon', '2 scaduti, 6 in scadenza'],
])('the line for %i expired and %i soon', async (expired_total, soon_total, english, italian) => {
  stubExpiring([], {
    [`GET ${API}/pantry`]: overview([inPantry], { expired_total, soon_total }),
  })
  renderApp('/')

  expect(await screen.findByRole('link', { name: english })).toHaveAttribute('href', PAGE)
  await act(() => i18n.changeLanguage('it'))
  expect(screen.getByRole('link', { name: italian })).toBeVisible()
})

test('there is no line with nothing to warn about', async () => {
  stubExpiring([], { [`GET ${API}/pantry`]: overview([inPantry]) })
  renderApp('/')

  expect(await rows()).toHaveLength(1)
  expect(document.querySelector(`a[href="${PAGE}"]`)).toBeNull()
})

test('the line steps aside for a search and for a filter', async () => {
  stubExpiring([], { [`GET ${API}/pantry`]: overview([inPantry], { soon_total: 1 }) })
  const user = renderApp('/')
  const line = () => screen.queryByRole('link', { name: '1 expiring soon' })
  await waitFor(() => expect(line()).toBeVisible())

  const filter = screen.getByRole('combobox', { name: 'Show' })
  for (const choice of ['Fridge', 'No location', 'Not in the house']) {
    await user.selectOptions(filter, choice)
    await waitFor(() => expect(line()).not.toBeInTheDocument())
    await user.selectOptions(filter, 'Everywhere')
    await waitFor(() => expect(line()).toBeVisible())
  }
  await user.type(screen.getByRole('searchbox'), 'milk')
  await waitFor(() => expect(line()).not.toBeInTheDocument())
})

test('the line is right at once after using something and going back', async () => {
  let isUsed = false
  stubExpiring([], {
    [LIST]: () => (isUsed ? answer([], last('Milk')) : answer([batch('Milk', 0)])),
    [`GET ${API}/pantry`]: () => overview([inPantry], { soon_total: isUsed ? 0 : 1 }),
    [`POST ${CHANGES}`]: () => {
      isUsed = true
      return { status: 201, body: used }
    },
  })
  const user = renderApp('/')

  await user.click(await screen.findByRole('link', { name: '1 expiring soon' }))
  await press(user, 'Use, Milk, 1 pack, Today')
  await user.click((await question()).getByRole('button', { name: /^One pack/ }))
  expect(await screen.findByText('Nothing expires soon')).toBeVisible()
  act(() => goBack())

  expect(await rows()).toHaveLength(1)
  expect(screen.queryByRole('link', { name: '1 expiring soon' })).not.toBeInTheDocument()
})

test.each([
  ['Use', 'used'],
  ['Throw away', 'thrown_away'],
])('%s takes from the packs of that row, and the undo stays without them', async (choice, kind) => {
  const milk = batch('Milk', 1, { id: 8, product_id: 3, quantity: '2', has_others: true })
  const api = stubExpiring([
    answer([batch('Cream', -1), milk]),
    answer([batch('Cream', -1)], last('Milk', { ...used, kind })),
    answer([batch('Cream', -1), milk], last('Milk', undone)),
  ])
  const user = renderApp(PAGE)

  await press(user, 'Use, Milk, 2 packs, Tomorrow')
  const dialog = await question()
  expect(dialog.getByRole('heading')).toHaveTextContent('How much Milk?')
  // Never chosen for somebody, also not for what has expired.
  expect(dialog.getByRole('radio', { name: 'Use' })).toBeChecked()
  // Nothing happens before the second tap.
  expect(api.sent('POST', CHANGES)).toEqual([])
  await user.click(dialog.getByRole('radio', { name: choice }))
  await user.click(dialog.getByRole('button', { name: /^One pack/ }))

  await waitFor(async () =>
    expect(await status()).toHaveTextContent(
      `Milk ${kind === 'used' ? 'Used' : 'Threw away'} 1 packYou, 14:43`,
    ),
  )
  expect(api.sent('POST', CHANGES).map(without)).toEqual([
    { product_id: 3, kind, quantity: '1', batch: { id: 8, quantity_was: '2' } },
  ])
  expect(await rows()).toHaveLength(1)
  // The row went away, and the focus with it.
  await waitFor(async () => expect((await status()).parentElement).toHaveFocus())

  await press(user, 'Undo')
  await waitFor(async () => expect(await rows()).toHaveLength(2))
  expect(api.sent('POST', `${CHANGES}/20/undo`)).toHaveLength(1)
  expect(await status()).toHaveTextContent('Undone by you')
  expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument()
})

test('a typed amount is also only about that row', async () => {
  const api = stubExpiring([answer([batch('Milk', 1, { quantity: '3', has_others: true })])])
  const user = renderApp(PAGE)

  await press(user, 'Use, Milk, 3 packs, Tomorrow')
  const dialog = await question()
  await user.click(dialog.getByRole('button', { name: 'Another amount' }))
  const field = dialog.getByRole('textbox')
  await user.clear(field)
  await user.type(field, '4{Enter}')
  expect(await dialog.findByText('That is more than there is: 3 packs.')).toBeVisible()
  await user.clear(field)
  await user.type(field, '3{Enter}')

  await waitFor(() =>
    expect(api.sent('POST', CHANGES).map(without)).toEqual([
      { product_id: 1, kind: 'used', quantity: '3', batch: { id: 5, quantity_was: '3' } },
    ]),
  )
})

test.each([
  [true, 'leaves the others'],
  [false, 'finishes it'],
])('only says that it finishes a product when that is true', async (has_others, text) => {
  stubExpiring([answer([batch('Milk', 0, { has_others })])])
  const user = renderApp(PAGE)

  await press(user, 'Use, Milk, 1 pack, Today')

  expect((await question()).getByRole('button', { name: /^One pack/ })).toHaveTextContent(text)
})

test('after dealing with the last one the undo is still there', async () => {
  stubExpiring([answer([], last('Milk'))])
  renderApp(PAGE)

  expect(await screen.findByText('Nothing expires soon')).toBeVisible()
  expect(screen.getByText(/has expired, or expires within 7 days/)).toBeVisible()
  expect(await status()).toHaveTextContent('Milk Used 1 pack')
  expect(screen.getByRole('button', { name: 'Undo' })).toBeVisible()
})

test.each([
  ['somebody changed that product since', { ...used, can_undo: false }, 'Milk Used 1 pack'],
  ['it was yesterday', { ...used, at: '2027-01-01T23:59:00+01:00' }, ''],
])('offers no undo when %s', async (_, change, text) => {
  stubExpiring([answer([], last('Milk', change))])
  renderApp(PAGE)

  expect(await screen.findByText('Nothing expires soon')).toBeVisible()
  expect((await status()).textContent.slice(0, 16)).toBe(text)
  expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument()
})

test('a lost answer can be sent again, and is the same request', async () => {
  const lost = [refused(502)]
  const api = stubExpiring([answer([batch('Milk', 0)]), answer([], last('Milk'))], {
    [`POST ${CHANGES}`]: () => lost.shift() ?? { status: 201, body: used },
  })
  const user = renderApp(PAGE)

  await press(user, 'Use, Milk, 1 pack, Today')
  const one = (await question()).getByRole('button', { name: /^One pack/ })
  await user.click(one)
  expect(await screen.findByRole('alert')).toHaveTextContent(/never counts twice/)
  await user.click(one)
  expect(await screen.findByText('Nothing expires soon')).toBeVisible()

  const [first, second] = api.sent('POST', CHANGES)
  expect(second).toEqual(first)
})

test('closing after a lost answer shows what is there', async () => {
  stubExpiring([answer([batch('Milk', 0)]), answer([], last('Milk'))], {
    [`POST ${CHANGES}`]: refused(502),
  })
  const user = renderApp(PAGE)

  await press(user, 'Use, Milk, 1 pack, Today')
  await user.click((await question()).getByRole('button', { name: /^One pack/ }))
  await screen.findByRole('alert')
  await user.click((await question()).getByRole('button', { name: 'Cancel' }))

  expect(await screen.findByText('Nothing expires soon')).toBeVisible()
  expect(screen.getByRole('alert')).toHaveTextContent(/Look at what is there now/)
  expect(screen.getByRole('button', { name: 'Undo' })).toBeVisible()
})

test('says so when somebody else changed those packs', async () => {
  const api = stubExpiring(
    [answer([batch('Milk', 0, { quantity: '2' })]), answer([batch('Milk', 0)])],
    { [`POST ${CHANGES}`]: refused(409) },
  )
  const user = renderApp(PAGE)

  await press(user, 'Use, Milk, 2 packs, Today')
  await user.click((await question()).getByRole('button', { name: /^One pack/ }))

  expect(await screen.findByRole('alert')).toHaveTextContent(/Somebody changed these packs/)
  expect(await screen.findByRole('button', { name: 'Use, Milk, 1 pack, Today' })).toBeVisible()
  expect(api.sent('POST', CHANGES)).toHaveLength(1)
})

test('the packs wait until the page shows what is there now', async () => {
  let load!: () => void
  let first = true
  const api = stubExpiring([], {
    [LIST]: async () => {
      if (!first) await new Promise<void>((resolve) => (load = resolve))
      const body = answer([batch('Milk', 0, { quantity: first ? '2' : '1' })])
      first = false
      return body
    },
  })
  const user = renderApp(PAGE)

  await press(user, 'Use, Milk, 2 packs, Today')
  await user.click((await question()).getByRole('button', { name: /^One pack/ }))
  await waitFor(() => expect(load).toBeDefined())
  await press(user, 'Use, Milk, 2 packs, Today')
  expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  load()
  await press(user, 'Use, Milk, 1 pack, Today')
  expect(await question()).toBeDefined()
  expect(api.sent('POST', CHANGES)).toHaveLength(1)
})

test('pressing again loads again after that failed', async () => {
  const api = stubExpiring([answer([batch('Milk', 0)]), refused(500), answer([batch('Eggs', 0)])])
  const user = renderApp(PAGE)

  await press(user, 'Use, Milk, 1 pack, Today')
  await user.click((await question()).getByRole('button', { name: 'Cancel' }))
  expect(await screen.findByRole('alert')).toBeVisible()
  await press(user, 'Use, Milk, 1 pack, Today')

  expect(await screen.findByRole('button', { name: 'Use, Eggs, 1 pack, Today' })).toBeVisible()
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  expect(loads(api)).toBe(3)
})

test('it is another day after coming back', async () => {
  stubExpiring([
    answer([batch('Milk', 0)]),
    answer([{ ...batch('Milk', 0), days_left: -1 }], { today: '2027-01-03' }),
  ])
  renderApp(PAGE)
  await screen.findByText('Today')

  comeBack()

  expect(await screen.findByText('Expired yesterday')).toBeVisible()
})

test('it is another day for who leaves it open', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  const api = stubExpiring([
    answer([batch('Milk', 1)]),
    answer([{ ...batch('Milk', 1), days_left: 0 }], { today: '2027-01-03' }),
  ])
  renderApp(PAGE)
  await screen.findByText('Tomorrow')

  await act(() => vi.advanceTimersByTimeAsync(4 * 60_000))
  expect(loads(api)).toBe(1)
  await act(() => vi.advanceTimersByTimeAsync(2 * 60_000))

  expect(await screen.findByText('Today')).toBeVisible()
})

test('nothing moves while a finger is on the screen', async () => {
  const api = stubExpiring([
    answer([batch('Milk', 0)]),
    answer([batch('Eggs', 0), batch('Milk', 0)]),
  ])
  renderApp(PAGE)
  const milk = await screen.findByRole('button', { name: /^Use, Milk/ })
  milk.focus()

  touch(milk)
  comeBack()
  await waitFor(() => expect(loads(api)).toBe(2))
  await new Promise((resolve) => setTimeout(resolve, 1500))
  expect(await rows()).toHaveLength(1)
  letGo(milk)
  // Nor right after that, when somebody may tap again.
  await new Promise((resolve) => setTimeout(resolve, 500))
  expect(await rows()).toHaveLength(1)

  await waitFor(async () => expect(await rows()).toHaveLength(2), { timeout: 2000 })
  expect(milk).toHaveFocus()
})

test('a refresh waits for an open question, with what somebody typed in it', async () => {
  const api = stubExpiring([answer([batch('Milk', 0)]), answer([batch('Eggs', 0, { id: 9 })])])
  const user = renderApp(PAGE)

  await press(user, 'Use, Milk, 1 pack, Today')
  await user.click((await question()).getByRole('button', { name: 'Another amount' }))
  const field = (await question()).getByRole('textbox')
  await user.clear(field)
  await user.type(field, '0.3')
  comeBack()
  await waitFor(() => expect(loads(api)).toBe(2))
  await new Promise((resolve) => setTimeout(resolve, 500))

  expect(field).toHaveValue('0.3')
  expect(field).toHaveFocus()
  expect(screen.getByText('Milk', { selector: 'span' })).toBeInTheDocument()

  // Somebody else used it in the meantime, so what was pressed is gone.
  await user.click((await question()).getByRole('button', { name: 'Cancel' }))
  await waitFor(async () => expect((await rows())[0]).toMatch(/^Eggs/))
  await waitFor(async () => expect((await status()).parentElement).toHaveFocus())
})

test('a row opens its product, and going back finds the same one of two', async () => {
  stubExpiring([answer([batch('Milk', 0, { id: 5 }), batch('Milk', 3, { id: 6 })])])
  const user = renderApp(PAGE)

  await user.click(await screen.findByRole('link', { name: /^Milk In 3 days/ }))
  expect(await heading('Milk')).toBeVisible()
  act(() => goBack())

  expect(await screen.findByRole('link', { name: /^Milk In 3 days/ })).toHaveFocus()
})

test('has pages', async () => {
  const api = stubExpiring([answer([batch('Milk', 0)], { total: 101 })])
  const user = renderApp(PAGE)

  await press(user, 'Next')

  await waitFor(() => expect(api.calls.at(-1)!.url).toBe(`${API}/expiring?page=2`))
})

test('names the household for somebody in several', async () => {
  stubExpiring([answer([])], { 'GET /api/v1/households': { body: [home, cabin] } })
  renderApp(PAGE)

  expect(await screen.findByText('The flat')).toBeVisible()
})

test.each([404, 422])('a household that is not there: %i', async (code) => {
  stubExpiring([refused(code)])
  renderApp(PAGE)

  expect(await screen.findByRole('alert')).toHaveTextContent(
    'This household does not exist, or you are not in it.',
  )
})

test('shows nothing any more to somebody who was removed', async () => {
  stubExpiring([answer([batch('Milk', 0)], last('Eggs')), refused(404)])
  renderApp(PAGE)
  await screen.findByText('Today')

  comeBack()

  expect(await screen.findByRole('alert')).toHaveTextContent(/This household does not exist/)
  expect(screen.queryByText('Milk')).not.toBeInTheDocument()
  expect(screen.queryByText('Eggs')).not.toBeInTheDocument()
})

test('a later refresh leaves the focus where it is, also after a change', async () => {
  const api = stubExpiring([
    answer([batch('Milk', 0), batch('Eggs', 0, { id: 6 })]),
    answer([batch('Eggs', 0, { id: 6 })], last('Milk')),
    answer([batch('Ham', 0, { id: 7 })], last('Milk')),
  ])
  const user = renderApp(PAGE)
  await press(user, 'Use, Milk, 1 pack, Today')
  await user.click((await question()).getByRole('button', { name: /^One pack/ }))
  await waitFor(async () => expect((await status()).parentElement).toHaveFocus())

  act(() => (document.activeElement as HTMLElement).blur())
  comeBack()

  expect(await screen.findByText('Ham')).toBeVisible()
  expect(loads(api)).toBe(3)
  expect(document.body).toHaveFocus()
})

test('the undo waits for the change that it is about', async () => {
  let load!: () => void
  let first = true
  const api = stubExpiring([], {
    [LIST]: async () => {
      if (first) {
        first = false
        return answer([batch('Eggs', 0)], last('Milk'))
      }
      await new Promise<void>((resolve) => (load = resolve))
      return answer([], last('Eggs', { ...used, id: 21 }))
    },
    [`POST ${CHANGES}/21/undo`]: { body: undone },
  })
  const user = renderApp(PAGE)
  await press(user, 'Use, Eggs, 1 pack, Today')
  await user.click((await question()).getByRole('button', { name: /^One pack/ }))
  await waitFor(() => expect(load).toBeDefined())

  // Still the one of Milk.
  await press(user, 'Undo')
  expect(api.sent('POST', `${CHANGES}/20/undo`)).toEqual([])
  load()
  await waitFor(async () => expect(await status()).toHaveTextContent('Eggs Used 1 pack'))
  await press(user, 'Undo')

  await waitFor(() => expect(api.sent('POST', `${CHANGES}/21/undo`)).toHaveLength(1))
  expect(api.sent('POST', `${CHANGES}/20/undo`)).toEqual([])
})

test('the undo loads again after that failed', async () => {
  const api = stubExpiring([
    answer([batch('Eggs', 0)], last('Milk')),
    refused(500),
    answer([], last('Eggs')),
  ])
  const user = renderApp(PAGE)
  await press(user, 'Use, Eggs, 1 pack, Today')
  await user.click((await question()).getByRole('button', { name: /^One pack/ }))
  await screen.findByRole('alert')

  await press(user, 'Undo')

  await waitFor(async () => expect(await status()).toHaveTextContent('Eggs Used 1 pack'))
  expect(api.sent('POST', `${CHANGES}/20/undo`)).toEqual([])
})

test.each([
  ['button', /^Use, Milk/],
  ['link', /^Milk/],
])('at midnight a row keeps the focus in the other list: %s', async (role, name) => {
  stubExpiring([
    answer([batch('Milk', 0)]),
    answer([{ ...batch('Milk', 0), days_left: -1 }], { today: '2027-01-03' }),
  ])
  renderApp(PAGE)
  const before = await screen.findByRole(role, { name })
  act(() => before.focus())

  comeBack()

  expect(await screen.findByText('Expired yesterday')).toBeVisible()
  await waitFor(() => expect(screen.getByRole(role, { name })).toHaveFocus())
})

test('nothing moves while somebody scrolls', async () => {
  const api = stubExpiring([answer([batch('Milk', 0)]), answer([batch('Eggs', 0)])])
  renderApp(PAGE)
  await screen.findByText('Milk')

  fireEvent.scroll(document)
  comeBack()
  await waitFor(() => expect(loads(api)).toBe(2))
  await new Promise((resolve) => setTimeout(resolve, 600))
  expect(screen.getByText('Milk')).toBeVisible()

  expect(await screen.findByText('Eggs', {}, { timeout: 2000 })).toBeVisible()
})

test('a finger on a row that is gone holds nothing up', async () => {
  stubExpiring([
    answer([batch('Milk', 0), batch('Eggs', 0, { id: 6 })]),
    answer([batch('Eggs', 0, { id: 6 })], last('Milk')),
    answer([batch('Ham', 0, { id: 7 })], last('Milk')),
  ])
  const user = renderApp(PAGE)
  await press(user, 'Use, Milk, 1 pack, Today')
  const row = screen.getByText('Milk', { selector: 'span' })
  touch(row)
  await user.click((await question()).getByRole('button', { name: /^One pack/ }))
  await waitFor(() => expect(row).not.toBeInTheDocument())

  // Its end goes to the row, and never reaches the page.
  letGo(row)
  comeBack()

  expect(await screen.findByText('Ham', {}, { timeout: 3000 })).toBeVisible()
})

test('coming back does not hold up what somebody waits for', async () => {
  const lists: ((value: Answer) => void)[] = []
  let first = true
  stubExpiring([], {
    [LIST]: () => {
      if (first) {
        first = false
        return answer([batch('Milk', 0)])
      }
      return new Promise<Answer>((resolve) => lists.push(resolve))
    },
  })
  const user = renderApp(PAGE)
  await press(user, 'Use, Milk, 1 pack, Today')
  await user.click((await question()).getByRole('button', { name: /^One pack/ }))
  await waitFor(() => expect(lists).toHaveLength(1))
  comeBack()
  await waitFor(() => expect(lists).toHaveLength(2))

  touch(document.body)
  lists[1](answer([], last('Milk')))

  expect(await screen.findByText('Nothing expires soon', {}, { timeout: 500 })).toBeVisible()
  letGo(document.body)
})

test('a row that comes back later does not take the focus', async () => {
  stubExpiring([
    answer([batch('Milk', 0)]),
    answer([], last('Milk')),
    answer([batch('Milk', 0)], last('Milk', undone)),
  ])
  const user = renderApp(PAGE)
  await press(user, 'Use, Milk, 1 pack, Today')
  await user.click((await question()).getByRole('button', { name: /^One pack/ }))
  await waitFor(async () => expect((await status()).parentElement).toHaveFocus())
  act(() => (document.activeElement as HTMLElement).blur())

  // Somebody else took it back.
  comeBack()

  const milk = { name: /^Use, Milk/ }
  expect(await screen.findByRole('button', milk, { timeout: 2000 })).toBeVisible()
  expect(document.body).toHaveFocus()
})

test('a refresh during an undo does not make the old packs look new', async () => {
  let undo!: () => void
  const lists: ((value: Answer) => void)[] = []
  let first = true
  const api = stubExpiring([], {
    [LIST]: () => {
      if (first) {
        first = false
        return answer([batch('Eggs', 0)], last('Milk'))
      }
      return new Promise<Answer>((resolve) => lists.push(resolve))
    },
    [`POST ${CHANGES}/20/undo`]: async () => {
      await new Promise<void>((resolve) => (undo = resolve))
      return { body: undone }
    },
  })
  const user = renderApp(PAGE)
  await press(user, 'Undo')
  comeBack()
  await waitFor(() => expect(lists).toHaveLength(1))
  lists[0](answer([batch('Ham', 0)], last('Milk')))
  await screen.findByText('Ham')
  undo()
  await waitFor(() => expect(lists).toHaveLength(2))

  await press(user, 'Use, Ham, 1 pack, Today')
  expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  lists[1](answer([batch('Ham', 0), batch('Milk', 0, { id: 8 })], last('Milk', undone)))

  await waitFor(async () => expect(await rows()).toHaveLength(2))
  await press(user, 'Use, Ham, 1 pack, Today')
  expect(await question()).toBeDefined()
  expect(api.sent('POST', `${CHANGES}/20/undo`)).toHaveLength(1)
})
