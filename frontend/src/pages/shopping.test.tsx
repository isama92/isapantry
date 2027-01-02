import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import i18n from '@/i18n/i18n'
import type { PantryItem, ShoppingItem } from '@/lib/types'
import {
  API,
  cabin,
  home,
  inPantry,
  milk,
  overview,
  pantry,
  press,
  question,
  refused,
} from '@/test/pantry'
import { goBack, heading, renderApp, stubApi } from '@/test/utils'

const LIST = `${API}/shopping-list`
const EVERY_MS = 15_000

const product = (id: number, name: string, more: Partial<ShoppingItem> = {}): ShoppingItem => ({
  product_id: id,
  thing_id: null,
  name,
  quantity: 3,
  needed: 3,
  is_asked: false,
  minimum: '4',
  in_house: '1.5',
  parts: ['0.5'],
  is_ticked: false,
  ...more,
})
const byHand = { needed: null, minimum: null, is_asked: true }
const thing = (id: number, name: string, more: Partial<ShoppingItem> = {}): ShoppingItem => ({
  ...product(id, name),
  product_id: null,
  thing_id: id,
  quantity: null,
  ...byHand,
  in_house: null,
  parts: [],
  ...more,
})
const answer = (items: ShoppingItem[], more: object = {}) => ({
  body: { items, total: items.length, page: 1, page_size: 100, ...more },
})
type Answer = { status?: number; body?: unknown }
type Reply = () => Answer | Promise<Answer>

/**
 * A backend whose list is `server.items`. Put something else in there to play the other phone. What
 * works changes the list, as it does in the real one.
 */
function stubList(items: ShoppingItem[], more: Record<string, Answer | Reply> = {}) {
  const server = { items }
  function apply(key: string, sent: unknown, answer: Answer) {
    const [method, path] = key.split(' ')
    const isIt = (item: ShoppingItem) =>
      path.endsWith(item.product_id ? `/products/${item.product_id}` : `/things/${item.thing_id}`)
    if (method === 'POST' && answer.status === 201) {
      const added = answer.body as ShoppingItem
      const same = (item: ShoppingItem) =>
        item.product_id === added.product_id && item.thing_id === added.thing_id
      server.items = [...server.items.filter((item) => !same(item)), added]
    }
    if (answer.status !== 204) return
    if (method === 'PATCH')
      server.items = server.items.map((item) =>
        isIt(item) ? { ...item, ...(sent as Partial<ShoppingItem>) } : item,
      )
    if (method === 'DELETE')
      server.items = server.items.flatMap((item) =>
        !isIt(item) ? [item] : item.needed ? [{ ...item, quantity: item.needed }] : [],
      )
  }
  const real = Object.entries(more).map(([key, answer]) => [
    key,
    key.startsWith('GET') || !key.includes(LIST)
      ? answer
      : async () => {
          const sent = api.calls.at(-1)!.body
          const given = typeof answer === 'function' ? await answer() : answer
          apply(key, sent, given)
          return given
        },
  ])
  const api: ReturnType<typeof stubApi> = stubApi({
    ...pantry(),
    [`GET ${LIST}`]: () => answer(server.items),
    [`GET ${API}/pantry`]: overview([]),
    ...Object.fromEntries(real),
  })
  const count = (method: string, path: string) =>
    api.calls.filter((call) => call.method === method && call.url.split('?')[0] === path).length
  return { ...api, server, loads: () => count('GET', LIST) }
}
/** Answers only when the test says so. */
function slow() {
  const waiting: ((answer: Answer | 'lost') => void)[] = []
  return {
    waiting,
    reply: () =>
      new Promise<Answer>((resolve, reject) => {
        waiting.push((one) => (one === 'lost' ? reject(new TypeError('lost')) : resolve(one)))
      }),
    /** And waits until the page has seen it. */
    answer: async (one: Answer | 'lost', nth = 0) => {
      await act(async () => {
        waiting[nth](one)
        await vi.advanceTimersByTimeAsync(0)
      })
    },
  }
}
const box = (name: RegExp | string) => screen.findByRole('checkbox', { name })
const names = () =>
  screen.getAllByRole('checkbox').map((one) => one.getAttribute('aria-labelledby'))
const inBasket = (one: HTMLElement) =>
  within(screen.getByRole('heading', { name: 'In the basket' }).closest('section')!)
    .queryAllByRole('checkbox')
    .includes(one)
const field = () => screen.findByRole('textbox', { name: 'Add something' })
const comeBack = () => fireEvent(document, new Event('visibilitychange'))
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))
/** Only the clock, because the rest of the page has to go on by itself. */
const fakeTime = () => {
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'],
    shouldAdvanceTime: true,
  })
  // This one has a clock of its own.
  vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
    const controller = new AbortController()
    setTimeout(() => controller.abort(new DOMException('Too late', 'TimeoutError')), ms)
    return controller.signal
  })
}

