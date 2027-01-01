// The same set as the Language literal in backend/app/schemas/user.py.
export type Language = 'en' | 'it'

// Each language in its own name, so that people can find theirs.
export const LANGUAGES: readonly { id: Language; label: string }[] = [
  { id: 'en', label: 'English' },
  { id: 'it', label: 'Italiano' },
]

export const DEFAULT_LANGUAGE: Language = 'en'

export function isLanguage(value: unknown): value is Language {
  return LANGUAGES.some((language) => language.id === value)
}
