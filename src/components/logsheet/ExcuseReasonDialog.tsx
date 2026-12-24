import { useEffect, useState } from 'react'
import {
  Alert,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  MenuItem,
  TextField
} from '@mui/material'
import type { ExcuseReasonOption } from '@/types'
import { MAX_EXCUSE_COMMENT } from '@/utils/roundExcuse'

export type ExcuseDialogKind = 'NOT_DONE' | 'UNFINISHED'

export interface GivenReason {
  reasonCode: string
  reasonLabel: string
  comment?: string
}

const WORDING: Record<ExcuseDialogKind, { title: string; text: string; confirm: string }> = {
  NOT_DONE: {
    title: 'نتوانستم انجام دهم',
    text: 'دلیل را انتخاب کنید تا سرپرست تصمیم بگیرد. مقدارهایی که تا اینجا ثبت کرده‌اید حذف نمی‌شوند و تا پایان مهلت می‌توانید کار را ادامه دهید.',
    confirm: 'ثبت دلیل'
  },
  UNFINISHED: {
    title: 'پایان ناتمام با دلیل',
    text: 'لاگ‌شیت با همین مقدارها ثبت نهایی می‌شود و مقدارها معتبرند. سرپرست دلیل را می‌بیند و درباره‌اش تصمیم می‌گیرد.',
    confirm: 'ثبت نهایی با این دلیل'
  }
}

/** Asks why a round was not done, or why it is being finished with work left. */
export function ExcuseReasonDialog({
  kind,
  reasons,
  notice,
  offline,
  busy,
  onCancel,
  onConfirm
}: {
  /** Null keeps the dialog closed. */
  kind: ExcuseDialogKind | null
  reasons: ExcuseReasonOption[]
  /** How much of the round is left, when anything is. */
  notice?: string | null
  offline: boolean
  busy: boolean
  onCancel: () => void
  onConfirm: (reason: GivenReason) => void
}) {
  const [code, setCode] = useState('')
  const [comment, setComment] = useState('')
  useEffect(() => {
    if (kind) {
      setCode('')
      setComment('')
    }
  }, [kind])

  const chosen = reasons.find(reason => reason.code === code)
  const needsComment = !!chosen?.needsComment && comment.trim() === ''
  const wording = WORDING[kind ?? 'NOT_DONE']

  return (
    <Dialog
      open={kind != null}
      onClose={busy ? undefined : onCancel}
      dir="rtl"
      fullWidth
      maxWidth="xs"
      aria-labelledby="excuse-title"
    >
      <DialogTitle id="excuse-title">{wording.title}</DialogTitle>
      <DialogContent>
        <DialogContentText variant="body2" sx={{ mb: 2 }}>{wording.text}</DialogContentText>
        {notice && <Alert severity="info" sx={{ mb: 2 }}>{notice}</Alert>}
        <TextField
          select
          fullWidth
          required
          label="دلیل"
          value={code}
          onChange={event => setCode(event.target.value)}
          sx={{ mt: 0.5, mb: 2 }}
        >
          {reasons.map(reason => (
            <MenuItem key={reason.code} value={reason.code}>{reason.label}</MenuItem>
          ))}
        </TextField>
        <TextField
          fullWidth
          multiline
          minRows={2}
          maxRows={5}
          required={!!chosen?.needsComment}
          label={chosen?.needsComment ? 'توضیح' : 'توضیح (اختیاری)'}
          value={comment}
          onChange={event => setComment(event.target.value)}
          helperText={needsComment ? 'برای این دلیل، توضیح لازم است.' : undefined}
          inputProps={{ maxLength: MAX_EXCUSE_COMMENT }}
        />
        {offline && (
          <Alert severity="info" sx={{ mt: 2 }}>
            اتصال به سرور برقرار نیست؛ روی همین دستگاه می‌ماند و با اتصال ارسال می‌شود.
          </Alert>
        )}
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button type="button" onClick={onCancel} disabled={busy}>انصراف</Button>
        <Button
          type="button"
          variant="contained"
          disabled={busy || !chosen || needsComment}
          onClick={() => chosen && onConfirm({
            reasonCode: chosen.code,
            reasonLabel: chosen.label,
            comment: comment.trim() || undefined
          })}
        >
          {wording.confirm}
        </Button>
      </DialogActions>
    </Dialog>
  )
}