beforeEach(() => {
  Object.defineProperty(window, 'scrollY', { value: 0, configurable: true })
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

test('says what to buy, how much of it, and what there is', async () => {
  stubList([
    product(1, 'Milk'),
    product(2, 'Rice', { quantity: 1, in_house: '0.5' }),
    product(3, 'Cola', { ...byHand, quantity: null, in_house: null, parts: [] }),
    thing(4, 'Bin bags'),
    thing(5, 'Candles', { quantity: 10 }),
    thing(6, 'Foil', { quantity: 2, is_ticked: true }),
    product(7, 'Tea', { quantity: 2, is_ticked: true }),
  ])
  renderApp('/list')

  expect(await heading('Shopping list')).toBeVisible()
  await box(/Milk/)
  const texts = screen.getAllByRole('checkbox').map((one) => one.closest('li')!.textContent)
  expect(texts).toEqual([
    'Milk 3 packs You have 1 pack and one at 50%',
    'Rice 1 pack You have one pack at 50%',
    'Cola  You have none',
    'Bin bags  ',
    'Candles 10 ',
    'Foil  2',
    'Tea  2 packsAdd packs',
  ])
  expect(new Set(names()).size).toBe(7)
  expect(inBasket(await box(/Foil/))).toBe(true)
  expect(inBasket(await box(/Candles/))).toBe(false)
  expect(await box(/Foil/)).toBeChecked()
  expect(screen.queryByText('Nothing to buy')).not.toBeInTheDocument()
})

test('says it in Italian too', async () => {
  await i18n.changeLanguage('it')
  stubList([
    product(1, 'Latte', { in_house: '0.8', parts: ['0.8'] }),
    thing(2, 'Candele', { is_ticked: true }),
  ])
  renderApp('/list')

  expect(await heading('Lista della spesa')).toBeVisible()
  expect((await box(/Latte/)).closest('li')).toHaveTextContent(
    "Latte 3 confezioni Ne hai una confezione all'80%",
  )
  expect(screen.getByRole('heading', { name: 'Nel carrello' })).toBeVisible()
  expect(screen.getByRole('button', { name: 'Togli 1 cosa' })).toBeVisible()
  expect(screen.getByRole('link', { name: 'Lista' })).toHaveAttribute('aria-current', 'page')
})

test('an empty list says what it is for, and how things get on it', async () => {
  stubList([])
  renderApp('/list')

  expect(await screen.findByRole('heading', { name: 'Nothing to buy' })).toBeVisible()
  expect(
    screen.getByText('Add anything you need above, also things that are not food.'),
  ).toBeVisible()
  expect(screen.getByText(/comes on the list by itself when you have less/)).toBeVisible()
  expect(await field()).toBeVisible()
})

test('a list with only a basket says so', async () => {
  stubList([thing(1, 'Foil', { is_ticked: true })])
  renderApp('/list')

  expect(await screen.findByText('Everything is in the basket.')).toBeVisible()
  expect(screen.queryByText('Nothing to buy')).not.toBeInTheDocument()
})

test('a tick shows at once, and the row moves when the list is there again', async () => {
  const patch = slow()
  const api = stubList([product(1, 'Milk'), thing(2, 'Foil')], {
    [`PATCH ${LIST}/products/1`]: patch.reply,
  })
  const user = renderApp('/list')

  // Anywhere on the row.
  await user.click(await screen.findByText('You have 1 pack and one at 50%'))
  expect(await box(/Milk/)).toBeChecked()
  expect(screen.queryByRole('heading', { name: 'In the basket' })).not.toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'Add packs, Milk' })).toBeVisible()

  api.server.items = [thing(2, 'Foil'), product(1, 'Milk', { is_ticked: true })]
  act(() => patch.waiting[0]({ status: 204 }))
  await waitFor(async () => expect(inBasket(await box(/Milk/))).toBe(true))
  expect(api.sent('PATCH', `${LIST}/products/1`)).toEqual([{ is_ticked: true }])

  // And back again.
  await user.click(await box(/Milk/))
  expect(await box(/Milk/)).not.toBeChecked()
})

test('taps after each other on a slow connection end with the last one', async () => {
  fakeTime()
  const patch = slow()
  const api = stubList([thing(2, 'Foil')], { [`PATCH ${LIST}/things/2`]: patch.reply })
  renderApp('/list')
  const row = await box('Foil')

  fireEvent.click(row)
  fireEvent.click(row)
  fireEvent.click(row)
  fireEvent.click(row)
  expect(row).not.toBeChecked()
  expect(api.sent('PATCH', `${LIST}/things/2`)).toEqual([{ is_ticked: true }])

  // The answer to the first is old already.
  await patch.answer({ status: 204 })
  expect(row).not.toBeChecked()
  expect(api.sent('PATCH', `${LIST}/things/2`)).toEqual([{ is_ticked: true }, { is_ticked: false }])
  fireEvent.click(row)
  await patch.answer({ status: 204 }, 1)
  expect(row).toBeChecked()
  api.server.items = [thing(2, 'Foil', { is_ticked: true })]
  await patch.answer({ status: 204 }, 2)
  expect(await box('Foil')).toBeChecked()
  expect(api.sent('PATCH', `${LIST}/things/2`)).toHaveLength(3)
})

