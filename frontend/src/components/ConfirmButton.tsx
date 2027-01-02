import { TriangleAlertIcon } from 'lucide-react'
import type { ComponentProps, ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'

type Props = Pick<ComponentProps<typeof Button>, 'variant' | 'size' | 'type' | 'aria-label'> & {
  /** On the button, and again on the one that confirms. */
  label: string
  title: string
  text: string
  onConfirm: () => void
  /** Keeps the confirmation closed off, for as long as `children` asks for something. */
  blocked?: boolean
  onOpen?: () => void
  children?: ReactNode
}

/** A button that asks first. */
export default function ConfirmButton({
  label,
  title,
  text,
  onConfirm,
  blocked,
  onOpen,
  children,
  ...button
}: Props) {
  const { t } = useTranslation()
  return (
    <AlertDialog onOpenChange={(open) => open && onOpen?.()}>
      <AlertDialogTrigger asChild>
        <Button {...button}>{label}</Button>
      </AlertDialogTrigger>
      {/* A long name without spaces would otherwise make the dialog wider than a phone. */}
      <AlertDialogContent className="wrap-anywhere">
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{text}</AlertDialogDescription>
        </AlertDialogHeader>
        {children}
        <AlertDialogFooter>
          <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
          <AlertDialogAction variant={button.variant} disabled={blocked} onClick={onConfirm}>
            {/* Red alone says nothing, because it can be the accent as well. */}
            {button.variant === 'destructive' && <TriangleAlertIcon />}
            {label}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
