// Why a single sign-on was refused. The backend sends the browser back to the login page with one
// of these, from backend/app/api/v1/sso.py.
const ERRORS = [
  'account_disabled',
  'already_linked',
  'email_unverified',
  'no_account',
  'provider',
  'state',
  'throttled',
] as const

/** The key of the text for a refusal. A newer backend may know more of them. */
export function ssoErrorKey(code: string) {
  const known = ERRORS.find((error) => error === code)
  return known ? (`login.ssoErrors.${known}` as const) : 'login.ssoErrors.other'
}

// Where somebody wanted to go stays in this tab while they are at the provider. It can contain the
// token of an invitation, so it must not be in the address of any request.
const KEY = 'isapantry-return-path'

export function rememberReturnPath(path: string) {
  sessionStorage.setItem(KEY, path)
}

export function readReturnPath(): string | null {
  const path = sessionStorage.getItem(KEY)
  if (!path?.startsWith('/')) return null
  // The browser decides where this leads, because it also takes "/\example.com" for another site.
  const url = new URL(path, window.location.origin)
  return url.origin === window.location.origin ? url.pathname + url.search + url.hash : null
}

export function forgetReturnPath() {
  sessionStorage.removeItem(KEY)
}
