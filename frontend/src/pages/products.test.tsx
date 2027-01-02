import { act, screen, waitFor, within } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import type { Batch, MyHousehold, Product } from '@/lib/types'
import { heading, member as me, renderApp, signedInAs, stubApi } from '@/test/utils'

const LIST = 'GET /api/v1/households'
const HOME = '/api/v1/households/7/products'
const CABIN = '/api/v1/households/8/products'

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
  pack_size: null,
  minimum_stock: null,
  shelf_life_days: null,
  opened_shelf_life_days: null,
  is_archived: false,
}
const coffee: Product = {
  id: 2,
  name: 'Coffee',
  pack_size: { amount: '0.25', label: 'kg' },
  minimum_stock: '2.5',
  shelf_life_days: 365,
  opened_shelf_life_days: null,
  is_archived: false,
}
const page = (items: (Product & { in_stock?: boolean })[], more: object = {}) => ({
  body: { items, total: items.length, page: 1, page_size: 100, archived_total: 0, ...more },
})
const STOCK = 'GET /api/v1/households/7/batches'
const stock = (batches: Batch[] = []) => ({
  body: { today: '2027-01-02', suggested_expires_on: null, batches },
})
const pack: Batch = {
  id: 5,
  product_id: 1,
  quantity: '1',
  expires_on: null,
  location: null,
  opened_on: null,
  expires_on_if_opened: null,
}
const inOne = {
  ...signedInAs(me),
  [LIST]: { body: [home] },
  [`GET ${HOME}`]: page([milk]),
  [STOCK]: stock(),
}
const inTwo = {
  ...inOne,
  [LIST]: { body: [home, cabin] },
  [`GET ${CABIN}`]: page([{ ...milk, id: 9, name: 'Firewood' }]),
  'PUT /api/v1/households/8/current': { status: 204 },
  'PUT /api/v1/households/7/current': { status: 204 },
}
const conflict = (archived_product_id: number | null) => ({
  status: 409,
  body: { detail: 'English', archived_product_id },
})

/** An answer that waits until the test lets it go. */
function later<T>() {
  let answer!: (value: T) => void
  const promise = new Promise<T>((resolve) => (answer = resolve))
  return { promise, answer }
}
/** Not the whole screen, because a toast is an item of a list too. */
const rows = async () =>
  (await within(await screen.findByRole('main')).findAllByRole('listitem')).map(
    (row) => row.textContent,
  )
const switcher = () => screen.findByRole('combobox', { name: 'Show the pantry of' })
const press = async (user: ReturnType<typeof renderApp>, name: string) =>
  user.click(await screen.findByRole('button', { name }))

test('lists the products, without a switcher for somebody in one household', async () => {
  const eggs = { ...milk, id: 3, name: 'Eggs', pack_size: { amount: '10', label: 'pieces' } }
  const melon = { ...milk, id: 4, name: 'Melon', pack_size: { amount: '1', label: 'pieces' } }
  stubApi({ ...inOne, [`GET ${HOME}`]: page([coffee, eggs, melon, { ...milk, in_stock: true }]) })
  renderApp('/')

  expect(await rows()).toEqual([
    'Coffee0.25 kg',
    'Eggs10 pieces',
    'Melon1 piece',
    'MilkIn the house',
  ])
  expect(screen.queryByRole('combobox')).not.toBeInTheDocument()
  expect(screen.getByRole('link', { name: /^Milk/ })).toHaveAttribute(
    'href',
    '/pantry/7/products/1',
  )
  expect(screen.queryByRole('link', { name: /archived/ })).not.toBeInTheDocument()
})

test('invites to add something to an empty pantry', async () => {
  stubApi({ ...inOne, [`GET ${HOME}`]: page([]) })
  const user = renderApp('/')

  expect(await screen.findByText('No products yet')).toBeVisible()
  expect(screen.queryByRole('searchbox')).not.toBeInTheDocument()
  await user.click(screen.getByRole('link', { name: 'Add a product' }))

  expect(await heading('New product')).toBeVisible()
  expect(screen.getByLabelText('Name')).toHaveFocus()
})

