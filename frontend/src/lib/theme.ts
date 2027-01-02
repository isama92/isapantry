import { useSyncExternalStore } from 'react'
import {
  DEFAULT_ACCENT,
  DEFAULT_THEME,
  DEVICE,
  isAccent,
  isThemeChoice,
  THEMES,
  type Accent,
  type ThemeChoice,
} from './themes'

/** What somebody chose. Null is no choice, which shows the default. */
export type Appearance = { theme: ThemeChoice | null; accent: Accent | null }

// Also in public/theme-init.js, which puts both on the page before this file is loaded.
const THEME_KEY = 'isapantry-theme'
const ACCENT_KEY = 'isapantry-accent'

const device = window.matchMedia('(prefers-color-scheme: dark)')
const listeners = new Set<() => void>()

// From an account or from storage, where a newer version may have written something else.
const known = (theme: unknown, accent: unknown): Appearance => ({
  theme: isThemeChoice(theme) ? theme : null,
  accent: isAccent(accent) ? accent : null,
})

function read(): Appearance {
  try {
    return known(localStorage.getItem(THEME_KEY), localStorage.getItem(ACCENT_KEY))
  } catch {
    return known(null, null)
  }
}

function remember(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key)
    else localStorage.setItem(key, value)
  } catch {
    // Not remembered, but still used for as long as the page is open.
  }
}

function resolve(chosen: Appearance) {
  const theme = chosen.theme ?? DEFAULT_THEME
  const shown = theme === DEVICE ? (device.matches ? 'mocha' : 'latte') : theme
  const { dark, accents } = THEMES.find(({ id }) => id === shown)!
  return { chosen, shown, dark, accents, accent: chosen.accent ?? DEFAULT_ACCENT }
}

let state = resolve(read())

/** What is chosen right now, which another tab may have changed after the account was read. */
export const currentChoice = () => state.chosen

function show(chosen: Appearance) {
  state = resolve(chosen)
  const root = document.documentElement
  root.dataset.theme = state.shown
  root.dataset.accent = state.accent
  root.classList.toggle('dark', state.dark)
  // The status bar of an installed app has the colour of the page.
  const background = getComputedStyle(root).getPropertyValue('--background').trim()
  if (background)
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', background)
  listeners.forEach((listener) => listener())
}

/** Shows it and remembers it in this browser, for the login page and the next first paint. */
export function setAppearance(theme: string | null, accent: string | null) {
  const chosen = known(theme, accent)
  remember(THEME_KEY, chosen.theme)
  remember(ACCENT_KEY, chosen.accent)
  show(chosen)
}

device.addEventListener('change', () => show(state.chosen))
// Another tab changed it, or cleared the storage, which has no key.
window.addEventListener('storage', ({ key }) => {
  if (key === THEME_KEY || key === ACCENT_KEY || key === null) show(read())
})

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

export const useTheme = () => useSyncExternalStore(subscribe, () => state)
