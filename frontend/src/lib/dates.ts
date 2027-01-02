/**
 * A calendar day stays text, such as "2027-01-09", and sorts as text. It is never a moment, so this
 * only makes one to write it down, in UTC on both sides.
 */
export function showDay(day: string, language: string, today: string): string {
  return new Date(day).toLocaleDateString(language === 'en' ? 'en-GB' : language, {
    timeZone: 'UTC',
    day: 'numeric',
    month: 'short',
    // Only when it is not obvious.
    year: day.slice(0, 4) === today.slice(0, 4) ? undefined : 'numeric',
  })
}
