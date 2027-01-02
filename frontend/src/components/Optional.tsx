import { useTranslation } from 'react-i18next'

/** After the label of a field that may stay empty. */
export default function Optional() {
  const { t } = useTranslation()
  return <span className="font-normal text-muted-foreground"> {t('common.optional')}</span>
}
