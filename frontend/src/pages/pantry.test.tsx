import { act, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, expect, test, vi } from 'vitest'
import type { PantryItem } from '@/lib/types'
import { API, fridge, home, inPantry, overview, pantry, refused, rows } from '@/test/pantry'
import { goBack, heading, member as me, renderApp, signedInAs, stubApi } from '@/test/utils'

const LIST = `GET ${API}/pantry`
const item = (name: string, more: Partial<PantryItem> = {}): PantryItem => ({
  ...inPantry,
  id: 1,
  name,
  first_expires_on: null,
  ...more,
})
const notThere = {
  quantity: null,
  parts: [],
  locations: [],
  has_no_location: false,
}
const cellar = { id: 2, name: 'Cellar' }

type Answer = ReturnType<typeof overview>

/** A backend that answers with what `find` makes of the query. */
function stubPantry(find: (query: URLSearchParams) => Answer | Promise<Answer>, more: object = {}) {
  const api = stubApi({
    ...pantry(),
    [LIST]: () => find(new URLSearchParams(api.calls.at(-1)!.url.split('?')[1])),
    ...more,
  })
  return {
    ...api,
    /** The queries that the overview asked for. */
    asked: () =>
      api.calls
        .filter(({ url }) => url.startsWith(`${API}/pantry?`))
        .map(({ url }) => url.split('?')[1]),
  }
}

/** An answer that waits until the test lets it go. */
function later<T>() {
  let answer!: (value: T) => void
  const promise = new Promise<T>((resolve) => (answer = resolve))
  return { promise, answer }
}

const filter = () => screen.findByRole('combobox', { name: 'Show' })
const search = () => screen.findByRole('searchbox', { name: 'Search products' })

beforeEach(() => {
  Object.defineProperty(window, 'scrollY', { value: 0, configurable: true })
})

test('says for each product how much there is, where, and until when', async () => {
  stubPantry(() =>
    overview([
      item('Apples', { quantity: '1', locations: [], has_no_location: true }),
      item('Eggs', { quantity: '0.5', parts: ['0.5'], first_expires_on: '2027-01-02' }),
      item('Milk', {
        quantity: '2.75',
        parts: ['0.5', '0.25'],
        locations: [fridge, cellar],
        has_no_location: true,
        first_expires_on: '2027-01-01',
      }),
      item('Oat drink', { is_archived: true, first_expires_on: '2028-02-03' }),
    ]),
  )
  renderApp('/')

  expect(await rows()).toEqual([
    'Apples 1 pack No location ',
    'Eggs One pack at 50% Fridge Expires today',
    'Milk 2 packs, one at 50%, one at 25% Fridge, Cellar, and without a location Expired 1 Jan',
    'Oat drink 3 packs Fridge (archived) Expires 3 Feb 2028',
  ])
  expect(screen.getByRole('link', { name: /^Milk/ })).toHaveAttribute(
    'href',
    '/pantry/7/products/1',
  )
  // Not only the colour.
  expect(screen.getByText('Expired 1 Jan').querySelector('svg')).toBeInTheDocument()
  expect(screen.getByText('Expires today').querySelector('svg')).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: /not in the house/ })).not.toBeInTheDocument()
  expect(screen.queryByRole('link', { name: /archived product/ })).not.toBeInTheDocument()
})

test('a location shows what is in it, and where the rest is', async () => {
  const api = stubPantry((query) =>
    query.get('location') === '1'
      ? overview(
          [
            item('Butter', { locations: [fridge, cellar] }),
            item('Eggs', {}),
            item('Milk', { has_no_location: true }),
            item('Wine', { locations: [fridge, cellar], has_no_location: true }),
          ],
          { in_total: 9, out_total: 2, archived_total: 1 },
        )
      : overview([item('Bread')]),
  )
  const user = renderApp('/')

  await user.selectOptions(await filter(), 'Fridge')

  expect(await screen.findByRole('heading', { name: 'Fridge' })).toBeVisible()
  expect(screen.getByText('Amounts and dates are only of what is here.')).toBeVisible()
  expect(await rows()).toEqual([
    'Butter 3 packs Also in Cellar ',
    'Eggs 3 packs ',
    'Milk 3 packs Also without a location ',
    'Wine 3 packs Also in Cellar, and without a location ',
  ])
  expect(api.asked()).toEqual(['page=1', 'page=1&location=1'])
  // Nothing leads away from here unless somebody searches.
  expect(screen.queryByRole('button', { name: /Search everywhere|not in/ })).not.toBeInTheDocument()
  expect(screen.queryByRole('link', { name: /archived/ })).not.toBeInTheDocument()
})

