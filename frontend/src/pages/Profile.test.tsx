import { screen, waitFor } from '@testing-library/react'
import { expect, test } from 'vitest'
import { member, renderApp, signedInAs, stubApi } from '@/test/utils'

const PATCH = 'PATCH /api/v1/profile'

async function fillInPasswords(user: ReturnType<typeof renderApp>, repeat = 'new password') {
  await user.type(await screen.findByLabelText('Current password'), 'old password')
  await user.type(screen.getByLabelText('New password'), 'new password')
  await user.type(screen.getByLabelText('Repeat new password'), repeat)
  await user.click(screen.getByRole('button', { name: 'Change password' }))
}

test('saves the name', async () => {
  const api = stubApi({
    ...signedInAs(member),
    [PATCH]: { body: { ...member, first_name: 'Ada' } },
  })
  const user = renderApp('/profile')

  const firstName = await screen.findByLabelText('First name')
  await user.clear(firstName)
  await user.type(firstName, 'Ada')
  await user.click(screen.getByRole('button', { name: 'Save' }))

  expect(await screen.findByText('Name saved')).toBeVisible()
  expect(api.sent('PATCH', '/api/v1/profile')).toEqual([{ first_name: 'Ada', last_name: 'Member' }])
  // The rest of the application knows it too.
  await user.click(screen.getByRole('link', { name: 'isapantry' }))
  expect(await screen.findByText('Hello Ada')).toBeVisible()
})

test('shows the email address without offering to change it', async () => {
  stubApi(signedInAs(member))
  renderApp('/profile')

  expect(await screen.findByLabelText('Email')).toHaveAttribute('readonly')
  expect(screen.getByLabelText('Email')).toHaveValue('member@example.com')
})

test('explains why a name is refused', async () => {
  const detail = [{ type: 'string_too_short', loc: ['body', 'first_name'], ctx: { min_length: 1 } }]
  stubApi({ ...signedInAs(member), [PATCH]: { status: 422, body: { detail } } })
  const user = renderApp('/profile')

  await user.click(await screen.findByRole('button', { name: 'Save' }))

  expect(await screen.findByRole('alert')).toHaveTextContent(
    'First name: Must be at least 1 character',
  )
})

test('changes the language at once', async () => {
  const api = stubApi({ ...signedInAs(member), [PATCH]: { body: { ...member, language: 'it' } } })
  const user = renderApp('/profile')

  await user.selectOptions(await screen.findByLabelText('Language'), 'Italiano')

  expect(await screen.findByText('Il tuo profilo')).toBeVisible()
  expect(await screen.findByText('Lingua salvata')).toBeVisible()
  expect(api.sent('PATCH', '/api/v1/profile')).toEqual([{ language: 'it' }])
})

test('keeps the language when it could not be saved', async () => {
  stubApi({ ...signedInAs(member), [PATCH]: { status: 502 } })
  const user = renderApp('/profile')

  await user.selectOptions(await screen.findByLabelText('Language'), 'Italiano')

  expect(await screen.findByRole('alert')).toHaveTextContent('Something went wrong')
  expect(screen.getByLabelText('Language')).toHaveValue('en')
})

test('changes the password and empties the form', async () => {
  const api = stubApi({ ...signedInAs(member), [PATCH]: { body: member } })
  const user = renderApp('/profile')

  await fillInPasswords(user)

  expect(await screen.findByText('Password changed')).toBeVisible()
  expect(api.sent('PATCH', '/api/v1/profile')).toEqual([
    { current_password: 'old password', new_password: 'new password' },
  ])
  await waitFor(() => expect(screen.getByLabelText('Current password')).toHaveValue(''))
  expect(screen.getByLabelText('New password')).toHaveValue('')
})

test('does not send two different new passwords', async () => {
  const api = stubApi(signedInAs(member))
  const user = renderApp('/profile')

  await fillInPasswords(user, 'something else')

  expect(await screen.findByRole('alert')).toHaveTextContent('The new passwords are not the same.')
  expect(api.sent('PATCH', '/api/v1/profile')).toEqual([])
})

test('explains a wrong current password', async () => {
  stubApi({ ...signedInAs(member), [PATCH]: { status: 400, body: { detail: 'English' } } })
  const user = renderApp('/profile')

  await fillInPasswords(user)

  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Your current password is not correct.',
  )
  expect(screen.getByLabelText('New password')).toHaveValue('new password')
})

test('explains too many wrong passwords', async () => {
  stubApi({ ...signedInAs(member), [PATCH]: { status: 429, body: { detail: 'English' } } })
  const user = renderApp('/profile')

  await fillInPasswords(user)

  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Too many attempts. Please try again later.',
  )
})