test('a list from before the answer never takes a tick back', async () => {
  fakeTime()
  const patch = slow()
  const lists = slow()
  let isSlow = false
  const items = [thing(2, 'Foil'), thing(3, 'Tape')]
  stubList([], {
    [`GET ${LIST}`]: () => (isSlow ? lists.reply() : answer(items)),
    [`PATCH ${LIST}/things/2`]: patch.reply,
  })
  renderApp('/list')
  await box('Foil')
  isSlow = true

  // Just before a refresh, so that the next one also comes before the tick gives up.
  await pass(EVERY_MS - 3000)
  // While it is being saved.
  fireEvent.click(await box('Foil'))
  await pass(3000)
  await lists.answer(answer(items))
  expect(await box('Foil')).toBeChecked()

  // And one that was asked for before the answer, and arrives after it.
  await pass(EVERY_MS)
  await patch.answer({ status: 204 })
  await lists.answer(answer(items), 1)
  expect(await box('Foil')).toBeChecked()

  // The one from after it counts, also when the other phone took the tick away.
  await lists.answer(answer([...items].reverse()), 2)
  expect(await box('Foil')).not.toBeChecked()
})

test('says that a tick is not saved yet, and when it failed', async () => {
  fakeTime()
  const patch = slow()
  const api = stubList([thing(2, 'Foil')], { [`PATCH ${LIST}/things/2`]: patch.reply })
  renderApp('/list')

  fireEvent.click(await box('Foil'))
  await pass(3900)
  expect(screen.queryByText('Not saved yet')).not.toBeInTheDocument()
  await pass(200)
  expect(screen.getByText('Not saved yet')).toBeVisible()
  expect(await box('Foil')).toBeChecked()

  await patch.answer('lost')
  expect(screen.getByRole('alert')).toHaveTextContent('Not saved. Tap to try again.')
  expect(screen.queryByText('Not saved yet')).not.toBeInTheDocument()
  expect(await box('Foil')).not.toBeChecked()
  expect(await box('Foil')).toHaveAccessibleDescription('Not saved. Tap to try again.')

  fireEvent.click(await box('Foil'))
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  // Only the answer got lost this time.
  api.server.items = [thing(2, 'Foil', { is_ticked: true })]
  await patch.answer({ status: 502 }, 1)
  await pass(0)
  expect(await box('Foil')).toBeChecked()
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
})

test('a tick that never gets an answer fails, and the next tap is sent', async () => {
  fakeTime()
  const patch = slow()
  const api = stubList([thing(2, 'Foil')], { [`PATCH ${LIST}/things/2`]: patch.reply })
  renderApp('/list')

  fireEvent.click(await box('Foil'))
  await pass(19_500)
  expect(screen.getByText('Not saved yet')).toBeVisible()
  await pass(1000)
  expect(screen.getByRole('alert')).toHaveTextContent('Not saved. Tap to try again.')
  expect(await box('Foil')).not.toBeChecked()

  fireEvent.click(await box('Foil'))
  expect(api.sent('PATCH', `${LIST}/things/2`)).toHaveLength(2)
  await patch.answer({ status: 204 }, 1)
  expect(await box('Foil')).toBeChecked()
})

test('a tick on something that is gone says so', async () => {
  const api = stubList([product(1, 'Milk'), thing(2, 'Foil')], {
    [`PATCH ${LIST}/products/1`]: refused(404),
  })
  const user = renderApp('/list')
  await box(/Milk/)
  api.server.items = [thing(2, 'Foil')]

  await user.click(await box(/Milk/))

  expect(await screen.findByText('Milk is no longer on the list.')).toBeVisible()
  await waitFor(() => expect(screen.queryByRole('checkbox', { name: /Milk/ })).toBeNull())
})

