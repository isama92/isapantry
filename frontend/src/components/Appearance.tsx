import { CheckIcon } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useAuth } from '@/auth/useAuth'
import FormError from '@/components/FormError'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Label } from '@/components/ui/label'
import {
  NativeSelect,
  NativeSelectOptGroup,
  NativeSelectOption,
} from '@/components/ui/native-select'
import i18n from '@/i18n/i18n'
import { LANGUAGES } from '@/i18n/languages'
import { errorMessage } from '@/lib/api'
import { useTheme } from '@/lib/theme'
import { ACCENTS, DEFAULT_THEME, DEVICE, THEMES } from '@/lib/themes'
import type { ProfileChange, User } from '@/lib/types'

/** The language, the theme and its accent. Each is saved as soon as it is chosen. */
export default function Appearance() {
  const { saveProfile } = useAuth()
  const { t, i18n: current } = useTranslation()
  const { chosen, accent, accents } = useTheme()
  const id = useId()
  const [error, setError] = useState<string | null>(null)
  const open = useRef(true)

  useEffect(() => {
    open.current = true
    return () => void (open.current = false)
  }, [])

  async function save(change: ProfileChange, done: () => string) {
    setError(null)
    try {
      if (await saveProfile(change)) toast.success(done(), { id: 'appearance' })
    } catch (err) {
      setError(errorMessage(err))
      // On another page the colours change back as well, and that needs a reason.
      if (!open.current) toast.error(t('profile.appearanceFailed'), { id: 'appearance' })
    }
  }

  const choose = (change: ProfileChange) => void save(change, () => t('profile.appearanceSaved'))

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>{t('profile.appearance')}</h2>
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-5">
        <div className="flex flex-col gap-2">
          <Label htmlFor={`${id}-language`}>{t('profile.language')}</Label>
          <NativeSelect
            id={`${id}-language`}
            className="w-full"
            value={current.language}
            onChange={(event) =>
              void save(
                { language: event.target.value as User['language'] },
                // Not `t`, which still has the previous language here.
                () => i18n.t('profile.languageSaved'),
              )
            }
          >
            {LANGUAGES.map(({ id: language, label }) => (
              <NativeSelectOption key={language} value={language}>
                {label}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor={`${id}-theme`}>{t('profile.theme')}</Label>
          <NativeSelect
            id={`${id}-theme`}
            className="w-full"
            value={chosen.theme ?? DEFAULT_THEME}
            onChange={(event) => choose({ theme: event.target.value })}
          >
            <NativeSelectOption value={DEVICE}>{t('profile.themeDevice')}</NativeSelectOption>
            {[false, true].map((dark) => (
              <NativeSelectOptGroup
                key={String(dark)}
                label={dark ? t('profile.themeDark') : t('profile.themeLight')}
              >
                {THEMES.filter((theme) => theme.dark === dark).map((theme) => (
                  <NativeSelectOption key={theme.id} value={theme.id}>
                    {theme.label}
                  </NativeSelectOption>
                ))}
              </NativeSelectOptGroup>
            ))}
          </NativeSelect>
        </div>
        {accents && (
          <fieldset>
            <legend className="mb-2 flex w-full justify-between gap-3 leading-none font-semibold">
              {t('profile.accent')}
              {/* In words too, because some of them look alike. */}
              <span aria-hidden className="font-normal text-muted-foreground">
                {t(`profile.accents.${accent}`)}
              </span>
            </legend>
            <div className="grid grid-cols-[repeat(auto-fill,minmax(2.75rem,1fr))] gap-y-1">
              {ACCENTS.map((option) => (
                <label
                  key={option}
                  title={t(`profile.accents.${option}`)}
                  className="group grid h-11 cursor-pointer place-items-center"
                >
                  <input
                    type="radio"
                    name={`${id}-accent`}
                    value={option}
                    className="sr-only"
                    checked={option === accent}
                    onChange={() => choose({ accent_color: option })}
                  />
                  <span className="sr-only">{t(`profile.accents.${option}`)}</span>
                  <span
                    aria-hidden
                    className="grid size-9 place-items-center rounded-full border-[1.5px] border-input ring-ring ring-offset-2 ring-offset-card group-has-checked:ring-2 group-has-focus-visible:outline-3 group-has-focus-visible:outline-offset-5"
                    style={{
                      background: `var(--ctp-${option})`,
                      color: `var(--ctp-${option}-on, var(--on-accent))`,
                    }}
                  >
                    {option === accent && <CheckIcon className="size-5" strokeWidth={3} />}
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
        )}
        <FormError>{error}</FormError>
      </CardContent>
    </Card>
  )
}