test.each([
  [404, /does not exist, or you are not in it/],
  [502, 'Something went wrong'],
])('explains a list that fails with %i', async (status, text) => {
  stubApi({ ...inOne, [`GET ${HOME}`]: { status } })
  renderApp('/')

  expect(await screen.findByRole('alert')).toHaveTextContent(text)
})

test('searches once somebody stops typing', async () => {
  const api = stubApi(inOne)
  const user = renderApp('/')

  await user.type(await screen.findByRole('searchbox', { name: 'Search products' }), 'mil{Enter}')

  // Which closes the keyboard of a phone.
  expect(screen.getByRole('searchbox')).not.toHaveFocus()
  await waitFor(() =>
    expect(api.calls.map(({ url }) => url).slice(2)).toEqual([
      `${HOME}?page=1`,
      `${HOME}?page=1&search=mil`,
    ]),
  )
})

test('says that nothing was found, and leads to what is archived', async () => {
  const answers = [page([milk]), page([], { archived_total: 1 })]
  const api = stubApi({
    ...inOne,
    [`GET ${HOME}`]: () => answers.shift() ?? page([{ ...milk, is_archived: true }]),
  })
  const user = renderApp('/')

  await user.type(await screen.findByRole('searchbox'), 'mil')
  expect(await screen.findByText('No products found.')).toBeVisible()
  await user.click(screen.getByRole('link', { name: '1 archived product' }))

  expect(await heading('Archived products')).toBeVisible()
  expect(await rows()).toEqual(['Milk'])
  // With the same search.
  expect(screen.getByRole('searchbox')).toHaveValue('mil')
  expect(api.sent('GET', `${HOME}?archived=true&page=1&search=mil`)).toHaveLength(1)
  expect(screen.queryByRole('link', { name: 'Add' })).not.toBeInTheDocument()
})

test('says that nothing is archived', async () => {
  stubApi({ ...inOne, [`GET ${HOME}`]: page([]) })
  renderApp('/pantry/7/products/archived')

  expect(await screen.findByText('Nothing is archived.')).toBeVisible()
})

test('clearing a search without results keeps the field and its focus', async () => {
  const again = later<ReturnType<typeof page>>()
  const answers = [page([milk]), page([]), again.promise]
  const api = stubApi({ ...inOne, [`GET ${HOME}`]: () => answers.shift()! })
  const user = renderApp('/')

  const field = await screen.findByRole('searchbox')
  await user.type(field, 'xyz')
  expect(await screen.findByText('No products found.')).toBeVisible()
  await user.clear(field)
  await waitFor(() => expect(api.sent('GET', `${HOME}?page=1`)).toHaveLength(2))

  // While the whole list is on its way.
  expect(field).toHaveFocus()
  expect(screen.queryByText('No products yet')).not.toBeInTheDocument()
  await act(async () => again.answer(page([milk])))
  expect(await rows()).toEqual(['Milk'])
  expect(field).toHaveFocus()
})

test('goes to the top for other rows, but not for the first ones', async () => {
  const scroll = vi.spyOn(window, 'scrollTo')
  stubApi({ ...inOne, [`GET ${HOME}`]: page([milk], { total: 101 }) })
  const user = renderApp('/')

  await user.type(await screen.findByRole('searchbox'), 'mil')
  expect(scroll).not.toHaveBeenCalled()
  await waitFor(() => expect(scroll).toHaveBeenCalledTimes(1))
  await press(user, 'Next')

  expect(scroll).toHaveBeenCalledTimes(2)
  expect(scroll).toHaveBeenLastCalledWith(0, 0)
})

test('shows no rows to somebody who is no longer in the household', async () => {
  const answers = [page([milk]), { status: 404, body: { detail: 'English' } }]
  stubApi({ ...inOne, [`GET ${HOME}`]: () => answers.shift()! })
  const user = renderApp('/')

  await user.type(await screen.findByRole('searchbox'), 'mil')

  expect(await screen.findByRole('alert')).toHaveTextContent(/you are not in it/)
  expect(screen.queryByText('Milk')).not.toBeInTheDocument()
})

