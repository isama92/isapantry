import { SearchIcon } from 'lucide-react'
import { Input } from '@/components/ui/input'

type Props = {
  /** For screen readers. On the screen the magnifying glass says it. */
  label: string
  placeholder: string
  value: string
  onValue: (value: string) => void
}

/** Searches while somebody types, and stays at the top of the screen. */
export default function SearchField({ label, placeholder, value, onValue }: Props) {
  return (
    <search className="sticky top-[env(safe-area-inset-top)] z-10 -mx-3 -mt-2 bg-background px-3 py-2">
      {/* What scrolls by does not show above the field on a phone with a notch. */}
      <span className="fixed inset-x-0 top-0 h-[env(safe-area-inset-top)] bg-background" />
      <label className="relative block">
        <span className="sr-only">{label}</span>
        <SearchIcon
          aria-hidden
          className="pointer-events-none absolute top-1/2 left-3.5 size-5 -translate-y-1/2 text-muted-foreground"
        />
        <Input
          type="search"
          className="pl-11"
          placeholder={placeholder}
          autoComplete="off"
          enterKeyHint="search"
          maxLength={255}
          value={value}
          onChange={(event) => onValue(event.target.value)}
          // Nothing to send, but it closes the keyboard of a phone.
          onKeyDown={(event) => event.key === 'Enter' && event.currentTarget.blur()}
        />
      </label>
    </search>
  )
}
