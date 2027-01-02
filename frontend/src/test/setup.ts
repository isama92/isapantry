import '@testing-library/jest-dom/vitest'
import { act, cleanup } from '@testing-library/react'
import { toast } from 'sonner'
import { afterEach, beforeEach, vi } from 'vitest'
import i18n from '@/i18n/i18n'

// jsdom has neither of these, and Radix and sonner call them.
vi.stubGlobal(
  'ResizeObserver',
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
)
window.matchMedia ??= (query: string) =>
  ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} }) as never

// It exists, but only to say that it does nothing.
window.scrollTo = () => {}

beforeEach(async () => {
  localStorage.clear()
  await i18n.changeLanguage('en')
})

afterEach(() => {
  // Toasts live outside React and would show up in the next test.
  act(() => void toast.dismiss())
  cleanup()
  vi.restoreAllMocks()
})