test('the focus goes on with the next row', async () => {
  const [bags, foil, tape] = [thing(1, 'Bags'), thing(2, 'Foil'), thing(3, 'Tape')]
  const ticked = { is_ticked: true }
  const api = stubList([bags, foil, tape], {
    [`PATCH ${LIST}/things/2`]: { status: 204 },
    [`PATCH ${LIST}/things/3`]: { status: 204 },
    [`PATCH ${LIST}/things/1`]: { status: 204 },
  })
  const user = renderApp('/list')

  async function tick(name: string, after: ShoppingItem[]) {
    const old = await box(name)
    api.server.items = after
    old.focus()
    await user.keyboard(' ')
    await waitFor(() => expect(old).not.toBeInTheDocument())
  }
  await tick('Foil', [bags, tape, { ...foil, ...ticked }])
  expect(await box('Tape')).toHaveFocus()
  // The one before it, after the last.
  await tick('Tape', [bags, { ...foil, ...ticked }, { ...tape, ...ticked }])
  expect(await box('Bags')).toHaveFocus()
  // Itself, when nothing is left.
  await tick(
    'Bags',
    [bags, foil, tape].map((item) => ({ ...item, ...ticked })),
  )
  expect(await box('Bags')).toHaveFocus()
})

test('a refresh moves the focus of nobody', async () => {
  const api = stubList([thing(1, 'Bags'), thing(2, 'Foil')])
  renderApp('/list')
  await box('Bags')
  api.server.items = [thing(2, 'Foil')]

  comeBack()

  await waitFor(() => expect(screen.queryByRole('checkbox', { name: 'Bags' })).toBeNull())
  expect(document.body).toHaveFocus()
})

test('shows what the other phone did, but not under a finger', async () => {
  fakeTime()
  const api = stubList([thing(1, 'Bags'), thing(2, 'Foil')])
  renderApp('/list')
  const row = await box('Foil')
  const clock = vi.spyOn(performance, 'now').mockReturnValue(0)
  const finger = { identifier: 1, target: row, clientX: 0, clientY: 0 }

  fireEvent.touchStart(row, { touches: [finger], changedTouches: [finger] })
  api.server.items = [thing(2, 'Foil'), thing(1, 'Bags', { is_ticked: true })]
  await pass(EVERY_MS + 5000)
  expect(screen.queryByRole('heading', { name: 'In the basket' })).not.toBeInTheDocument()

  fireEvent.touchEnd(row, { touches: [], changedTouches: [finger] })
  clock.mockReturnValue(5000)
  await pass(1000)
  expect(inBasket(await box('Bags'))).toBe(true)
})

test('asks again every 15 seconds, but not while nobody looks', async () => {
  fakeTime()
  const api = stubList([thing(1, 'Bags')])
  renderApp('/list')
  await box('Bags')
  const before = api.loads()

  await pass(EVERY_MS)
  await pass(EVERY_MS)
  expect(api.loads()).toBe(before + 2)
  const hidden = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
  await pass(EVERY_MS * 10)
  expect(api.loads()).toBe(before + 2)
  hidden.mockReturnValue('visible')
  comeBack()
  await pass(0)
  expect(api.loads()).toBe(before + 3)
})

test('waits for a slow answer, and gives up on one that is lost', async () => {
  fakeTime()
  const lists = slow()
  let isSlow = false
  const api = stubList([], {
    [`GET ${LIST}`]: () => (isSlow ? lists.reply() : answer([thing(1, 'Bags')])),
  })
  renderApp('/list')
  await box('Bags')
  isSlow = true
  const before = api.loads()

  for (let n = 0; n < 3; n += 1) await pass(EVERY_MS)
  expect(api.loads()).toBe(before + 1)
  await lists.answer(answer([thing(2, 'Foil')]))
  expect(await box('Foil')).toBeVisible()

  for (let n = 0; n < 5; n += 1) await pass(EVERY_MS)
  expect(api.loads()).toBe(before + 2)
  await pass(EVERY_MS)
  expect(api.loads()).toBe(before + 3)
})

test('a refresh that fails leaves the list alone', async () => {
  fakeTime()
  let fails = false
  const api = stubList([], {
    [`GET ${LIST}`]: () => (fails ? { status: 502 } : answer([thing(1, 'Bags')])),
  })
  renderApp('/list')
  await box('Bags')
  fails = true
  const before = api.loads()

  await pass(EVERY_MS)
  expect(api.loads()).toBe(before + 1)
  expect(await box('Bags')).toBeVisible()
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
})

test('shows nothing any more to somebody who left the household', async () => {
  let isOut = false
  stubList([], {
    [`GET ${LIST}`]: () => (isOut ? refused(404) : answer([thing(1, 'Bags')])),
  })
  renderApp('/list')
  await box('Bags')
  isOut = true
  comeBack()

  expect(await screen.findByRole('alert')).toBeVisible()
  expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
})

test('says that the list does not load', async () => {
  stubList([], { [`GET ${LIST}`]: { status: 502 } })
  renderApp('/list')

  expect(await screen.findByRole('alert')).toHaveTextContent('Something went wrong')
})

