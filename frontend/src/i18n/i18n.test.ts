import { expect, test, vi } from 'vitest'
import en from './locales/en.json'
import it from './locales/it.json'

type Texts = { [key: string]: string | Texts }

function flatten(texts: Texts, prefix = ''): [string, string][] {
  return Object.entries(texts).flatMap(([key, value]) =>
    typeof value === 'string' ? [[prefix + key, value]] : flatten(value, `${prefix}${key}.`),
  )
}

const placeholders = (text: string) => (text.match(/\{\{\w+\}\}/g) ?? []).sort()

test('every text exists in both languages, with the same placeholders', () => {
  const english = flatten(en)
  const italian = new Map(flatten(it))

  expect([...italian.keys()].sort()).toEqual(english.map(([key]) => key).sort())
  // As lists with the key, so that a failure shows which text is wrong.
  expect(english.map(([key, text]) => [key, placeholders(text)])).toEqual(
    english.map(([key]) => [key, placeholders(italian.get(key) ?? '')]),
  )
  expect([...italian].filter(([, text]) => !text.trim())).toEqual([])
})

test.each([
  ['it', 'it'],
  ['xx', 'en'],
  [null, 'en'],
])('starts with the remembered language: %s', async (stored, expected) => {
  if (stored) localStorage.setItem('isapantry-language', stored)
  vi.resetModules()

  const { default: fresh } = await import('./i18n')

  expect(fresh.language).toBe(expected)
  expect(document.documentElement.lang).toBe(expected)
})