test.each(['new', 'archived'])('an address without a real household: %s', async (last) => {
  stubApi({
    ...inOne,
    'GET /api/v1/households/abc/products': { status: 422, body: { detail: [] } },
  })
  renderApp(`/pantry/abc/products/${last}`)

  expect(await screen.findByRole('alert')).toHaveTextContent(/This household does not exist/)
  expect(screen.queryByLabelText('Name')).not.toBeInTheDocument()
})

test('goes through a long list in pages', async () => {
  const api = stubApi({ ...inOne, [`GET ${HOME}`]: page([milk], { total: 101 }) })
  const user = renderApp('/')

  await press(user, 'Next')

  expect(await screen.findByText('Page 2 of 2')).toBeVisible()
  await waitFor(() => expect(api.sent('GET', `${HOME}?page=2`)).toHaveLength(1))
})

test('goes back to the last page that is still there', async () => {
  const api = stubApi({
    ...inOne,
    [`GET ${HOME}`]: () =>
      api.calls.at(-1)!.url.includes('page=2')
        ? page([], { total: 100, page: 2 })
        : page([milk], { total: 101 }),
  })
  const user = renderApp('/')

  await press(user, 'Next')

  await waitFor(() => expect(api.sent('GET', `${HOME}?page=1`)).toHaveLength(2))
  expect(await rows()).toEqual(['Milk'])
})

test('adds a product with only a name', async () => {
  const api = stubApi({ ...inOne, [`POST ${HOME}`]: { status: 201, body: milk } })
  const user = renderApp('/')

  await user.click(await screen.findByRole('link', { name: 'Add' }))
  await user.type(await screen.findByLabelText('Name'), 'Milk{Enter}')

  expect(await screen.findByText('Product added')).toBeVisible()
  expect(await heading('Pantry')).toBeVisible()
  expect(api.sent('POST', HOME)).toEqual([{ name: 'Milk' }])
})

test('sends amounts as text, typed with a comma', async () => {
  const api = stubApi({
    ...inOne,
    ...signedInAs({ ...me, language: 'it' }),
    [LIST]: { body: [home] },
    [`POST ${HOME}`]: { status: 201, body: coffee },
  })
  const user = renderApp('/pantry/7/products/new')

  await user.type(await screen.findByLabelText('Nome'), 'Caffè')
  await user.click(screen.getByText(/Formato, scorta minima/))
  expect(screen.getByText('In confezioni. Mezza confezione è 0,5.')).toBeVisible()
  await user.type(screen.getByLabelText('Formato della confezione'), '0,25')
  await user.selectOptions(screen.getByLabelText('Il formato è in'), 'kg')
  await user.type(screen.getByLabelText('Tieni sempre almeno'), '2,5')
  expect(screen.getByText('2 confezioni e una al 50%')).toBeVisible()
  await user.type(screen.getByLabelText('Di solito dura'), '365')
  await user.type(screen.getByLabelText('Una volta aperto dura'), '30')
  await user.click(screen.getByRole('button', { name: 'Aggiungi prodotto' }))

  expect(await screen.findByText('Prodotto aggiunto')).toBeVisible()
  expect(api.sent('POST', HOME)).toEqual([
    {
      name: 'Caffè',
      pack_size: { amount: '0.25', label: 'kg' },
      minimum_stock: '2.5',
      shelf_life_days: 365,
      opened_shelf_life_days: 30,
    },
  ])
})

