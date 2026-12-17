import { Button, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle } from '@mui/material'

export const FINAL_SUBMIT_CONFIRM =
  'آیا از ارسال نهایی این فرم مطمئن هستید؟ پس از ارسال نهایی، فرم دیگر قابل ویرایش نیست' +
  ' مگر اینکه سرپرست آن را بازگشایی کند. اگر اکنون به سرور وصل نباشید، با اتصال بعدی ارسال می‌شود.'

/**
 * Shown before a form filing is finalised — the same question the log-sheet fill page asks
 * before its final submit. The filing has already passed validation when this opens, so the
 * dialog never stands between the operator and an error they need to fix; it only asks whether
 * they meant to close the filing, which after this is editable again only through a reopen.
 */
export function FinalSubmitDialog({
  open,
  busy,
  onCancel,
  onConfirm
}: {
  open: boolean
  busy?: boolean
  onCancel: () => void
  onConfirm: () => void
}) {
  return (
    <Dialog open={open} onClose={busy ? undefined : onCancel} aria-labelledby="final-submit-title" dir="rtl">
      <DialogTitle id="final-submit-title">ارسال نهایی فرم</DialogTitle>
      <DialogContent>
        <DialogContentText>{FINAL_SUBMIT_CONFIRM}</DialogContentText>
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
