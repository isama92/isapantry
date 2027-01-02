import { expect, test } from 'vitest'
import { formatValidationDetail } from './validationError'

test.each([
  [
    { type: 'string_too_short', loc: ['body', 'password'], ctx: { min_length: 8 } },
    'Password: Must be at least 8 characters',
  ],
  [
    { type: 'string_too_long', loc: ['body', 'last_name'], ctx: { max_length: 255 } },
    'Last name: Must be at most 255 characters',
  ],
  [
    {
      type: 'value_error',
      loc: ['body', 'email'],
      msg: 'value is not a valid email address: no @',
    },
    'Email: Enter a valid email address',
  ],
  [
    {
      type: 'value_error',
      loc: ['body', 'pack_size', 'amount'],
      msg: 'Value error, not a valid amount',
    },
    'Pack size: Enter an amount above 0, with at most 2 decimals',
  ],
  [{ type: 'other', loc: ['body', 'unknown'], msg: 'Not allowed' }, 'Not allowed'],
  [{ type: 'other', msg: 'Not allowed' }, 'Not allowed'],
])('translates an issue', (issue, expected) => {
  expect(formatValidationDetail([issue])).toBe(expected)
})

test('joins several issues', () => {
  expect(formatValidationDetail([{ msg: 'One' }, {}, { msg: 'Two' }])).toBe('One; Two')
})

test.each([undefined, 'text', [], [{}]])('leaves %j to the caller', (detail) => {
  expect(formatValidationDetail(detail)).toBeNull()
})
