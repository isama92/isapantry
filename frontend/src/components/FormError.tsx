import { CircleAlertIcon } from 'lucide-react'

/** With an icon, because red alone says nothing when the accent is red as well. */
export default function FormError({ children }: { children: string | null }) {
  if (!children) return null
  return (
    <p role="alert" className="flex items-start gap-2 font-semibold text-destructive">
      <CircleAlertIcon aria-hidden className="mt-0.5 size-5 shrink-0" />
      <span className="min-w-0 wrap-anywhere">{children}</span>
    </p>
  )
}
