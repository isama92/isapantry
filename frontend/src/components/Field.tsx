import { useId, type ComponentProps, type ReactNode } from 'react'
import FormError from '@/components/FormError'
import Optional from '@/components/Optional'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

type Props = Omit<ComponentProps<typeof Input>, 'id' | 'onChange'> & {
  label: string
  hint?: string
  /** Says so next to the label. */
  optional?: boolean
  /** What is wrong with the value, in place of the hint. */
  error?: string | null
  /** In front of the input. */
  before?: ReactNode
  /** Next to the input, such as what an amount is measured in. */
  children?: ReactNode
  onValue?: (value: string) => void
}

export default function Field({
  label,
  hint,
  optional,
  error,
  onValue,
  before,
  children,
  ...input
}: Props) {
  const id = useId()
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={id}>
        {label}
        {optional && <Optional />}
      </Label>
      <div className="flex items-center gap-2">
        {before}
        <Input
          id={id}
          aria-invalid={Boolean(error)}
          aria-describedby={(error ?? hint) && `${id}-hint`}
          onChange={(event) => onValue?.(event.target.value)}
          {...input}
        />
        {children}
      </div>
      {error && (
        <div id={`${id}-hint`} className="text-sm">
          <FormError>{error}</FormError>
        </div>
      )}
      {hint && !error && (
        <p id={`${id}-hint`} className="text-sm text-muted-foreground">
          {hint}
        </p>
      )}
    </div>
  )
}
