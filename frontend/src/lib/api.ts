import i18n from '@/i18n/i18n'
import { formatValidationDetail } from './validationError'

export class ApiError extends Error {
  status: number

  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

// Set by AuthProvider, which owns the state that a 401 has to clear.
let onUnauthorized: (() => void) | null = null

export function setUnauthorizedHandler(handler: (() => void) | null) {
  onUnauthorized = handler
}

async function errorText(res: Response): Promise<string> {
  // A proxy answers with HTML instead of JSON.
  const body = (await res.json().catch(() => null)) as { detail?: unknown } | null
  if (typeof body?.detail === 'string') return body.detail
  return formatValidationDetail(body?.detail) ?? i18n.t('errors.generic')
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method,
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
    throw new ApiError(res.status, await errorText(res))
  }
  return (res.status === 204 ? undefined : await res.json()) as T
}

export const api = {
  get: <T>(path: string) => request<T>('GET', path),
  post: <T = void>(path: string, body?: unknown) => request<T>('POST', path, body),
  put: <T>(path: string, body: unknown) => request<T>('PUT', path, body),
  patch: <T>(path: string, body: unknown) => request<T>('PATCH', path, body),
  delete: (path: string) => request<void>('DELETE', path),
}

/**
 * The text to show for a failed request. The backend only speaks English, so a page passes
 * its own translated text for the refusals that it expects.
 */
export function errorMessage(error: unknown, expected: Record<number, string> = {}): string {
  if (!(error instanceof ApiError)) return i18n.t('errors.generic')
  return expected[error.status] ?? error.message
}
