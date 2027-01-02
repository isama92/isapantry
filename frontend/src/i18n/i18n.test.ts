import { expect, test, vi } from 'vitest'
import en from './locales/en.json'
import i18n from './i18n'
import it from './locales/it.json'

type Texts = { [key: string]: string | Texts }

function flatten(texts: Texts, prefix = ''): [string, string][] {
  return Object.entries(texts).flatMap(([key, value]) =>
    typeof value === 'string' ? [[prefix + key, value]] : flatten(value, `${prefix}${key}.`),
  )
}

/** Without what an Italian text does with them, such as `{{percent, al}}`. */
const placeholders = (text: string) =>
  [...text.matchAll(/\{\{(\w+)/g)].map(([, name]) => name).sort()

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

test('no Italian text has a word in front of a number that has to lose its vowel', () => {
  // `{{percent, al}}` does that. See elision.ts.
  const article = /\b(al|il|lo|la|dal|del|nel|sul|col) \{\{/i
  expect(flatten(it).filter(([, text]) => article.test(text))).toEqual([])
})

test.each([
  [1, "all'1%", "l'1%"],
  [2, 'al 2%', 'il 2%'],
  [8, "all'8%", "l'8%"],
  [10, 'al 10%', 'il 10%'],
  [11, "all'11%", "l'11%"],
  [18, 'al 18%', 'il 18%'],
  [50, 'al 50%', 'il 50%'],
  [79, 'al 79%', 'il 79%'],
  [80, "all'80%", "l'80%"],
  [88, "all'88%", "l'88%"],
  [89, "all'89%", "l'89%"],
  [90, 'al 90%', 'il 90%'],
])('writes %i%% as Italian says it', async (percent, al, il) => {
  await i18n.changeLanguage('it')

  expect(i18n.t('products.packsAndPart', { count: 2, percent })).toBe(`2 confezioni e una ${al}`)
  expect(i18n.t('pantry.partsAt', { count: 2, percent })).toBe(`2 ${al}`)
  expect(i18n.t('use.leavesPart', { percent })).toBe(`resta ${il}`)
  expect(i18n.t('history.packsAndPart', { count: 1, percent })).toBe(
    `1 confezione e ${il} di un'altra`,
  )
})

test.each([
  ['8 gen', "aperta l'8 gen"],
  ['18 gen', 'aperta il 18 gen'],
  ['1 gen 2026', "aperta l'1 gen 2026"],
  ['28 feb', 'aperta il 28 feb'],
])('does the same for the day %s', async (day, text) => {
  await i18n.changeLanguage('it')
  expect(i18n.t('expiring.opened', { day })).toBe(text)
})

test('leaves alone what somebody typed', async () => {
  await i18n.changeLanguage('it')
  expect(i18n.t('use.title', { name: 'Cioccolato al 85%' })).toBe('Cioccolato al 85%: quanto?')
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
