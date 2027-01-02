import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import ConfirmButton from '@/components/ConfirmButton'
import Field from '@/components/Field'
import FormError from '@/components/FormError'
import { api, errorMessage } from '@/lib/api'
import type { Household } from '@/lib/types'

type Props = { path: string; household: Household; onGone: () => void }

/** The way out. For the owner that is deleting the household, because it cannot be without one. */
export default function LeaveOrDelete({ path, household, onGone }: Props) {
  const { t } = useTranslation()
  const [typed, setTyped] = useState('')
  const [error, setError] = useState<string | null>(null)
  const { name } = household

  async function go(request: () => Promise<void>, done: string) {
    setError(null)
    try {
      await request()
      toast.success(done)
      onGone()
    } catch (err) {
      setError(
        errorMessage(err, {
          400: t('households.deleteWrong'),
          403: t('households.onlyOwner'),
          404: t('households.notFound'),
          409: t('households.leaveConflict'),
        }),
      )
    }
  }

  return (
    <section className="flex flex-col items-start gap-3 border-t pt-6">
      {household.role === 'owner' ? (
        <>
          {household.member_count > 1 && (
            <p className="text-sm text-muted-foreground">{t('households.leaveOwner')}</p>
          )}
          <ConfirmButton
            variant="destructive"
            label={t('households.delete')}
            title={t('households.deleteTitle', { name })}
            text={t('households.deleteText')}
            blocked={typed.trim().replace(/\s+/g, ' ') !== name}
            onOpen={() => setTyped('')}
            onConfirm={() =>
              void go(() => api.post(`${path}/delete`, { name: typed }), t('households.deleted'))
            }
          >
            <Field
              label={t('households.deleteName', { name })}
              autoComplete="off"
              autoCapitalize="off"
              value={typed}
              onValue={setTyped}
            />
          </ConfirmButton>
        </>
      ) : (
        <ConfirmButton
          variant="destructive"
          label={t('households.leave')}
          title={t('households.leaveTitle', { name })}
          text={t('households.leaveText')}
          onConfirm={() => void go(() => api.post(`${path}/leave`), t('households.left'))}
        />
      )}
      <FormError>{error}</FormError>
    </section>
  )
}
