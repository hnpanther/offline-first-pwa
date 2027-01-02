import { Alert, Button, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle } from '@mui/material'
import { t } from '@/i18n'
import type { AttachmentKind } from '@/types'

export const FINAL_SUBMIT_CONFIRM =
  'آیا از ارسال نهایی این فرم مطمئن هستید؟ پس از ارسال نهایی، فرم دیگر قابل ویرایش نیست' +
  ' مگر اینکه سرپرست آن را بازگشایی کند. اگر اکنون به سرور وصل نباشید، با اتصال بعدی ارسال می‌شود.'

const KIND_LABEL: Record<AttachmentKind, string> = { IMAGE: 'عکس', VIDEO: 'ویدئو', AUDIO: 'صدای ضبط‌شده' }

/** «۲ عکس و ۱ ویدئو», or null when every file here is named by an answer. */
export function unusedCapturesText(kinds: AttachmentKind[]): string | null {
  if (kinds.length === 0) return null
  const files = (Object.keys(KIND_LABEL) as AttachmentKind[])
    .map(kind => [kinds.filter(k => k === kind).length, KIND_LABEL[kind]] as const)
    .filter(([count]) => count > 0)
    .map(([count, label]) => `${count.toLocaleString('fa-IR')} ${label}`)
    .join(' و ')
  return t.forms.unusedCaptures.replace('{{files}}', files)
}

/**
 * Shown before a form filing is finalised — the same question the log-sheet fill page asks
 * before its final submit. The filing has already passed validation when this opens, so the
 * dialog never stands between the operator and an error they need to fix; it only asks whether
 * they meant to close the filing, which after this is editable again only through a reopen.
 */
export function FinalSubmitDialog({
  open,
  busy,
  unusedCaptures = [],
  onCancel,
  onConfirm
}: {
  open: boolean
  busy?: boolean
  /** The kinds of the files captured here that no answer names; the submit removes them (issue S-58). */
  unusedCaptures?: AttachmentKind[]
  onCancel: () => void
  onConfirm: () => void
}) {
  const unused = unusedCapturesText(unusedCaptures)
  return (
    <Dialog open={open} onClose={busy ? undefined : onCancel} aria-labelledby="final-submit-title" dir="rtl">
      <DialogTitle id="final-submit-title">ارسال نهایی فرم</DialogTitle>
      <DialogContent>
        <DialogContentText>{FINAL_SUBMIT_CONFIRM}</DialogContentText>
        {unused && <Alert severity="warning" sx={{ mt: 2 }}>{unused}</Alert>}
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onCancel} disabled={busy}>انصراف</Button>
        <Button color="success" variant="contained" onClick={onConfirm} disabled={busy}>
          تأیید ارسال نهایی
        </Button>
      </DialogActions>
    </Dialog>
  )
}
