import { Button, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle } from '@mui/material'
import type { UnsentAtSignOut } from '@/services/sync/unsentByOwner'
import { t } from '@/i18n'
import { describeUnsent } from '@/utils/describeUnsent'

/**
 * Shown before a sign-out when this person's work has not reached the server (backend roadmap §62,
 * §81). Sign-out deletes nothing and work is sent only under its owner's session, so they are told
 * what waits for them rather than being stopped. Others' work is one quiet line, and never a reason
 * for the dialog.
 */
export function SignOutDialog({
  unsent,
  onCancel,
  onConfirm
}: {
  /** Null keeps the dialog closed. */
  unsent: UnsentAtSignOut | null
  onCancel: () => void
  onConfirm: () => void
}) {
  return (
    <Dialog open={unsent != null} onClose={onCancel} aria-labelledby="sign-out-title" dir="rtl">
      <DialogTitle id="sign-out-title">خروج با کارهای ارسال‌نشده</DialogTitle>
      <DialogContent>
        {unsent && (
          <DialogContentText>
            {(unsent.own ? t.unsent.atSignOut : t.unsent.atSignOutDevice)(describeUnsent(unsent.counts))}
          </DialogContentText>
        )}
        {unsent?.othersWaiting && (
          <DialogContentText variant="caption" sx={{ mt: 1.5 }}>{t.unsent.othersToo}</DialogContentText>
        )}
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
