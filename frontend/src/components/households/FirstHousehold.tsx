import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { routes } from '@/lib/routes'

/** For somebody who is in no household, which is normal for a new account. */
export default function FirstHousehold() {
  const { t } = useTranslation()
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>{t('households.firstTitle')}</h2>
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <p className="text-muted-foreground">{t('households.firstText')}</p>
        <Button asChild>
          <Link to={routes.newHousehold}>{t('households.create')}</Link>
        </Button>
      </CardContent>
    </Card>
  )
}
