export type HealthStatus = 'ok' | 'database-unreachable' | 'backend-unreachable'

export async function fetchHealth(): Promise<HealthStatus> {
  try {
    const res = await fetch('/api/v1/health')
    if (res.ok) return 'ok'
    // The endpoint itself only refuses with a 503. Anything else comes from the dev server's
    // proxy, which could not reach the backend.
    return res.status === 503 ? 'database-unreachable' : 'backend-unreachable'
  } catch {
    return 'backend-unreachable'
  }
}