test.each([
  ['Pack size', '1.000', /amount above 0/],
  ['Always have at least', '0', /amount above 0/],
  ['Usually keeps for', '1.5', /whole number of days/],
  ['Usually keeps for', '0', /whole number of days/],
  ['Usually keeps for', '10000', /whole number of days/],
  ['Once opened, keeps for', '0', /whole number of days/],
])('points at a value that makes no sense: %s %s', async (label, value, text) => {
  const api = stubApi(inOne)
  const user = renderApp('/pantry/7/products/new')

  await user.type(await screen.findByLabelText('Name'), 'Milk')
  const details = screen.getByText(/Pack size, minimum/)
  await user.click(details)
  const field = screen.getByLabelText(label)
  await user.type(field, value)
  // Folded away again, with the mistake in it.
  await user.click(details)
  await press(user, 'Add product')

  expect(screen.getByRole('alert')).toHaveTextContent(text)
  expect(field).toBeVisible()
  expect(field).toHaveFocus()
  expect(field).toBeInvalid()
  expect(field).toHaveAccessibleDescription(text)
  expect(api.sent('POST', HOME)).toEqual([])

  await user.type(field, '1')
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
})

test('shows a product and saves only what changed', async () => {
  const api = stubApi({
    ...inOne,
    [`GET ${HOME}/2`]: { body: coffee },
    [`PATCH ${HOME}/2`]: { body: coffee },
  })
  const user = renderApp('/pantry/7/products/2/edit')

  expect(await screen.findByLabelText('Name')).toHaveValue('Coffee')
  // Open, because there is something in it.
  expect(screen.getByLabelText('Pack size')).toBeVisible()
  expect(screen.getByLabelText('Pack size')).toHaveValue('0.25')
  expect(screen.getByLabelText('Usually keeps for')).toHaveValue('365')
  await user.clear(screen.getByLabelText('Always have at least'))
  await user.selectOptions(screen.getByLabelText('Pack size is in'), 'l')
  await press(user, 'Save')

  expect(await screen.findByText('Product saved')).toBeVisible()
  expect(api.sent('PATCH', `${HOME}/2`)).toEqual([
    { pack_size: { amount: '0.25', label: 'l' }, minimum_stock: null },
  ])
})

test('keeps a measure that only a newer server knows', async () => {
  const product = { ...coffee, pack_size: { amount: '2', label: 'cl' } }
  const api = stubApi({
    ...inOne,
    [`GET ${HOME}/2`]: { body: product },
    [`PATCH ${HOME}/2`]: { body: product },
  })
  const user = renderApp('/pantry/7/products/2/edit')

  await user.type(await screen.findByLabelText('Name'), '!')
  await press(user, 'Save')

  await waitFor(() => expect(api.sent('PATCH', `${HOME}/2`)).toEqual([{ name: 'Coffee!' }]))
})

test.each([
  [conflict(null), 'There is already a product with this name.'],
  [{ status: 404, body: { detail: 'English' } }, /no longer there/],
  [{ status: 502 }, /Something went wrong/],
])('explains why a product is not saved: %o', async (answer, text) => {
  stubApi({ ...inOne, [`POST ${HOME}`]: answer })
  const user = renderApp('/pantry/7/products/new')

  await user.type(await screen.findByLabelText('Name'), 'Milk')
  await press(user, 'Add product')

  expect(await screen.findByRole('alert')).toHaveTextContent(text)
  expect(screen.queryByRole('button', { name: 'Bring it back' })).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Add product' })).toBeEnabled()
  expect(screen.getByLabelText('Name')).toHaveValue('Milk')
})

test.each([
  ['/pantry/7/products/new', 'Add product', 'POST', HOME],
  ['/pantry/7/products/2/edit', 'Save', 'PATCH', `${HOME}/2`],
])(
  'offers to bring back the archived product with that name on %s',
  async (path, button, ...to) => {
    const api = stubApi({
      ...inOne,
      [`GET ${HOME}/1`]: { body: milk },
      [`GET ${HOME}/2`]: { body: coffee },
      [`PATCH ${HOME}/1`]: { body: milk },
      [to.join(' ')]: conflict(1),
    })
    const user = renderApp(path)

    await user.type(await screen.findByLabelText('Name'), 'Milk')
    await press(user, button)
    expect(await screen.findByRole('alert')).toHaveTextContent('but it is archived')
    await press(user, 'Bring it back')

    expect(await screen.findByText('Product is back')).toBeVisible()
    expect(api.sent('PATCH', `${HOME}/1`)).toEqual([{ is_archived: false }])
    expect(await heading('Milk')).toBeVisible()
  },
)

