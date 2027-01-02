import { Fragment, useEffect, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router'
import { toast } from 'sonner'
import FormError from '@/components/FormError'
import PageTitle from '@/components/PageTitle'
import FirstHousehold from '@/components/households/FirstHousehold'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { errorMessage } from '@/lib/api'
import { saveChoice, unsavedChoice } from '@/lib/householdChoice'
import { endpoints } from '@/lib/endpoints'
import type { MyHousehold } from '@/lib/types'
import { useLoad } from '@/lib/useLoad'

type Props = {
  title: string
  subtitle?: string
  children: (household: MyHousehold) => ReactNode
}

/**
 * A page behind a tab of the pantry. It shows the current household, with a switcher for somebody
 * who is in several. Every request inside takes the id that `children` gets, and never asks for
 * the current household again, because that may be another one by then.
 */
export default function CurrentHousehold({ title, subtitle, children }: Props) {
  const { t } = useTranslation()
  const { data: households, error, reload } = useLoad<MyHousehold[]>(endpoints.households.root)
  const navigate = useNavigate()
  // A choice can still be on its way from before somebody left this page and came back.
  const [choice, setChoice] = useState(unsavedChoice)
  const current =
    households?.find(({ id }) => id === choice?.id) ?? households?.find((home) => home.is_current)

  useEffect(() => {
    let cancelled = false
    choice?.saved.catch((err: unknown) => {
      if (cancelled) return
      toast.error(errorMessage(err, { 404: t('households.notFound') }))
      // Back to what the account says.
      setChoice(null)
      reload()
    })
    return () => {
      cancelled = true
    }
  }, [choice, reload, t])

  function choose(id: number) {
    // At once, and not after the answer. Everything on the page takes the household from here.
    setChoice(saveChoice(id))
    // Forgets what was searched for in the previous household.
    void navigate('.', { replace: true, state: null })
  }

  return (
    <div className="flex flex-col gap-4">
      <PageTitle title={title} subtitle={subtitle}>
        {current && households && households.length > 1 && (
          <NativeSelect
            aria-label={t('households.switch')}
            className="max-w-52 min-w-0"
            value={current.id}
            onChange={(event) => choose(Number(event.target.value))}
          >
            {households.map(({ id, name }) => (
              <NativeSelectOption key={id} value={id}>
                {name}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        )}
      </PageTitle>
      <FormError>{error ? errorMessage(error) : null}</FormError>
      {!households && !error && <p className="text-muted-foreground">{t('common.loading')}</p>}
      {households?.length === 0 && <FirstHousehold />}
      {/* The key throws away what belongs to the previous household, late answers included. */}
      {current && <Fragment key={current.id}>{children(current)}</Fragment>}
    </div>
  )
}
