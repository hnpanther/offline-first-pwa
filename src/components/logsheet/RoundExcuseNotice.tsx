import { Alert, Button, Typography } from '@mui/material'
import type { LogSheet, RoundExcuse } from '@/types'
import { excuseView } from '@/utils/roundExcuse'
import { formatJalaliDateTime } from '@/utils/formatDate'

const KIND: Record<RoundExcuse['kind'], string> = {
  NOT_DONE: 'انجام نشد',
  UNFINISHED: 'پایان ناتمام'
}

const VERDICT: Record<RoundExcuse['state'], { severity: 'info' | 'success' | 'error'; text: string }> = {
  REQUESTED: { severity: 'info', text: 'در انتظار تصمیم سرپرست' },
  APPROVED: { severity: 'success', text: 'سرپرست این عذر را موجه دانست' },
  REJECTED: { severity: 'error', text: 'سرپرست این عذر را نپذیرفت' }
}

/** The reason given for this round, where it stands, and what the supervisor answered. */
export function RoundExcuseNotice({ sheet, sessionUserId, onSeen }: {
  sheet: LogSheet
  sessionUserId: string | null
  /** The operator has read the refusal and lets the reason go. Until then it is counted and kept. */
  onSeen?: () => void
}) {
  const view = excuseView(sheet, sessionUserId)
  if (!view) return null

  if (view.stage === 'waiting') {
    return (
      <Alert severity="warning" sx={{ mb: 2 }} data-testid="round-excuse">
        دلیل شما ثبت شد و در انتظار ارسال به سرور است: <strong>{view.reasonLabel}</strong>
        {view.comment && <Typography variant="body2">{view.comment}</Typography>}
      </Alert>
    )
  }
  if (view.stage === 'refused') {
    return (
      <Alert
        severity="error"
        sx={{ mb: 2 }}
        data-testid="round-excuse"
        action={onSeen && <Button color="inherit" size="small" onClick={onSeen}>متوجه شدم</Button>}
      >
        سرور دلیل «{view.reasonLabel}» را نپذیرفت{view.error ? `: ${view.error}` : '.'}
      </Alert>
    )
  }

  const { excuse } = view
  // Said together with a completion that is still on this tablet: nobody is deciding it yet.
  const unsent = sheet.status === 'submitted' && sheet.syncStatus !== 'synced'
  const verdict = VERDICT[excuse.state] ?? VERDICT.REQUESTED
  return (
    <Alert severity={verdict.severity} sx={{ mb: 2 }} data-testid="round-excuse">
      <strong>{KIND[excuse.kind] ?? KIND.NOT_DONE} — {excuse.reasonLabel}</strong>
      {excuse.comment && <Typography variant="body2">{excuse.comment}</Typography>}
      <Typography variant="body2">
        {unsent ? 'همراه لاگ‌شیت ارسال می‌شود' : verdict.text}
        {!unsent && excuse.decidedAt ? ` (${formatJalaliDateTime(excuse.decidedAt)})` : ''}
      </Typography>
      {excuse.decisionComment && <Typography variant="body2">توضیح سرپرست: {excuse.decisionComment}</Typography>}
    </Alert>
  )
}