test('says so when somebody else archived the product meanwhile', async () => {
  stubApi({
    ...inOne,
    [`GET ${HOME}/1`]: { body: milk },
    [`PATCH ${HOME}/1`]: { body: { ...milk, is_archived: true } },
  })
  const user = renderApp('/pantry/7/products/1/edit')

  await user.type(await screen.findByLabelText('Name'), '!')
  await press(user, 'Save')

  expect(await screen.findByText(/Somebody archived this product/)).toBeVisible()
  expect(screen.queryByText('Product saved')).not.toBeInTheDocument()
})

test('archives a product', async () => {
  const api = stubApi({
    ...inOne,
    [`GET ${HOME}/1`]: { body: milk },
    [`PATCH ${HOME}/1`]: { body: { ...milk, is_archived: true } },
  })
  const user = renderApp('/pantry/7/products/1/edit')

  await press(user, 'Archive product')

  expect(await screen.findByText('Product archived')).toBeVisible()
  expect(await heading('Pantry')).toBeVisible()
  expect(api.sent('PATCH', `${HOME}/1`)).toEqual([{ is_archived: true }])
})

test('explains a product that could not be archived', async () => {
  stubApi({ ...inOne, [`GET ${HOME}/1`]: { body: milk }, [`PATCH ${HOME}/1`]: { status: 404 } })
  const user = renderApp('/pantry/7/products/1/edit')

  await press(user, 'Archive product')

  expect(await screen.findByRole('alert')).toHaveTextContent('no longer there')
  expect(screen.getByRole('button', { name: 'Archive product' })).toBeEnabled()
})

test.each([
  ['Archive product', [{ is_archived: true }]],
  ['Cancel', []],
])('archiving what is still in the house asks: %s', async (answer, sent) => {
  const api = stubApi({
    ...inOne,
    [`GET ${HOME}/1`]: { body: milk },
    [STOCK]: stock([pack]),
    [`PATCH ${HOME}/1`]: { body: { ...milk, is_archived: true } },
  })
  const user = renderApp('/pantry/7/products/1/edit')

  await press(user, 'Archive product')
  const question = within(await screen.findByRole('alertdialog', { name: 'Archive Milk?' }))
  expect(question.getByText(/You still have some of it in the house/)).toBeVisible()
  expect(api.sent('PATCH', `${HOME}/1`)).toEqual([])
  await user.click(question.getByRole('button', { name: answer }))

  await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
  expect(api.sent('PATCH', `${HOME}/1`)).toEqual(sent)
})

test('shows an archived product with what is left of it, until it is back', async () => {
  let product = { ...milk, is_archived: true }
  stubApi({
    ...inOne,
    [`GET ${HOME}/1`]: () => ({ body: product }),
    [STOCK]: stock([pack]),
    [`PATCH ${HOME}/1`]: () => {
      product = milk
      return { body: product }
    },
  })
  const user = renderApp('/pantry/7/products/1')

  expect(await heading('Milk')).toBeVisible()
  expect(screen.getByText(/This product is archived/)).toBeVisible()
  expect(await rows()).toEqual(['1 packNo dateUse'])
  expect(screen.queryByRole('link', { name: 'Add packs' })).not.toBeInTheDocument()
  expect(screen.queryByRole('link', { name: 'Edit product' })).not.toBeInTheDocument()
  await press(user, 'Bring it back')

  expect(await screen.findByRole('link', { name: 'Add packs' })).toBeVisible()
  expect(screen.queryByText(/This product is archived/)).not.toBeInTheDocument()
  expect(await rows()).toEqual(['1 packNo dateUse', 'Add packs'])
})

