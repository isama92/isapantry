/** The timezone of this browser, to fill in the form for a new household. */
export function browserTimezone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
}

/**
 * Every timezone to choose from, grouped by the part before the first slash. `current` is always
 * among them: the server knows more names than a browser lists, and a select without its own value
 * would show another one.
 */
export function timezoneGroups(current: string): [area: string, zones: string[]][] {
  const groups = new Map<string, string[]>()
  const zones = new Set(['UTC', ...Intl.supportedValuesOf('timeZone'), current])
  for (const zone of [...zones].sort()) {
    const area = zone.includes('/') ? zone.slice(0, zone.indexOf('/')) : 'UTC'
    groups.set(area, [...(groups.get(area) ?? []), zone])
  }
  return [...groups]
}

/** "America/New_York" as "New York", and "America/Indiana/Knox" as "Indiana, Knox". */
export function timezoneLabel(zone: string): string {
  return zone
    .slice(zone.indexOf('/') + 1)
    .replaceAll('/', ', ')
    .replaceAll('_', ' ')
}
