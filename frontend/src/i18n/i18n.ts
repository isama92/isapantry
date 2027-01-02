import i18n from 'i18next'
import { initReactI18next } from 'react-i18next'
import { ELISIONS } from './elision'
import { DEFAULT_LANGUAGE, isLanguage, LANGUAGES, type Language } from './languages'
import en from './locales/en.json'
import it from './locales/it.json'

const STORAGE_KEY = 'isapantry-language'

function storedLanguage(): Language {
  const stored = localStorage.getItem(STORAGE_KEY)
  return isLanguage(stored) ? stored : DEFAULT_LANGUAGE
}

i18n.on('languageChanged', (language) => {
  document.documentElement.lang = language
})

void i18n.use(initReactI18next).init({
  resources: { en: { translation: en }, it: { translation: it } },
  lng: storedLanguage(),
  fallbackLng: DEFAULT_LANGUAGE,
  supportedLngs: LANGUAGES.map((language) => language.id),
  // React escapes values already.
  interpolation: { escapeValue: false },
  // The texts are in the bundle, so there is nothing to wait for.
  react: { useSuspense: false },
})

for (const [word, format] of ELISIONS) i18n.services.formatter?.add(word, format)

/** Changes the language and remembers it in this browser, also for the login page. */
export function changeLanguage(language: Language): Promise<unknown> {
  localStorage.setItem(STORAGE_KEY, language)
  return i18n.changeLanguage(language)
}

export default i18n

// Makes a key that is not in en.json a type error.
declare module 'i18next' {
  interface CustomTypeOptions {
    defaultNS: 'translation'
    resources: { translation: typeof en }
  }
}
