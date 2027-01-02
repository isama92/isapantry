import type { ReactNode } from 'react'

type Props = {
  title: string
  /** A new line in it starts a new line on the page. */
  subtitle?: string
  /** A button next to it. */
  children?: ReactNode
}

export default function PageTitle({ title, subtitle, children }: Props) {
  return (
    <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-2">
      <div className="max-w-full min-w-0">
        <h1 className="text-[2rem] leading-tight font-bold tracking-tight wrap-anywhere">
          {title}
        </h1>
        {subtitle && (
          <p className="whitespace-pre-line text-muted-foreground wrap-anywhere">{subtitle}</p>
        )}
      </div>
      {children}
    </header>
  )
}
