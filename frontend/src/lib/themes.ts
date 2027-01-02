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

export const DEFAULT_ACCENT: Accent = 'blue'

export const isTheme = (value: unknown): value is Theme => THEMES.some(({ id }) => id === value)
export const isAccent = (value: unknown): value is Accent => ACCENTS.some((id) => id === value)
