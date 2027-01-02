import { expect, test } from 'vitest'
import { showDay } from './dates'

test.each([
  ['2027-01-09', 'en', '9 Jan'],
  ['2027-01-09', 'it', '9 gen'],
  // Only another year is worth saying.
  ['2026-12-31', 'en', '31 Dec 2026'],
  ['2028-02-29', 'it', '29 feb 2028'],
])('%s in %s is %s', (day, language, expected) => {
  expect(showDay(day, language, '2027-01-02')).toBe(expected)
})
