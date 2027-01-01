import { expect, test, vi } from 'vitest'
import { stubApi } from '@/test/utils'
import { api, ApiError, errorMessage, setUnauthorizedHandler } from './api'

const error = (path: string) => api.get(path).catch((e: unknown) => e)

test('sends the CSRF header with every request', async () => {
  const { calls } = stubApi({ 'POST /x': { status: 204 }, 'DELETE /x': { status: 204 } })

  await api.post('/x', { a: 1 })
  await api.delete('/x')

  expect(calls.map((call) => call.headers.get('X-CSRF-Token'))).toEqual(['1', '1'])
  expect(calls.map((call) => call.headers.get('Content-Type'))).toEqual(['application/json', null])
  expect(calls[0].body).toEqual({ a: 1 })
})

test('reads the error text, whatever the form of the answer', async () => {
  vi.stubGlobal('fetch', async (path: string) => {
    if (path === '/text') return new Response('{"detail":"Refused"}', { status: 400 })
    return new Response('<html>Bad gateway</html>', { status: 502 })
  })

  expect(await error('/text')).toMatchObject({ status: 400, message: 'Refused' })
  expect(await error('/html')).toMatchObject({
    status: 502,
    message: 'Something went wrong. Please try again.',
  })
})

test('only a 401 reports an ended session', async () => {
  stubApi({ 'GET /401': { status: 401 }, 'GET /403': { status: 403 } })
  const handler = vi.fn()
  setUnauthorizedHandler(handler)

  await error('/403')
  expect(handler).not.toHaveBeenCalled()
  await error('/401')
  expect(handler).toHaveBeenCalledOnce()
  setUnauthorizedHandler(null)
})

test('prefers the text that the page expects', () => {
  expect(errorMessage(new ApiError(409, 'English'), { 409: 'Translated' })).toBe('Translated')
  expect(errorMessage(new ApiError(400, 'English'), { 409: 'Translated' })).toBe('English')
  // For example without a connection.
  expect(errorMessage(new TypeError('Failed to fetch'))).toMatch(/Something went wrong/)
})
