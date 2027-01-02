import { MinusIcon, PlusIcon } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import Field from '@/components/Field'
import { Button } from '@/components/ui/button'
import { isMore, parseAmount, showAmount, stepAmount } from '@/lib/amount'

type Props = {
  label: string
  hint: string
  error: string | null
  /** As it was typed, see `parseAmount`. */
  value: string
  onValue: (value: string) => void
  /** The button for one more stops here. */
  max?: string
  autoFocus?: boolean
}

/** A number of packs, with a button for one more and one less. */
export default function PacksField({ value, onValue, max, ...field }: Props) {
  const { t, i18n } = useTranslation()
  const amount = parseAmount(value)

  function stepButton(step: 1 | -1) {
    // Something that is no amount starts again at one.
    const next = amount || step === 1 ? stepAmount(amount, step) : null
    const impossible = !next || (step === 1 && max !== undefined && isMore(next, max))
    return (
      <Button
        type="button"
        variant="outline"
        size="icon"
        aria-label={step === 1 ? t('packs.more') : t('packs.less')}
        // Not `disabled`, because that takes the focus away from somebody who just pressed it.
        aria-disabled={impossible}
        className="aria-disabled:opacity-50"
        onClick={() => !impossible && onValue(showAmount(next, i18n.language))}
      >
        {step === 1 ? <PlusIcon aria-hidden /> : <MinusIcon aria-hidden />}
      </Button>
    )
  }

  return (
    <Field
      name="quantity"
      inputMode="decimal"
      autoComplete="off"
      enterKeyHint="done"
      className="text-center"
      before={stepButton(-1)}
      value={value}
      onValue={onValue}
      {...field}
    >
      {stepButton(1)}
    </Field>
  )
}
