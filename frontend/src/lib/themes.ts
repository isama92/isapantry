// The same sets as Theme and Accent in backend/app/schemas/user.py. The colours are in index.css.
export const THEMES = [
  { id: 'latte', label: 'Latte', dark: false, accents: true },
  { id: 'frappe', label: 'Frappé', dark: true, accents: true },
  { id: 'macchiato', label: 'Macchiato', dark: true, accents: true },
  { id: 'mocha', label: 'Mocha', dark: true, accents: true },
] as const satisfies readonly {
  id: string
  label: string
  dark: boolean
  /** Whether people can choose an accent with it. */
  accents: boolean
}[]
export type Theme = (typeof THEMES)[number]['id']

/** Saved like a theme, but it is Latte or Mocha, whatever the device is set to. */
export const DEVICE = 'device'
export type ThemeChoice = Theme | typeof DEVICE

export const ACCENTS = [
  'rosewater',
  'flamingo',
  'pink',
  'mauve',
  'red',
  'maroon',
  'peach',
  'yellow',
  'green',
  'teal',
  'sky',
  'sapphire',
  'blue',
  'lavender',
] as const
export type Accent = (typeof ACCENTS)[number]

// For everybody who has not chosen. Also in public/theme-init.js, and the accent in index.css.
export const DEFAULT_THEME: Theme = 'latte'
export const DEFAULT_ACCENT: Accent = 'flamingo'

export const isThemeChoice = (value: unknown): value is ThemeChoice =>
  value === DEVICE || THEMES.some(({ id }) => id === value)
export const isAccent = (value: unknown): value is Accent => ACCENTS.some((id) => id === value)
