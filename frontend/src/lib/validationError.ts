import i18n from '@/i18n/i18n'

// The fields that a form sends, with the label they have on the screen.
const FIELD_LABELS = {
  email: 'common.email',
  password: 'common.password',
  first_name: 'common.firstName',
  last_name: 'common.lastName',
  new_password: 'profile.newPassword',
  name: 'households.name',
  timezone: 'households.timezone',
  pack_size: 'products.packSize',
  minimum_stock: 'products.minimum',
  shelf_life_days: 'products.shelfLife',
  opened_shelf_life_days: 'products.openedShelfLife',
  quantity: 'packs.quantity',
  expires_on: 'packs.expires',
  location_id: 'packs.where',
} as const

type Issue = { type?: string; loc?: unknown[]; msg?: string; ctx?: Record<string, unknown> }

function messageFor({ type, msg, ctx }: Issue): string | undefined {
  if (type === 'string_too_short')
    return i18n.t('errors.tooShort', { count: Number(ctx?.min_length) })
  if (type === 'string_too_long')
    return i18n.t('errors.tooLong', { count: Number(ctx?.max_length) })
  if (msg?.startsWith('value is not a valid email address')) return i18n.t('errors.invalidEmail')
  if (msg === 'Value error, unknown timezone') return i18n.t('errors.unknownTimezone')
  if (msg === 'Value error, not a valid amount') return i18n.t('errors.invalidAmount')
  if (msg === 'Value error, not a valid date') return i18n.t('errors.invalidDate')
  return msg
}

/**
 * Turns the list of issues in a 422 into one sentence. Every other error carries its text
 * in `detail`, and for those this returns null.
 */
export function formatValidationDetail(detail: unknown): string | null {
  if (!Array.isArray(detail)) return null
  const messages = (detail as Issue[]).flatMap((issue) => {
    const message = messageFor(issue)
    if (!message) return []
    // The field of the form, also when the issue is about a part of it.
    const name = String(issue.loc?.[1])
    if (!Object.hasOwn(FIELD_LABELS, name)) return [message]
    const field = i18n.t(FIELD_LABELS[name as keyof typeof FIELD_LABELS])
    return [i18n.t('errors.field', { field, message })]
  })
  return messages.length > 0 ? messages.join('; ') : null
}
