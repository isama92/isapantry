import { expect, test } from 'vitest'
import { browserTimezone, timezoneGroups, timezoneLabel } from './timezones'

test('offers every timezone once, by area', () => {
  const groups = new Map(timezoneGroups('Europe/Rome'))

  expect(groups.get('Europe')).toContain('Europe/Amsterdam')
  expect(groups.get('Europe')?.filter((zone) => zone === 'Europe/Rome')).toHaveLength(1)
  expect(groups.get('UTC')).toEqual(['UTC'])
})

test('offers the current timezone when the browser does not list it', () => {
  expect(new Map(timezoneGroups('Europe/Nowhere')).get('Europe')).toContain('Europe/Nowhere')
})

test('the timezone of the browser can be chosen', () => {
  const zone = browserTimezone()

  expect(timezoneGroups(zone).flatMap(([, zones]) => zones)).toContain(zone)
})

test.each([
  ['America/New_York', 'New York'],
  ['America/Indiana/Knox', 'Indiana, Knox'],
  ['UTC', 'UTC'],
])('shows %s as %s', (zone, label) => {
  expect(timezoneLabel(zone)).toBe(label)
})
