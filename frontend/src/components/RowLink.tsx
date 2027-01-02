import { ChevronRightIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { CAME_FROM_HERE } from '@/lib/useGoBack'

type Props = {
  to: string
  /** For a page that goes back to this one when it is done. */
  back?: boolean
  children: ReactNode
}

/** One row of a list in a card, which opens a page. */
export default function RowLink({ to, back, children }: Props) {
  return (
    <Link
      to={to}
      state={back ? CAME_FROM_HERE : undefined}
      // The focus goes inside, because the card cuts off what comes outside it.
      className="flex min-h-15 items-center gap-3 px-4 py-3 -outline-offset-3 hover:bg-muted"
    >
      <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1">{children}</span>
      <ChevronRightIcon aria-hidden className="size-5 shrink-0 text-muted-foreground" />
    </Link>
  )
}