test('a long list has pages, and one that does not load says so', async () => {
  const pages = (page: string | null) =>
    answer([thing(Number(page), `Thing ${page}`, { is_ticked: page === '2' })], {
      total: 250,
      page: Number(page),
    })
  const api: ReturnType<typeof stubList> = stubList([], {
    [`GET ${LIST}`]: () => {
      const page = new URL(api.calls.at(-1)!.url, 'http://x').searchParams.get('page')
      return page === '3' ? { status: 502 } : pages(page)
    },
  })
  const user = renderApp('/list')

  await press(user, 'Next')
  expect(await box('Thing 2')).toBeVisible()
  // On the first page there is more to buy.
  expect(screen.queryByText('Everything is in the basket.')).not.toBeInTheDocument()
  await press(user, 'Next')
  expect(await screen.findByRole('alert')).toBeVisible()
})

test('adds one thing after the other', async () => {
  const api = stubList([], { [`POST ${LIST}`]: { status: 201, body: thing(2, 'Candles') } })
  const user = renderApp('/list')
  const input = await field()

  // Nothing typed is nothing to add.
  await user.type(input, '  {Enter}')
  await user.clear(input)
  await user.type(input, ' Candles {Enter}')
  expect(input).toHaveValue('')
  expect(input).toHaveFocus()
  expect(await screen.findByText('is on the list')).toHaveTextContent('Candles is on the list')
  await user.type(input, 'Foil')
  await press(user, 'Add')

  expect(input).toHaveValue('')
  expect(input).toHaveFocus()
  expect(api.sent('POST', LIST)).toEqual([{ name: 'Candles' }, { name: 'Foil' }])
})

const suggested = (...items: Partial<PantryItem>[]) => ({
  [`GET ${API}/pantry`]: overview(items.map((item) => ({ ...inPantry, ...item }))),
})
const suggestions = async () =>
  within(await screen.findByRole('list', { name: 'What to add' }))
    .getAllByRole('button')
    .map((one) => one.textContent)

test('suggests products while somebody types, and the words as they are', async () => {
  const api = stubList([product(2, 'Oat milk'), thing(9, 'Mil')], {
    ...suggested(
      { id: 1, name: 'Chocolate milk', quantity: null },
      { id: 2, name: 'Oat milk' },
      { id: 3, name: 'Mílk', quantity: '2.5', parts: ['0.5'] },
      { id: 4, name: 'Milkshake', is_archived: true },
    ),
    [`POST ${LIST}`]: { status: 201, body: product(3, 'Mílk', { ...byHand, quantity: null }) },
  })
  const user = renderApp('/list')
  const input = await field()
  await box(/Oat/)

  await user.type(input, 'MIL')
  // What starts with it goes first, and the list makes room.
  await waitFor(async () =>
    expect(await suggestions()).toEqual([
      'Mílk You have 2 packs and one at 50%',
      'Chocolate milk You have none',
      'Oat milk On the list',
      '“MIL” On the list',
    ]),
  )
  expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
  // The name of a product is that product, so it is there once.
  await user.type(input, 'k')
  expect(await suggestions()).toHaveLength(3)
  await user.type(input, 'x')
  expect(await suggestions()).toEqual(['“MILkx” Just these words'])
  await user.keyboard('{Escape}')
  expect(input).toHaveValue('')
  expect(await box(/Oat/)).toBeVisible()

  await user.type(input, 'mil')
  await user.click(await screen.findByRole('button', { name: /Mílk/ }))
  expect(input).toHaveFocus()
  expect(api.sent('POST', LIST)).toEqual([{ product_id: 3 }])
  const asked = api.calls.filter(({ url }) => url.startsWith(`${API}/pantry?`))
  expect(asked[0].url).toContain('stock=any')
})

test('something that is on the list already only shows its line', async () => {
  const api = stubList([product(2, 'Oat milk')], {
    ...suggested({ id: 2, name: 'Oat milk' }),
    [`POST ${LIST}`]: { status: 201, body: product(2, 'Oat milk') },
    [`PATCH ${LIST}/products/2`]: { status: 204 },
    [`DELETE ${LIST}/products/2`]: { status: 204 },
  })
  const user = renderApp('/list')
  await user.type(await field(), 'oat')
  await user.click(await screen.findByRole('button', { name: /On the list/ }))

  const line = (await screen.findByText('is on the list')).parentElement!.parentElement!
  expect(line).toHaveTextContent('Oat milk is on the list3 packsYou always want at least 4 packs.')
  // Without an amount, so the one that is there stays.
  expect(api.sent('POST', LIST)).toEqual([{ product_id: 2 }])
  expect(screen.getAllByRole('checkbox')).toHaveLength(1)

  // Less than the minimum needs is not possible, and neither is taking it off.
  expect(screen.getByRole('button', { name: 'One pack less' })).toHaveAttribute(
    'aria-disabled',
    'true',
  )
  await press(user, 'One pack less')
  expect(screen.queryByRole('button', { name: 'Take off the list' })).not.toBeInTheDocument()
  await press(user, 'One pack more')
  expect(within(line).getByText('4 packs')).toBeVisible()
  await press(user, 'One pack less')
  await waitFor(() => expect(api.sent('DELETE', `${LIST}/products/2`)).toHaveLength(1))
  expect(api.sent('PATCH', `${LIST}/products/2`)).toEqual([{ quantity: 4 }])
})

