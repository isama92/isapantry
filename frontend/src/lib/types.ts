import type { Language } from '@/i18n/languages'

export type User = {
  id: number
  email: string
  first_name: string
  last_name: string
  is_admin: boolean
  status: 'active' | 'disabled'
  language: Language | null
}

export type Page<T> = {
  items: T[]
  total: number
  page: number
  page_size: number
}
