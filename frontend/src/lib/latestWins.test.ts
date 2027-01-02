import { expect, test } from 'vitest'
import { latestWins } from '@/lib/latestWins'

/** Requests that only get an answer when the test says so. */
function slowServer() {
  const open: { value: string; answer: (error?: Error) => void }[] = []
  const request = (value: string) =>
    new Promise<void>((resolve, reject) => {
      open.push({ value, answer: (error) => (error ? reject(error) : resolve()) })
    })
  return { open, request, sent: () => open.map(({ value }) => value) }
}
const settle = () => new Promise((resolve) => setTimeout(resolve))

test('sends one at a time, and then only the last', async () => {
  const server = slowServer()
  const send = latestWins<string>()

  const first = send('a', 'one', server.request)
  expect(await send('a', 'two', server.request)).toBeNull()
  expect(await send('a', 'three', server.request)).toBeNull()
  // Another key does not wait.
  const other = send('b', 'else', server.request)
  expect(server.sent()).toEqual(['one', 'else'])

  server.open[0].answer()
  await settle()
  expect(server.sent()).toEqual(['one', 'else', 'three'])
  server.open[1].answer()
  server.open[2].answer()
  expect(await first).toEqual({ value: 'three', saved: 'three' })
  expect(await other).toEqual({ value: 'else', saved: 'else' })
})

test('sends nothing again when somebody is back at what was sent', async () => {
  const server = slowServer()
  const send = latestWins<string>()

  const first = send('a', 'on', server.request)
  await send('a', 'off', server.request)
  await send('a', 'on', server.request)
  server.open[0].answer()

  expect(await first).toEqual({ value: 'on', saved: 'on' })
  expect(server.sent()).toEqual(['on'])
})

test('a failure only counts for what was wanted last', async () => {
  const server = slowServer()
  const send = latestWins<string>()
  const lost = new Error('lost')

  const first = send('a', 'one', server.request)
  await send('a', 'two', server.request)
  server.open[0].answer(lost)
  await settle()
  server.open[1].answer(lost)
  expect(await first).toEqual({ value: 'two', error: lost })

  // And the next one starts again.
  const next = send('a', 'three', server.request)
  server.open[2].answer()
  expect(await next).toEqual({ value: 'three', saved: 'three' })
})

test('says what did work when the last one failed', async () => {
  const server = slowServer()
  const send = latestWins<string>()
  const lost = new Error('lost')

  const first = send('a', 'one', server.request)
  await send('a', 'two', server.request)
  server.open[0].answer()
  await settle()
  server.open[1].answer(lost)

  expect(await first).toEqual({ value: 'two', error: lost, saved: 'one' })
})