test('the last one in the line takes it off the list, and looks like that', async () => {
  const api = stubList([], {
    [`POST ${LIST}`]: { status: 201, body: thing(2, 'Candles') },
    [`PATCH ${LIST}/things/2`]: { status: 204 },
    [`DELETE ${LIST}/things/2`]: { status: 204 },
  })
  const user = renderApp('/list')
  await user.type(await field(), 'Candles{Enter}')

  await press(user, 'One more')
  await press(user, 'One more')
  await press(user, 'One less')
  expect(screen.queryByRole('button', { name: 'One less' })).not.toBeInTheDocument()
  await press(user, 'Take off the list')

  expect(screen.getByText('is off the list')).toBeVisible()
  expect(await field()).toHaveFocus()
  expect(screen.queryByRole('button', { name: 'One more' })).not.toBeInTheDocument()
  await waitFor(() => expect(api.sent('DELETE', `${LIST}/things/2`)).toHaveLength(1))
})

test('an amount that is not saved goes back', async () => {
  let status = 502
  const api = stubList([], {
    [`POST ${LIST}`]: { status: 201, body: thing(2, 'Candles', { quantity: 5 }) },
    [`PATCH ${LIST}/things/2`]: () => (status === 404 ? refused(404) : { status }),
  })
  const user = renderApp('/list')
  await user.type(await field(), 'Candles{Enter}')

  await press(user, 'One more')
  expect(await screen.findByRole('alert')).toHaveTextContent('Something went wrong')
  // In the line and in the row.
  await waitFor(() => expect(screen.getAllByText('5')).toHaveLength(2))

  status = 404
  api.server.items = []
  await press(user, 'One more')
  expect(await screen.findByText('Candles is no longer on the list.')).toBeVisible()
  expect(screen.getByText('is off the list')).toBeVisible()
})

test('the line follows what the pencil and the other phone do', async () => {
  const api = stubList([], {
    [`POST ${LIST}`]: () => {
      api.server.items = [thing(2, 'Candles')]
      return { status: 201, body: thing(2, 'Candles') }
    },
    [`PATCH ${LIST}/things/2`]: { status: 204 },
  })
  const user = renderApp('/list')
  await user.type(await field(), 'Candles{Enter}')
  await box(/Candles/)

  api.server.items = [thing(2, 'Candles', { quantity: 10 })]
  comeBack()
  await waitFor(() => expect(screen.getAllByText('10')).toHaveLength(2))
  await press(user, 'One more')
  await waitFor(() => expect(api.sent('PATCH', `${LIST}/things/2`)).toEqual([{ quantity: 11 }]))

  api.server.items = []
  comeBack()
  expect(await screen.findByText('is off the list')).toBeVisible()
})

test('a second press that fails leaves what the first one saved', async () => {
  const patch = slow()
  const lists = slow()
  let isSlow = false
  const candles = thing(2, 'Candles', { quantity: 3 })
  const api = stubList([], {
    [`GET ${LIST}`]: () => (isSlow ? lists.reply() : answer([candles])),
    [`POST ${LIST}`]: { status: 201, body: candles },
    [`PATCH ${LIST}/things/2`]: patch.reply,
  })
  const user = renderApp('/list')
  await user.type(await field(), 'Candles{Enter}')
  await press(user, 'One more')
  await press(user, 'One more')
  act(() => patch.waiting[0]({ status: 204 }))
  await waitFor(() => expect(patch.waiting).toHaveLength(2))
  // No new list yet, so the line has to know this by itself.
  isSlow = true
  act(() => patch.waiting[1]('lost'))

  expect(await screen.findByRole('alert')).toBeVisible()
  await press(user, 'One more')
  expect(api.sent('PATCH', `${LIST}/things/2`).at(-1)).toEqual({ quantity: 5 })
})