test('the title stays with the rows until the next ones are there', async () => {
  const next = later<Answer>()
  stubPantry((query) => (query.has('location') ? next.promise : overview([item('Bread')])))
  const user = renderApp('/')

  await user.selectOptions(await filter(), 'Fridge')

  expect(await filter()).toHaveDisplayValue('Fridge')
  expect(await rows()).toEqual(['Bread 3 packs Fridge '])
  expect(screen.queryByRole('heading', { name: 'Fridge' })).not.toBeInTheDocument()
  await act(async () => next.answer(overview([item('Milk')])))
  expect(await rows()).toEqual(['Milk 3 packs '])
  expect(screen.getByRole('heading', { name: 'Fridge' })).toBeVisible()
})

test('packs without a location can be found', async () => {
  const api = stubPantry((query) =>
    overview([item(query.has('location') ? 'Apples' : 'Milk', { has_no_location: true })]),
  )
  const user = renderApp('/')

  await user.selectOptions(await filter(), 'No location')

  expect(await screen.findByRole('heading', { name: 'No location' })).toBeVisible()
  expect(await rows()).toEqual(['Apples 3 packs Also in Fridge '])
  expect(api.asked().at(-1)).toBe('page=1&location=none')
})

test('what is not in the house is there for who asks', async () => {
  const api = stubPantry((query) =>
    query.get('stock') === 'out'
      ? overview([item('Salt', notThere)], { in_total: 1, out_total: 1 })
      : overview([item('Milk')], { out_total: 1 }),
  )
  const user = renderApp('/')

  expect(await rows()).toEqual(['Milk 3 packs Fridge '])
  await user.click(screen.getByRole('button', { name: '1 not in the house' }))

  expect(await screen.findByRole('heading', { name: 'Not in the house' })).toBeVisible()
  expect(screen.getByText('Used up, or never bought.')).toBeVisible()
  expect(await rows()).toEqual(['Salt  '])
  expect(await filter()).toHaveDisplayValue('Not in the house')
  expect(api.asked().at(-1)).toBe('page=1&stock=out')
  await user.selectOptions(await filter(), 'Everywhere')
  await waitFor(async () => expect(await rows()).toEqual(['Milk 3 packs Fridge ']))
})