test('explains a product that could not be brought back', async () => {
  stubApi({
    ...inOne,
    [`GET ${HOME}/1`]: { body: { ...milk, is_archived: true } },
    [`PATCH ${HOME}/1`]: { status: 404 },
  })
  const user = renderApp('/pantry/7/products/1')

  await press(user, 'Bring it back')

  expect(await screen.findByRole('alert')).toHaveTextContent('no longer there')
})

test.each(['edit', 'packs/new'])('an archived product has no page to %s', async (last) => {
  stubApi({
    ...inOne,
    'GET /api/v1/households/7/locations': { body: [] },
    [`GET ${HOME}/1`]: { body: { ...milk, is_archived: true } },
  })
  renderApp(`/pantry/7/products/1/${last}`)

  expect(await screen.findByRole('button', { name: 'Bring it back' })).toBeVisible()
})

test.each([404, 422])('says that a product is not there, for a %i', async (status) => {
  stubApi({ ...inOne, [`GET ${HOME}/1`]: { status, body: { detail: 'English' } } })
  renderApp('/pantry/7/products/1')

  expect(await screen.findByRole('alert')).toHaveTextContent('This product does not exist')
})

test('switches at once, and a late answer for the previous household changes nothing', async () => {
  const slow = later<ReturnType<typeof page>>()
  const saving = later<{ status: number }>()
  const api = stubApi({
    ...inTwo,
    [`GET ${HOME}`]: () => slow.promise,
    'PUT /api/v1/households/8/current': () => saving.promise,
  })
  const user = renderApp('/')

  await user.selectOptions(await switcher(), 'The cabin')
  // Before the account knows about it.
  expect(await rows()).toEqual(['Firewood'])
  await act(async () => slow.answer(page([milk])))

  expect(await rows()).toEqual(['Firewood'])
  expect(await switcher()).toHaveDisplayValue('The cabin')
  expect(screen.getByRole('link', { name: 'Add' })).toHaveAttribute(
    'href',
    '/pantry/8/products/new',
  )
  expect(api.sent('PUT', '/api/v1/households/8/current')).toHaveLength(1)
  await act(async () => saving.answer({ status: 204 }))
})

test('leaves no product of the previous household while the next one loads', async () => {
  stubApi({ ...inTwo, [`GET ${CABIN}`]: () => new Promise<never>(() => {}) })
  const user = renderApp('/')
  expect(await rows()).toEqual(['Milk'])

  await user.selectOptions(await switcher(), 'The cabin')

  expect(screen.queryByText('Milk')).not.toBeInTheDocument()
  expect(screen.getByText('Loading…')).toBeVisible()
})

test('saves one choice after the other, so that the last one stays', async () => {
  const first = later<{ status: number }>()
  const api = stubApi({ ...inTwo, 'PUT /api/v1/households/8/current': () => first.promise })
  const user = renderApp('/')

  await user.selectOptions(await switcher(), 'The cabin')
  await user.selectOptions(await switcher(), 'The flat')
  expect(api.sent('PUT', '/api/v1/households/7/current')).toHaveLength(0)
  await act(async () => first.answer({ status: 204 }))

  await waitFor(() => expect(api.sent('PUT', '/api/v1/households/7/current')).toHaveLength(1))
  expect(await rows()).toEqual(['Milk'])
})

test('keeps a choice that is still being saved for somebody who leaves and comes back', async () => {
  const first = later<{ status: number }>()
  const api = stubApi({ ...inTwo, 'PUT /api/v1/households/8/current': () => first.promise })
  const user = renderApp('/')

  await user.selectOptions(await switcher(), 'The cabin')
  await user.click(await screen.findByRole('link', { name: 'Add' }))
  await press(user, 'Cancel')

  // The account still says the flat.
  expect(await rows()).toEqual(['Firewood'])
  expect(await switcher()).toHaveDisplayValue('The cabin')
  await user.selectOptions(await switcher(), 'The flat')
  expect(api.sent('PUT', '/api/v1/households/7/current')).toHaveLength(0)
  await act(async () => first.answer({ status: 204 }))
  await waitFor(() => expect(api.sent('PUT', '/api/v1/households/7/current')).toHaveLength(1))
})