test('says what could not be added, and keeps the words', async () => {
  const post = slow()
  const api = stubList([], { [`POST ${LIST}`]: post.reply })
  const user = renderApp('/list')
  const input = await field()
  await user.type(input, 'Candles{Enter}')
  expect(screen.getByText('Saving…')).toBeVisible()
  await user.type(input, 'Foil{Enter}')
  await user.type(input, 'Ta')

  act(() => post.waiting[0]('lost'))
  expect(await screen.findByText('Could not add Candles.')).toBeVisible()
  // Not in place of what somebody is typing.
  expect(input).toHaveValue('Ta')
  act(() => post.waiting[1]({ status: 201, body: thing(3, 'Foil') }))
  expect(await screen.findByText('is on the list')).toHaveTextContent('Foil')
  expect(screen.getByRole('alert')).toBeVisible()

  await user.type(input, 'pe{Enter}')
  // Somebody who types on may not have seen it.
  expect(screen.getByText('Could not add Candles.')).toBeVisible()
  act(() => post.waiting[2](refused(409)))
  expect(await screen.findByText('The list is full. Take something off first.')).toBeVisible()
  expect(input).toHaveValue('Tape')

  await press(user, 'Try again, Candles')
  expect(input).toHaveValue('Tape')
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  expect(api.sent('POST', LIST).at(-1)).toEqual({ name: 'Candles' })
})

test('the line is about the newest, also when an older answer comes later', async () => {
  const post = slow()
  stubList([], { [`POST ${LIST}`]: post.reply })
  const user = renderApp('/list')
  await user.type(await field(), 'Candles{Enter}')
  await user.type(await field(), 'Foil{Enter}')

  act(() => post.waiting[1]({ status: 201, body: thing(3, 'Foil') }))
  expect(await screen.findByText('is on the list')).toHaveTextContent('Foil')
  act(() => post.waiting[0]({ status: 201, body: thing(2, 'Candles') }))
  await act(async () => {})
  expect(screen.getByText('is on the list')).toHaveTextContent('Foil')
})

test('a product that somebody just archived', async () => {
  stubList([], {
    ...suggested({ id: 1, name: 'Milk' }),
    [`POST ${LIST}`]: refused(409),
  })
  const user = renderApp('/list')
  await user.type(await field(), 'mi')
  await user.click(await screen.findByRole('button', { name: /^Milk/ }))

  expect(await screen.findByText('Milk is archived. Bring it back first.')).toBeVisible()
})

test('changes how many of something, or takes it off', async () => {
  const api = stubList([thing(2, 'Candles'), thing(3, 'Foil', { quantity: 2 })], {
    [`PATCH ${LIST}/things/2`]: { status: 204 },
    [`DELETE ${LIST}/things/2`]: { status: 204 },
  })
  const user = renderApp('/list')

  await press(user, 'Change, Candles')
  const asked = await question()
  const input = asked.getByRole('textbox', { name: 'How many' })
  await user.type(input, '0')
  await user.click(asked.getByRole('button', { name: 'Save' }))
  expect(asked.getByRole('alert')).toHaveTextContent('Enter a whole number from 1 to 999')
  expect(input).toHaveFocus()
  await user.clear(input)
  await user.click(asked.getByRole('button', { name: 'One more' }))
  await user.click(asked.getByRole('button', { name: 'One more' }))
  // Here another button takes it off.
  await user.click(asked.getByRole('button', { name: 'One less' }))
  expect(asked.getByRole('button', { name: 'One less' })).toHaveAttribute('aria-disabled', 'true')
  await user.click(asked.getByRole('button', { name: 'Save' }))
  await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
  expect(screen.getByRole('button', { name: 'Change, Candles' })).toHaveFocus()

  await press(user, 'Change, Candles')
  await user.clear((await question()).getByRole('textbox', { name: 'How many' }))
  await user.click((await question()).getByRole('button', { name: 'Save' }))
  await waitFor(() =>
    expect(api.sent('PATCH', `${LIST}/things/2`)).toEqual([{ quantity: 1 }, { quantity: null }]),
  )

  await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
  await press(user, 'Change, Candles')
  api.server.items = [thing(3, 'Foil', { quantity: 2 })]
  await user.click((await question()).getByRole('button', { name: 'Take off the list' }))
  await waitFor(() => expect(screen.queryByRole('checkbox', { name: /Candles/ })).toBeNull())
  expect(api.sent('DELETE', `${LIST}/things/2`)).toHaveLength(1)
  expect(await box(/Foil/)).toHaveFocus()
})

test('a product below its minimum says why, and where to change that', async () => {
  const api = stubList([product(1, 'Milk', { quantity: 6, is_asked: true })], {
    [`DELETE ${LIST}/products/1`]: { status: 204 },
  })
  const user = renderApp('/list')

  await press(user, 'Change, Milk')
  const asked = await question()
  expect(asked.getByText('You always want at least 4 packs.')).toBeVisible()
  expect(asked.queryByRole('button', { name: 'Take off the list' })).not.toBeInTheDocument()
  const input = asked.getByRole('textbox', { name: 'How many packs' })
  await user.clear(input)
  await user.type(input, '2{Enter}')
  expect(asked.getByRole('alert')).toHaveTextContent('To have enough, buy at least 3 packs.')
  // More starts at what it takes.
  await user.clear(input)
  await user.click(asked.getByRole('button', { name: 'One pack more' }))
  expect(input).toHaveValue('3')
  // And empty is the same.
  await user.clear(input)
  await user.type(input, '{Enter}')
  await waitFor(() => expect(api.sent('DELETE', `${LIST}/products/1`)).toHaveLength(1))

  await press(user, 'Change, Milk')
  await user.click((await question()).getByRole('link', { name: 'Change the minimum' }))
  expect(await heading('Edit product')).toBeVisible()
  act(() => goBack())
  expect(await heading('Shopping list')).toBeVisible()
})

