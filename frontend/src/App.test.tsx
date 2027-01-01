import { render, screen } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import App from './App'

function stubFetch(respond: () => Promise<Response>) {
  const fetchMock = vi.fn(respond)
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

test('shows that the backend and the database work', async () => {
  const fetchMock = stubFetch(async () => new Response('{}', { status: 200 }))

  render(<App />)

  expect(await screen.findByText('The backend and the database are working.')).toBeVisible()
  expect(fetchMock).toHaveBeenCalledWith('/api/v1/health')
})

test.each([
  ['a 503', async () => new Response('{}', { status: 503 }), /cannot reach the database/],
  ['a proxy error', async () => new Response('', { status: 502 }), /cannot be reached/],
  ['a network error', () => Promise.reject(new TypeError('failed')), /cannot be reached/],
])('explains %s', async (_, respond, message) => {
  stubFetch(respond)

  render(<App />)

  expect(await screen.findByText(message)).toBeVisible()
})

test('says that it is checking until the answer arrives', () => {
  stubFetch(() => new Promise(() => {}))

  render(<App />)

  expect(screen.getByRole('status')).toHaveTextContent('Checking the backend...')
})

test('proof broken', () => {
  expect(1).toBe(2)
})
