import { useId, type ComponentProps } from 'react'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

type Props = Omit<ComponentProps<typeof Input>, 'id' | 'onChange'> & {
  label: string
  hint?: string
  onValue?: (value: string) => void
}

export default function Field({ label, hint, onValue, ...input }: Props) {
  const id = useId()
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        aria-describedby={hint && `${id}-hint`}
        onChange={(event) => onValue?.(event.target.value)}
        {...input}
      />
      {hint && (
        <p id={`${id}-hint`} className="text-sm text-muted-foreground">
          {hint}
        </p>
      )}
    </div>
  )
}
