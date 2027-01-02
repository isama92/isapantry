import { XIcon } from 'lucide-react'
import { useRef } from 'react'
import { useTranslation } from 'react-i18next'
import Field from '@/components/Field'
import { Button } from '@/components/ui/button'

type Props = {
  label: string
  hint?: string
  /** Such as "2027-01-09", or nothing. */
  value: string
  onValue: (value: string) => void
}

/**
 * A calendar day that may stay empty. Put it in a form: a date that is only half typed has an empty
 * value, and only the browser can tell that from no date. It then refuses to submit.
 */
export default function DateField({ value, onValue, ...field }: Props) {
  const { t } = useTranslation()
  const line = useRef<HTMLDivElement>(null)
  return (
    <div ref={line}>
      <Field
        {...field}
        optional
        type="date"
        // The same limits as ExpiryDate in backend/app/schemas/batch.py.
        min="2000-01-01"
        max="2099-12-31"
        value={value}
        onValue={onValue}
      >
        {value && (
          <Button
            type="button"
            variant="outline"
            size="icon"
            aria-label={t('packs.clearDate')}
            onClick={() => {
              onValue('')
              // This button goes away, and the focus with it.
              line.current?.querySelector('input')?.focus()
            }}
          >
            <XIcon aria-hidden />
          </Button>
        )}
      </Field>
    </div>
  )
}