test('does not send a choice that was waiting for whoever signs in next', async () => {
  const first = later<{ status: number }>()
  const api = stubApi({
    ...inTwo,
    'PUT /api/v1/households/8/current': () => first.promise,
    'POST /api/v1/auth/logout': { status: 204 },
  })
  const user = renderApp('/')

  await user.selectOptions(await switcher(), 'The cabin')
  await user.selectOptions(await switcher(), 'The flat')
  await user.click(screen.getByRole('link', { name: 'More' }))
  await press(user, 'Sign out')
  expect(await screen.findByLabelText('Password')).toBeVisible()
  await act(async () => first.answer({ status: 204 }))

  expect(api.sent('PUT', '/api/v1/households/8/current')).toHaveLength(1)
  expect(api.sent('PUT', '/api/v1/households/7/current')).toHaveLength(0)
})

test('a switch forgets what was searched for', async () => {
  const api = stubApi(inTwo)
  const user = renderApp('/')

  await user.type(await screen.findByRole('searchbox'), 'mil')
  await waitFor(() => expect(api.sent('GET', `${HOME}?page=1&search=mil`)).toHaveLength(1))
  await user.selectOptions(await switcher(), 'The cabin')

  expect(await rows()).toEqual(['Firewood'])
  expect(screen.getByRole('searchbox')).toHaveValue('')
  expect(api.sent('GET', `${CABIN}?page=1&search=mil`)).toHaveLength(0)
  await user.selectOptions(await switcher(), 'The flat')
  expect(await rows()).toEqual(['Milk'])
  expect(screen.getByRole('searchbox')).toHaveValue('')
})

test('goes back when a choice could not be saved', async () => {
  const lists = [[home, cabin], [home]]
  stubApi({
    ...inTwo,
    [LIST]: () => ({ body: lists.shift() ?? [home] }),
    'PUT /api/v1/households/8/current': { status: 404, body: { detail: 'English' } },
  })
  const user = renderApp('/')

  await user.selectOptions(await switcher(), 'The cabin')

  expect(await screen.findByText(/does not exist, or you are not in it/)).toBeVisible()
  await waitFor(async () => expect(await rows()).toEqual(['Milk']))
  // They turned out to be in only one.
  expect(screen.queryByRole('combobox')).not.toBeInTheDocument()
})

test('a form saves to the household it was opened for, after a switch on another device', async () => {
  let current = home.id
  const api = stubApi({
    ...inTwo,
    [LIST]: () => ({
      body: [home, cabin].map((item) => ({ ...item, is_current: item.id === current })),
    }),
    [`POST ${HOME}`]: { status: 201, body: milk },
  })
  const user = renderApp('/')

  await user.click(await screen.findByRole('link', { name: 'Add' }))
  await user.type(await screen.findByLabelText('Name'), 'Milk')
  // It also says which one that is, to somebody who is in several.
  expect(await screen.findByText('The flat')).toBeVisible()
  current = cabin.id
  await press(user, 'Add product')

  expect(await rows()).toEqual(['Firewood'])
  expect(api.sent('POST', HOME)).toEqual([{ name: 'Milk' }])
  expect(api.sent('POST', CABIN)).toEqual([])
})

test('a product opens in its own household, whichever is the current one', async () => {
  const product = { ...milk, id: 9, name: 'Firewood' }
  const api = stubApi({
    ...inTwo,
    [`GET ${CABIN}/9`]: { body: product },
    [`PATCH ${CABIN}/9`]: { body: product },
    'GET /api/v1/households/8/batches': stock(),
  })
  const user = renderApp('/pantry/8/products/9/edit')

  expect(await screen.findByLabelText('Name')).toHaveValue('Firewood')
  expect(await within(screen.getByRole('main')).findByText('The cabin')).toBeVisible()
  await user.type(screen.getByLabelText('Name'), '!')
  await press(user, 'Save')

  await waitFor(() => expect(api.sent('PATCH', `${CABIN}/9`)).toEqual([{ name: 'Firewood!' }]))
})