test('a search finds what is not in the house too', async () => {
  const api = stubPantry((query) =>
    query.has('search')
      ? overview([item('Milk'), item('Oat milk', notThere)], { in_total: 1, out_total: 1 })
      : overview([item('Milk')], { out_total: 1 }),
  )
  const user = renderApp('/')

  const field = await search()
  expect(field).toHaveAttribute('placeholder', 'Do we have…?')
  await user.type(field, 'milk{Enter}')

  // Which closes the keyboard of a phone.
  expect(field).not.toHaveFocus()
  await waitFor(async () =>
    expect(await rows()).toEqual(['Milk 3 packs Fridge ', 'Oat milk Not in the house ']),
  )
  // Once, after somebody stops typing.
  expect(api.asked()).toEqual(['page=1', 'page=1&search=milk&stock=any'])
  expect(screen.queryByRole('button', { name: /Search everywhere|not in/ })).not.toBeInTheDocument()
  expect(screen.queryByRole('link', { name: /^Add "/ })).not.toBeInTheDocument()
})

test.each(['Fridge', 'Not in the house'])(
  'a search in "%s" offers what is found elsewhere, and nothing new',
  async (chosen) => {
    const api = stubPantry((query) => {
      if (!query.has('search')) return overview([item('Eggs')])
      return query.get('stock') === 'any'
        ? overview([item('Milk', { locations: [cellar] })])
        : overview([], { in_total: 1 })
    })
    const user = renderApp('/')
    await user.selectOptions(await filter(), chosen)
    await screen.findByRole('heading', { name: chosen })

    await user.type(await search(), 'milk')

    expect(await screen.findByText('Not found here.')).toBeVisible()
    expect(screen.queryByRole('link', { name: /^Add "/ })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Search everywhere: 1 found' }))
    // The button goes away, and the focus would go with it.
    expect(screen.getByRole('group')).toHaveFocus()

    await waitFor(async () => expect(await rows()).toEqual(['Milk 3 packs Cellar ']))
    expect(await search()).toHaveValue('milk')
    expect(api.asked().at(-1)).toBe('page=1&search=milk&stock=any')
  },
)

test('a search counts all of what it finds everywhere, as that is what it leads to', async () => {
  stubPantry((query) =>
    query.has('search')
      ? overview([item('Milk')], { in_total: 2, out_total: 1 })
      : overview([item('Milk')]),
  )
  const user = renderApp('/')
  await user.selectOptions(await filter(), 'Fridge')

  await user.type(await search(), 'milk')

  expect(await screen.findByRole('button', { name: 'Search everywhere: 3 found' })).toBeVisible()
})

test('a search that only finds something archived leads to it', async () => {
  const api = stubPantry(
    (query) => (query.has('search') ? overview([], { archived_total: 1 }) : overview([item('A')])),
    { [`GET ${API}/products`]: overview([]) },
  )
  const user = renderApp('/')

  await user.type(await search(), 'mil')
  expect(await screen.findByText('No products found.')).toBeVisible()
  expect(screen.queryByRole('link', { name: /^Add "/ })).not.toBeInTheDocument()
  await user.click(screen.getByRole('link', { name: '1 archived product' }))

  expect(await heading('Archived products')).toBeVisible()
  // With the same search.
  expect(await search()).toHaveValue('mil')
  expect(api.sent('GET', `${API}/products?archived=true&page=1&search=mil`)).toHaveLength(1)
})

test('offers to add what is nowhere, and keeps the search for who comes back', async () => {
  const api = stubPantry((query) =>
    query.has('search') ? overview([]) : overview([item('Eggs')], { out_total: 1 }),
  )
  const user = renderApp('/')
  await user.type(await search(), ' oat milk ')

  await user.click(await screen.findByRole('link', { name: 'Add "oat milk"' }))
  expect(await heading('New product')).toBeVisible()
  expect(screen.getByLabelText('Name')).toHaveValue('oat milk')
  await user.click(screen.getByRole('button', { name: 'Cancel' }))

  expect(await search()).toHaveValue('oat milk')
  expect(await screen.findByText('No products found.')).toBeVisible()
  expect(api.asked().at(-1)).toBe('page=1&search=oat+milk&stock=any')
})

test('a new product opens its own page, because nothing of it is in the house', async () => {
  const api = stubPantry(() => overview([item('Milk')]), {
    [`POST ${API}/products`]: { status: 201, body: { id: 1 } },
  })
  const user = renderApp('/')

  await user.click(await screen.findByRole('link', { name: 'Add' }))
  const name = await screen.findByLabelText('Name')
  expect(name).toHaveValue('')
  expect(name).toHaveFocus()
  await user.type(name, 'Milk{Enter}')

  expect(await screen.findByText('Product added')).toBeVisible()
  expect(await heading('Milk')).toBeVisible()
  expect(api.sent('POST', `${API}/products`)).toEqual([{ name: 'Milk' }])
})

test('invites to add something to an empty pantry', async () => {
  stubPantry(() => overview([], { archived_total: 2 }))
  renderApp('/')

  expect(await screen.findByText('No products yet')).toBeVisible()
  expect(screen.getByRole('link', { name: 'Add a product' })).toHaveAttribute(
    'href',
    '/pantry/7/products/new',
  )
  expect(screen.getByRole('link', { name: '2 archived products' })).toBeVisible()
  expect(screen.queryByRole('searchbox')).not.toBeInTheDocument()
  expect(screen.queryByRole('combobox')).not.toBeInTheDocument()
})

test.each([
  ['Everywhere', 'There is nothing in the house.', { out_total: 3 }],
  ['Fridge', 'There is nothing here.', { in_total: 3 }],
  ['Not in the house', 'You have all of your products in the house.', { in_total: 3 }],
])('says what it means when "%s" is empty', async (chosen, text, totals) => {
  stubPantry(() => overview([], totals))
  const user = renderApp('/')

  await user.selectOptions(await filter(), chosen)

  expect(await screen.findByText(text)).toBeVisible()
  expect(screen.queryByText('No products yet')).not.toBeInTheDocument()
  expect(screen.queryByText('Amounts and dates are only of what is here.')).not.toBeInTheDocument()
})

test('clearing a search without results keeps the field and its focus', async () => {
  const again = later<Answer>()
  const answers = [overview([item('Milk')]), overview([]), again.promise]
  const api = stubPantry(() => answers.shift()!)
  const user = renderApp('/')

  const field = await search()
  await user.type(field, 'xyz')
  expect(await screen.findByText('No products found.')).toBeVisible()
  await user.clear(field)
  await waitFor(() => expect(api.asked()).toHaveLength(3))

  // While the whole list is on its way.
  expect(field).toHaveFocus()
  expect(screen.queryByText('No products yet')).not.toBeInTheDocument()
  await act(async () => again.answer(overview([item('Milk')])))
  expect(await rows()).toEqual(['Milk 3 packs Fridge '])
  expect(field).toHaveFocus()
})

test('goes to the top for other rows, but not for the first ones', async () => {
  const scroll = vi.spyOn(window, 'scrollTo')
  const api = stubPantry(() => overview([item('Milk')], { total: 101, in_total: 101 }))
  const user = renderApp('/')

  const field = await search()
  // The place of the test before this one.
  scroll.mockClear()
  await user.type(field, 'mil')
  expect(scroll).not.toHaveBeenCalled()
  await waitFor(() => expect(scroll).toHaveBeenCalledTimes(1))
  await user.click(await screen.findByRole('button', { name: 'Next' }))

  expect(await screen.findByText('Page 2 of 2')).toBeVisible()
  expect(scroll).toHaveBeenCalledTimes(2)
  expect(scroll).toHaveBeenLastCalledWith(0, 0)
  await waitFor(() => expect(api.asked().at(-1)).toBe('page=2&search=mil&stock=any'))
  // Another filter starts at its first page.
  await user.selectOptions(await filter(), 'Fridge')
  await waitFor(() => expect(api.asked().at(-1)).toBe('page=1&search=mil&location=1'))
})

test('goes back to the last page that is still there', async () => {
  const api = stubPantry((query) =>
    query.get('page') === '2'
      ? overview([], { total: 100, in_total: 100, page: 2 })
      : overview([item('Milk')], { total: 101, in_total: 101 }),
  )
  const user = renderApp('/')

  await user.click(await screen.findByRole('button', { name: 'Next' }))

  await waitFor(() => expect(api.asked()).toEqual(['page=1', 'page=2', 'page=1']))
  expect(await rows()).toEqual(['Milk 3 packs Fridge '])
})

test('going back from a product keeps the search, the filter, the page and the place', async () => {
  const scroll = vi.spyOn(window, 'scrollTo')
  const api = stubPantry(() =>
    overview([item('Bread', { id: 3 }), item('Milk')], { total: 101, in_total: 101 }),
  )
  const user = renderApp('/')
  await user.selectOptions(await filter(), 'Fridge')
  await user.type(await search(), 'm')
  await waitFor(() => expect(api.asked().at(-1)).toBe('page=1&search=m&location=1'))
  await user.click(await screen.findByRole('button', { name: 'Next' }))
  await waitFor(() => expect(api.asked().at(-1)).toBe('page=2&search=m&location=1'))
  const before = api.asked().length

  Object.defineProperty(window, 'scrollY', { value: 640, configurable: true })
  scroll.mockClear()
  await user.click(screen.getByRole('link', { name: /^Milk/ }))
  // The product itself starts at its top.
  await heading('Milk')
  expect(scroll.mock.calls).toEqual([[0, 0]])
  // To the form and back, which uses the history.
  await user.click(await screen.findByRole('link', { name: 'Edit product' }))
  await user.click(await screen.findByRole('button', { name: 'Cancel' }))
  await heading('Milk')
  await act(async () => goBack())

  expect(await search()).toHaveValue('m')
  expect(await filter()).toHaveDisplayValue('Fridge')
  expect(screen.getByText('Page 2 of 2')).toBeVisible()
  expect(api.asked().slice(before)).toEqual(['page=2&search=m&location=1'])
  expect(scroll).toHaveBeenLastCalledWith(0, 640)
  expect(screen.getByRole('link', { name: /^Milk/ })).toHaveFocus()
})

test('a location that somebody removed is no longer chosen', async () => {
  const lists = [[fridge]]
  const everything = later<Answer>()
  const answers = [overview([item('Milk')]), refused(404) as never, everything.promise]
  const api = stubPantry(() => answers.shift()!, {
    [`GET ${API}/locations`]: () => ({ body: lists.shift() ?? [] }),
  })
  const user = renderApp('/')

  await user.selectOptions(await filter(), 'Fridge')

  await waitFor(() => expect(api.asked()).toEqual(['page=1', 'page=1&location=1', 'page=1']))
  // It is not the household that is gone.
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  await act(async () => everything.answer(overview([item('Milk')])))
  expect(await filter()).toHaveDisplayValue('Everywhere')
  expect(await rows()).toEqual(['Milk 3 packs Fridge '])
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  expect(screen.queryByRole('option', { name: 'Fridge' })).not.toBeInTheDocument()
})

/** Somebody is back in "Fridge", and its name is not there yet. */
async function backInFridge() {
  const waiting = later<object>()
  const answers: (object | Promise<object>)[] = [{ body: [fridge] }, waiting.promise]
  const api = stubPantry(() => overview([item('Milk')]), {
    [`GET ${API}/locations`]: () => answers.shift()!,
  })
  const user = renderApp('/')
  await user.selectOptions(await filter(), 'Fridge')
  await screen.findByRole('heading', { name: 'Fridge' })
  await user.click(screen.getByRole('link', { name: /^Milk/ }))
  await heading('Milk')
  await act(async () => goBack())
  await waitFor(() => expect(api.asked()).toHaveLength(3))
  return waiting
}

test('never shows a location without its name, when the locations are late', async () => {
  const waiting = await backInFridge()

  expect(await screen.findByText('Loading…')).toBeVisible()
  expect(screen.queryByRole('link', { name: /^Milk/ })).not.toBeInTheDocument()

  await act(async () => waiting.answer({ body: [fridge] }))
  expect(await rows()).toEqual(['Milk 3 packs '])
  expect(screen.getByRole('heading', { name: 'Fridge' })).toBeVisible()
  expect(await filter()).toHaveDisplayValue('Fridge')
  expect(screen.getByRole('link', { name: /^Milk/ })).toHaveFocus()
})

test('never shows a location without its name, when the locations fail', async () => {
  const waiting = await backInFridge()

  await act(async () => waiting.answer({ status: 502 }))

  expect(await screen.findByRole('alert')).toHaveTextContent('Something went wrong')
  expect(screen.queryByRole('link', { name: /^Milk/ })).not.toBeInTheDocument()
})

test('a tap on the tab of this page starts over', async () => {
  const scroll = vi.spyOn(window, 'scrollTo')
  const api = stubPantry(() => overview([item('Milk')]))
  const user = renderApp('/')
  await user.selectOptions(await filter(), 'Fridge')
  await user.type(await search(), 'mil')
  await waitFor(() => expect(api.asked().at(-1)).toBe('page=1&search=mil&location=1'))
  scroll.mockClear()

  await user.click(screen.getByRole('link', { name: 'Pantry' }))

  await waitFor(() => expect(api.asked().at(-1)).toBe('page=1'))
  expect(await search()).toHaveValue('')
  expect(await filter()).toHaveDisplayValue('Everywhere')
  expect(scroll.mock.calls).toEqual([[0, 0]])
})

test('shows no rows to somebody who is no longer in the household', async () => {
  let out = false
  const answer = (body: object) => () => (out ? refused(404) : body)
  stubApi({
    ...pantry(),
    [LIST]: answer(overview([item('Milk')])),
    [`GET ${API}/locations`]: answer({ body: [fridge] }),
  })
  const user = renderApp('/')
  await filter()

  out = true
  await user.selectOptions(await filter(), 'Fridge')

  expect(await screen.findByRole('alert')).toHaveTextContent(/you are not in it/)
  expect(screen.queryByText('Milk')).not.toBeInTheDocument()
})

test.each([
  [404, /does not exist, or you are not in it/],
  [502, 'Something went wrong'],
])('explains a list that fails with %i', async (status, text) => {
  stubApi({ ...pantry(), [LIST]: { status } })
  renderApp('/')

  expect(await screen.findByRole('alert')).toHaveTextContent(text)
})

test('looks again when somebody comes back to the app, because it can be another day', async () => {
  let today = '2027-01-02'
  const milk = item('Milk', { first_expires_on: '2027-01-02' })
  stubPantry(() => overview([milk], { today }))
  renderApp('/')
  expect(await screen.findByText('Expires today')).toBeVisible()

  today = '2027-01-03'
  act(() => void document.dispatchEvent(new Event('visibilitychange')))

  expect(await screen.findByText('Expired 2 Jan')).toBeVisible()
})

test('is there in Italian', async () => {
  stubApi({
    ...pantry(),
    ...signedInAs({ ...me, language: 'it' }),
    'GET /api/v1/households': { body: [home] },
    [LIST]: overview([item('Latte', { quantity: '1.5', parts: ['0.5'] })]),
  })
  renderApp('/')

  const main = within(await screen.findByRole('main'))
  expect(await main.findByPlaceholderText("Ce l'abbiamo?")).toBeVisible()
  expect(await rows()).toEqual(['Latte 1 confezione e una al 50% Fridge '])
  expect(main.getByRole('option', { name: 'Non in casa' })).toBeInTheDocument()
})
