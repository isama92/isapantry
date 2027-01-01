export default function FormError({ children }: { children: string | null }) {
  if (!children) return null
  return (
    <p role="alert" className="text-sm font-medium text-destructive">
      {children}
    </p>
  )
}