test('a change that does not work', async () => {
  const patch = slow()
  const api = stubList([thing(2, 'Candles')], { [`PATCH ${LIST}/things/2`]: patch.reply })
  const user = renderApp('/list')

  await press(user, 'Change, Candles')
  await press(user, 'Save')
  // Once, and the question stays until there is an answer.
  await press(user, 'Save')
  await user.keyboard('{Escape}')
  expect(api.sent('PATCH', `${LIST}/things/2`)).toHaveLength(1)
  act(() => patch.waiting[0]({ status: 502 }))
  expect(await screen.findByRole('alert')).toHaveTextContent('Something went wrong')

  api.server.items = []
  await press(user, 'Save')
  act(() => patch.waiting[1](refused(404)))
  expect(await screen.findByText('Candles is no longer on the list.')).toBeVisible()
  expect(await screen.findByText('Nothing to buy')).toBeVisible()

  api.server.items = [thing(2, 'Candles')]
  comeBack()
  await press(user, 'Change, Candles')
  await press(user, 'Cancel')
  expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
})

test('clears what is in the basket and is no product', async () => {
  const ticked = { is_ticked: true }
  const things = Array.from({ length: 10 }, (_, n) => thing(n + 1, `Thing ${n + 1}`, ticked))
  let status = 502
  const api = stubList([product(1, 'Milk', ticked), ...things], {
    [`POST ${LIST}/clear`]: () => ({ status }),
  })
  const user = renderApp('/list')

  await press(user, 'Clear 10 things')
  const asked = await question()
  expect(asked.getByText('Take 10 things off the list?')).toBeVisible()
  expect(asked.getByText(/^Thing 1, .*Thing 8 and 2 more\. Products stay until/)).toBeVisible()
  await user.click(asked.getByRole('button', { name: 'Clear 10 things' }))
  expect(await screen.findByRole('alert')).toBeVisible()

  status = 204
  api.server.items = [product(1, 'Milk', ticked)]
  await press(user, 'Clear 10 things')
  await user.click((await question()).getByRole('button', { name: 'Clear 10 things' }))
  await waitFor(() => expect(screen.queryByRole('button', { name: /^Clear/ })).toBeNull())
  expect(api.sent('POST', `${LIST}/clear`)[1]).toEqual({
    thing_ids: things.map((one) => one.thing_id),
  })
  expect(await box(/Milk/)).toBeVisible()
})

test('"Add packs" knows how many, and comes back to the list', async () => {
  const api = stubList([product(1, 'Milk', { is_ticked: true })], {
    [`GET ${API}/products/1`]: { body: milk },
  })
  const user = renderApp('/list')

  await user.click(await screen.findByRole('link', { name: 'Add packs, Milk' }))
  expect(await screen.findByRole('textbox', { name: 'How many packs' })).toHaveValue('3')
  api.server.items = []
  await press(user, 'Add')

  expect(await heading('Shopping list')).toBeVisible()
  expect(await screen.findByText('Nothing to buy')).toBeVisible()
  expect(api.sent('POST', `${API}/batches`)).toMatchObject([{ product_id: 1, quantity: '3' }])
})

test('"Add packs" starts at one when nobody said how many', async () => {
  stubList([product(1, 'Milk', { ...byHand, quantity: null, is_ticked: true })])
  const user = renderApp('/list')

  await user.click(await screen.findByRole('link', { name: 'Add packs, Milk' }))

  expect(await screen.findByRole('textbox', { name: 'How many packs' })).toHaveValue('1')
})

test('another household has another list', async () => {
  const api = stubList([thing(2, 'Candles')], {
    'GET /api/v1/households': { body: [home, cabin] },
    'PUT /api/v1/households/8/current': { status: 204 },
    'GET /api/v1/households/8/shopping-list': answer([thing(3, 'Firewood')]),
  })
  const user = renderApp('/list')
  await box('Candles')

  await user.selectOptions(screen.getByRole('combobox'), 'The cabin')

  expect(await box('Firewood')).toBeVisible()
  expect(screen.queryByRole('checkbox', { name: 'Candles' })).not.toBeInTheDocument()
  expect(api.calls.some(({ url }) => url.startsWith('/api/v1/households/8/shopping-list'))).toBe(
    true,
  )
})
