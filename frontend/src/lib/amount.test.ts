import { expect, test } from 'vitest'
import i18n from '@/i18n/i18n'
import {
  parseAmount,
  showAmount,
  showPacks,
  stepAmount,
  addAmounts,
  isMore,
  takeAmount,
} from './amount'

test.each([
  ['2.5', '2.5'],
  ['2,5', '2.5'],
  [' 500 ', '500'],
  [',5', '0.5'],
  ['0,50', '0.5'],
  ['007', '7'],
  ['10', '10'],
  ['3.00', '3'],
  ['0.1', '0.1'],
  ['99999,99', '99999.99'],
])('reads %j as %s', (typed, amount) => {
  expect(parseAmount(typed)).toBe(amount)
})

// "1.000" is a thousand in Italian and Dutch, and must not become one.
test.each(['', ' ', '0', '0,00', '-1', '1.000', '0,125', '100000', '1e3', 'NaN', 'Infinity', ','])(
  'does not read %j',
  (typed) => {
    expect(parseAmount(typed)).toBeNull()
  },
)

test('writes an amount as the language does', () => {
  expect(showAmount('2.5', 'en')).toBe('2.5')
  expect(showAmount('2.5', 'it')).toBe('2,5')
})

test.each([
  ['1', '1 pack', '1 confezione'],
  ['3', '3 packs', '3 confezioni'],
  ['2.5', '2 packs and one at 50%', '2 confezioni e una al 50%'],
  ['1.05', '1 pack and one at 5%', '1 confezione e una al 5%'],
  ['0.5', 'One pack at 50%', 'Una confezione al 50%'],
])('shows %s in packs', async (amount, english, italian) => {
  expect(showPacks(amount, i18n.t)).toBe(english)
  await i18n.changeLanguage('it')
  expect(showPacks(amount, i18n.t)).toBe(italian)
})

test.each([
  ['1', 1, '2'],
  ['2.5', 1, '3.5'],
  ['1.05', -1, '0.05'],
  [null, 1, '1'],
  ['1', -1, null],
  ['0.5', -1, null],
  ['99999.5', 1, null],
] as const)('one step from %s by %i is %s', (amount, step, expected) => {
  expect(stepAmount(amount, step)).toBe(expected)
})

test.each([
  ['1', '0.5', '0.5'],
  ['0.5', '0.5', null],
  ['0.5', '1', null],
  ['99999.99', '0.01', '99999.98'],
  // Where a number with decimals would be wrong.
  ['0.3', '0.1', '0.2'],
  ['2.05', '1', '1.05'],
])('%s without %s', (amount, taken, left) => {
  expect(takeAmount(amount, taken)).toBe(left)
})

test('adds and compares amounts exactly', () => {
  expect(addAmounts(['0.1', '0.2', '10'])).toBe('10.3')
  expect(addAmounts(['0.75', '0.25'])).toBe('1')
  expect(isMore('10', '9.99')).toBe(true)
  expect(isMore('0.5', '0.50')).toBe(false)
})
