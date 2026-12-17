import { Button, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle } from '@mui/material'

/** The device-wide counts `wipeInventory()` returns; only the ones that are operator work. */
export interface UnsentAtSignOut {
  rounds: number
  archives: number
  forms: number
  files: number
  nfc: number
}

export function totalUnsent(inventory: UnsentAtSignOut): number {
  return inventory.rounds + inventory.archives + inventory.forms + inventory.files + inventory.nfc
}

/**
 * The sentence shown before a sign-out when this device still holds work the server has not
 * received (backend roadmap §62, «an unsent count at sign-out»).
 *
 * <p>Sign-out deletes nothing, and each operator's work is sent only under their own session — so
 * the operator is told how much is waiting and that it waits for them, rather than being stopped.
 * The counts are the whole device's, every operator's, because that is what a shift lead handing a
 * tablet over needs to know.
 */
export function describeUnsentAtSignOut(inventory: UnsentAtSignOut): string {
  const parts: string[] = []
  const rounds = inventory.rounds + inventory.archives
  if (rounds > 0) parts.push(`${rounds} لاگ‌شیت`)
  if (inventory.forms > 0) parts.push(`${inventory.forms} فرم`)
  if (inventory.files > 0) parts.push(`${inventory.files} فایل پیوست`)
  if (inventory.nfc > 0) parts.push(`${inventory.nfc} گزارش خرابی NFC`)
  return (
    `روی این دستگاه ${parts.join('، ')} هنوز به سرور نرسیده است. ` +
    'خروج چیزی را پاک نمی‌کند: کار هر کاربر پس از ورود دوبارهٔ همان کاربر و اتصال به سرور ارسال می‌شود. ' +
    'اگر می‌توانید، پیش از خروج صبر کنید تا ارسال کامل شود.'
  )
}

export function SignOutDialog({
  inventory,
  onCancel,
  onConfirm
}: {
  /** Null keeps the dialog closed. */
  inventory: UnsentAtSignOut | null
  onCancel: () => void
  onConfirm: () => void
}) {
  return (
    <Dialog open={inventory != null} onClose={onCancel} aria-labelledby="sign-out-title" dir="rtl">
      <DialogTitle id="sign-out-title">خروج با کارهای ارسال‌نشده</DialogTitle>
      <DialogContent>
        <DialogContentText>{inventory ? describeUnsentAtSignOut(inventory) : ''}</DialogContentText>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onCancel}>ماندن</Button>
        <Button color="error" variant="contained" onClick={onConfirm}>
          خروج
        </Button>
      </DialogActions>
    </Dialog>
  )
}
