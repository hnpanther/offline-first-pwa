import { Button, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle } from '@mui/material'

export const DISCARD_DRAFT_CONFIRM = 'این پیش‌نویس لغو شود؟ اگر روی سرور باشد، آنجا هم حذف می‌شود.'

/**
 * Shown before a draft is discarded. The sentence is the decision: a draft that already reached
 * the server is deleted there as well. Submitted work is not offered this button.
 */
export function DiscardDraftDialog({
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
    <Dialog open={open} onClose={busy ? undefined : onCancel} aria-labelledby="discard-draft-title">
      <DialogTitle id="discard-draft-title">لغو پیش‌نویس</DialogTitle>
      <DialogContent>
        <DialogContentText>{DISCARD_DRAFT_CONFIRM}</DialogContentText>
      </DialogContent>
      <DialogActions>
        <Button onClick={onCancel} disabled={busy}>انصراف</Button>
        <Button color="error" variant="contained" onClick={onConfirm} disabled={busy}>
          لغو پیش‌نویس
        </Button>
      </DialogActions>
    </Dialog>
  )
}
