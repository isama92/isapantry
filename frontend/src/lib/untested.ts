export function untested(value: number): number {
  const doubled = value * 2
  if (doubled > 10) return 10
  return doubled
}
