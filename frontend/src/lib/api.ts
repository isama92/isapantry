import i18n from '@/i18n/i18n'
import { formatValidationDetail } from './validationError'

export class ApiError extends Error {
  status: number
  /** The whole answer, for a refusal that says more than its text. */
  body: unknown

  constructor(status: number, message: string, body: unknown = null) {
    super(message)
    this.status = status
    this.body = body
  }
}

// Set by AuthProvider, which owns the state that a 401 has to clear.
let onUnauthorized: (() => void) | null = null

export function setUnauthorizedHandler(handler: (() => void) | null) {
  onUnauthorized = handler
}

function errorText(body: { detail?: unknown } | null): string {
  if (typeof body?.detail === 'string') return body.detail
  return formatValidationDetail(body?.detail) ?? i18n.t('errors.generic')
}

async function request<T>(
  method: string,
  path: string,
  body?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const res = await fetch(path, {
    method,
    signal,
    // The backend refuses a change without X-CSRF-Token. Any value will do, because another
    // site cannot send this header at all.
    headers: {
      'X-CSRF-Token': '1',
      ...(body !== undefined && { 'Content-Type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  if (!res.ok) {
    if (res.status === 401) onUnauthorized?.()
    // A proxy answers with HTML instead of JSON.
    const answer = (await res.json().catch(() => null)) as { detail?: unknown } | null
    throw new ApiError(res.status, errorText(answer), answer)
  }
  return (res.status === 204 ? undefined : await res.json()) as T
}

export const api = {
  get: <T>(path: string) => request<T>('GET', path),
  post: <T = void>(path: string, body?: unknown, signal?: AbortSignal) =>
    request<T>('POST', path, body, signal),
  put: <T>(path: string, body?: unknown) => request<T>('PUT', path, body),
  patch: <T>(path: string, body: unknown, signal?: AbortSignal) =>
    request<T>('PATCH', path, body, signal),
  delete: (path: string, signal?: AbortSignal) => request<void>('DELETE', path, undefined, signal),
}

/**
 * For a request that something waits for, such as the next tap on the same row. Without a limit one
 * that got lost, such as when a phone changed network, never fails.
 */
export const giveUpLater = () => AbortSignal.timeout(20_000)

/**
 * The text to show for a failed request. The backend only speaks English, so a page passes
 * its own translated text for the refusals that it expects.
 */
export function errorMessage(error: unknown, expected: Record<number, string> = {}): string {
  if (!(error instanceof ApiError)) return i18n.t('errors.generic')
  return expected[error.status] ?? error.message
}
