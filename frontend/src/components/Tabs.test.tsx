import { screen, within } from '@testing-library/react'
import { expect, test } from 'vitest'
import { admin, heading, member, renderApp, signedInAs, stubApi } from '@/test/utils'

const tabs = async () => within(await screen.findByRole('navigation', { name: 'Main navigation' }))

test('only has tabs for pages that exist', async () => {
  stubApi(signedInAs(member))
  renderApp('/')

  const links = (await tabs()).getAllByRole('link')
  expect(links.map((link) => link.textContent)).toEqual(['Pantry', 'List', 'More'])
})

test.each([
  { path: '/', pantry: 'page', list: null, more: null },
  // A page of the pantry, but not the tab itself.
  { path: '/pantry/7/products/new', pantry: 'true', list: null, more: null },
  { path: '/list', pantry: null, list: 'page', more: null },
  { path: '/more', pantry: null, list: null, more: 'page' },
  // Behind "More", but not that page itself.
  { path: '/profile', pantry: null, list: null, more: 'true' },
  { path: '/invite', pantry: null, list: null, more: null },
])('marks where you are on $path', async ({ path, pantry, list, more }) => {
  stubApi({ ...signedInAs(member), 'POST /api/v1/invitations/preview': { status: 404 } })
  renderApp(path)

  const bar = await tabs()
  const current = (name: string) => bar.getByRole('link', { name }).getAttribute('aria-current')
  expect(current('Pantry')).toBe(pantry)
  expect(current('List')).toBe(list)
  expect(current('More')).toBe(more)
})

test('a member finds everything but the users behind "More"', async () => {
  stubApi(signedInAs(member))
  const user = renderApp('/')

  await user.click((await tabs()).getByRole('link', { name: 'More' }))

  expect(await heading('More')).toBeVisible()
  const links = within(screen.getByRole('main')).getAllByRole('link')
  expect(links.map((link) => link.textContent)).toEqual(['Households', 'Profile'])
})

test('an admin also finds the users there', async () => {
  stubApi(signedInAs(admin))
  renderApp('/more')

  expect(await screen.findByRole('link', { name: 'Users' })).toHaveAttribute('href', '/admin/users')
})
