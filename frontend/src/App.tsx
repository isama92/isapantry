import { useEffect, useState } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { fetchHealth, type HealthStatus } from '@/lib/health'

const MESSAGES: Record<HealthStatus, string> = {
  ok: 'The backend and the database are working.',
  'database-unreachable': 'The backend cannot reach the database.',
  'backend-unreachable': 'The backend cannot be reached.',
}

export default function App() {
  const [health, setHealth] = useState<HealthStatus | null>(null)

  useEffect(() => {
    void fetchHealth().then(setHealth)
  }, [])

  return (
    <main className="mx-auto flex min-h-svh max-w-sm flex-col justify-center p-4">
      <Card>
        <CardHeader>
          <CardTitle>
            <h1>isapantry</h1>
          </CardTitle>
        </CardHeader>
        <CardContent>
          <p role="status" className={health && health !== 'ok' ? 'text-destructive' : undefined}>
            {health ? MESSAGES[health] : 'Checking the backend...'}
          </p>
        </CardContent>
      </Card>
    </main>
  )
}
