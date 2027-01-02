import { useCallback, useEffect, useRef, useState } from 'react'
import {
  Alert, Box, Button, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogContentText,
  DialogTitle, MenuItem, Stack, TextField, Typography
} from '@mui/material'
import SendIcon from '@mui/icons-material/Send'
import { DateTimeFieldInput } from '@/components/forms/DateTimeFieldInput'
import {
  fetchRecordActions, type ActionButtonDto, type ActionQuestionDto, type ActionRequestDto, type RecordActionsDto
} from '@/services/api/recordActions'
import { useAppStore } from '@/store'
import { hasPermission } from '@/types/auth'
import { canReachServer } from '@/utils/connectivity'
import { parseDateTimeEpoch } from '@/utils/dateTimeValue'
import { formatJalaliDateTime } from '@/utils/formatDate'
import { answerProblems, pressOnce, requestStateColor, settlePresses } from '@/utils/recordActions'
import { errorMessageFa } from '@/utils/storageError'

interface RecordActionsPanelProps {
  /** The record's own address in the API; undefined until the server holds the record. */
  path?: string
  /** What the signed-in user needs to read the buttons of this kind of record. */
  permission: string
}

/**
 * The buttons to other systems of one submitted record, and the requests made from it (backend V89).
 *
 * Shown only for a record the server already holds, and read from the server each time: which button
 * this person has is the server's answer. Without a connection a button stays visible, disabled and
 * with the reason, and nothing is queued: a work order raised an hour later is another work order.
 * A record with no button and no request shows nothing at all.
 */
export function RecordActionsPanel({ path, permission }: RecordActionsPanelProps) {
  const allowed = useAppStore(s => hasPermission(s.authSession, permission))
  if (!path || !allowed) return null
  return <Loaded key={path} path={path} />
}

function Loaded({ path }: { path: string }) {
  const online = useAppStore(s => canReachServer(s.isOnline, s.serverReachable))
  const [view, setView] = useState<RecordActionsDto | null>(null)
  const [stale, setStale] = useState(false)
  const [pressed, setPressed] = useState<ActionButtonDto | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [unsent, setUnsent] = useState<string[]>([])
  const request = useRef<AbortController | null>(null)

  const load = useCallback(async () => {
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    try {
      const next = await fetchRecordActions(path, controller.signal)
      if (controller.signal.aborted) return
      // Shown before it is forgotten: the notice is the only word of a press the tablet closed on.
      const settled = await settlePresses(path, next)
      if (settled.made.length > 0) setMessage(madeEarlier(settled.made))
      if (!controller.signal.aborted) {
        setView(next)
        setUnsent(settled.unsent)
        setStale(false)
      }
    } catch {
      if (!controller.signal.aborted) setStale(true)
    }
  }, [path])

  useEffect(() => {
    if (online) void load()
    return () => request.current?.abort()
  }, [online, load])

  if (!view || (view.buttons.length === 0 && view.requests.length === 0)) return null

  return (
    <Box component="section" aria-label="ارتباط با سامانه‌های دیگر" data-testid="record-actions"
      sx={{ border: 1, borderColor: 'divider', borderRadius: 1, p: 1.25, my: 2, minWidth: 0 }}>
      <Typography variant="subtitle2" sx={{ mb: 1 }}>ارتباط با سامانه‌های دیگر</Typography>
      {view.buttons.length > 0 && (
        <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
          {view.buttons.map(button => (
            <Button key={button.id} type="button" size="small" variant="outlined" startIcon={<SendIcon />}
              disabled={!online || button.openRequest != null} data-action={button.id}
              onClick={() => { setMessage(null); setPressed(button) }}>
              {button.label}
            </Button>
          ))}
        </Stack>
      )}
      {!online && view.buttons.length > 0 && (
        <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 0.75 }}>
          این دکمه‌ها فقط هنگام اتصال به سرور کار می‌کنند.
        </Typography>
      )}
      {online && view.buttons.filter(b => b.openRequest).map(b => (
        <Typography key={b.id} variant="caption" color="text.secondary" component="p" sx={{ mt: 0.75 }}>
          «{b.label}» یک درخواست باز دارد ({b.openRequest?.number}).
        </Typography>
      ))}
      {view.buttons.filter(b => unsent.includes(String(b.id))).map(b => (
        <Alert key={b.id} severity="warning" sx={{ mt: 1 }} data-testid="unsent-press">
          ارسال قبلی «{b.label}» بی‌پاسخ ماند و در سرور ثبت نشده است. اگر هنوز لازم است، دوباره بفرستید.
        </Alert>
      ))}
      {message && <Alert severity="success" sx={{ mt: 1 }} onClose={() => setMessage(null)}>{message}</Alert>}
      {stale && online && (
        <Alert severity="warning" sx={{ mt: 1 }} action={<Button type="button" size="small" onClick={() => void load()}>تلاش دوباره</Button>}>
          دریافت وضعیت درخواست‌ها ممکن نشد.
        </Alert>
      )}
      {view.requests.length > 0 && (
        <Stack spacing={0.75} sx={{ mt: 1.25 }}>
          {view.requests.map(made => <RequestLine key={made.id} made={made} />)}
          <Button type="button" size="small" disabled={!online} onClick={() => void load()} sx={{ alignSelf: 'flex-start' }}>
            به‌روزرسانی وضعیت
          </Button>
        </Stack>
      )}
      {pressed && (
        <PressDialog path={path} button={pressed} online={online}
          onClose={() => { setPressed(null); void load() }}
          onMade={(made, alreadyMade) => {
            setPressed(null)
            setMessage(alreadyMade
              ? madeEarlier([made])
              : `درخواست با شمارهٔ ${made.number} ثبت شد.`)
            void load()
          }} />
      )}
    </Box>
  )
}

function madeEarlier(made: ActionRequestDto[]): string {
  return `درخواست قبلی شما با شمارهٔ ${made.map(r => r.number).join('، ')} ثبت شده بود؛ درخواست تازه‌ای فرستاده نشد.`
}

function RequestLine({ made }: { made: ActionRequestDto }) {
  return (
    <Box sx={{ borderTop: 1, borderColor: 'divider', pt: 0.75, minWidth: 0 }} data-request={made.state}>
      <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75, alignItems: 'center' }}>
        <Typography variant="body2">{made.label}</Typography>
        <Chip size="small" label={made.stateLabel} color={requestStateColor(made.state)} />
        {made.outdated && <Chip size="small" variant="outlined" color="warning" label="پیش از آخرین تغییر" />}
      </Box>
      <Typography variant="caption" color="text.secondary" component="p" sx={{ overflowWrap: 'anywhere' }}>
        <bdi>{made.number}</bdi> · {formatJalaliDateTime(made.requestedAt)}
        {made.requestedBy ? ` · ${made.requestedBy}` : ''}
        {made.externalId ? <> · شمارهٔ {made.targetName}: <bdi>{made.externalId}</bdi></> : null}
      </Typography>
      {made.message && <Typography variant="caption" component="p" sx={{ overflowWrap: 'anywhere' }}>{made.message}</Typography>}
    </Box>
  )
}

function PressDialog({ path, button, online, onClose, onMade }: {
  path: string
  button: ActionButtonDto
  online: boolean
  onClose: () => void
  onMade: (made: ActionRequestDto, alreadyMade: boolean) => void
}) {
  const [answers, setAnswers] = useState<Record<string, string>>({})
  const [checked, setChecked] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const problems = checked ? answerProblems(button.questions, answers) : {}
  const answer = (key: string, value: string) => setAnswers(previous => ({ ...previous, [key]: value }))

  const send = async () => {
    setChecked(true)
    if (Object.keys(answerProblems(button.questions, answers)).length > 0) return
    setBusy(true)
    setError(null)
    try {
      const { request, alreadyMade } = await pressOnce(path, button.id, answers)
      onMade(request, alreadyMade)
    } catch (err) {
      setError(errorMessageFa(err, 'ارسال ممکن نشد؛ دوباره تلاش کنید.'))
      setBusy(false)
    }
  }

  // No <form>: a React submit bubbles through the portal into the asset's own form behind this.
  return (
    <Dialog open onClose={busy ? undefined : onClose} fullWidth maxWidth="sm" dir="rtl">
      <DialogTitle>{button.label}</DialogTitle>
      <DialogContent>
        <DialogContentText sx={{ mb: 1.5 }}>این درخواست به «{button.targetName}» فرستاده می‌شود.</DialogContentText>
        <Stack spacing={2}>
          {button.questions.map(question => (
            <QuestionInput key={question.key} question={question} value={answers[question.key] ?? ''}
              problem={problems[question.key]} onChange={value => answer(question.key, value)} />
          ))}
        </Stack>
        {button.sentFields.length > 0 && (
          <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 1.5 }}>
            این مقدارها همراه درخواست فرستاده می‌شود: {button.sentFields.join('، ')}
          </Typography>
        )}
        {error && <Alert severity="error" sx={{ mt: 1.5 }}>{error}</Alert>}
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button type="button" onClick={onClose} disabled={busy}>انصراف</Button>
        <Button type="button" variant="contained" onClick={() => void send()} disabled={busy || !online}
          startIcon={busy ? <CircularProgress size={16} color="inherit" /> : <SendIcon />}>
          ارسال
        </Button>
      </DialogActions>
    </Dialog>
  )
}

function QuestionInput({ question, value, problem, onChange }: {
  question: ActionQuestionDto
  value: string
  problem?: string
  onChange: (value: string) => void
}) {
  if (question.kind === 'DATE') {
    return (
      <DateTimeFieldInput label={question.label} required={question.required} error={problem}
        value={value ? { type: 'datetime', epochMs: Number(value) } : null}
        onChange={next => onChange(String(parseDateTimeEpoch(next) ?? ''))} />
    )
  }
  const shared = {
    label: question.label, required: question.required, value, error: !!problem, helperText: problem,
    size: 'small' as const, fullWidth: true,
    onChange: (event: React.ChangeEvent<HTMLInputElement>) => onChange(event.target.value)
  }
  if (question.kind === 'CHOICE') {
    return (
      <TextField select {...shared}>
        <MenuItem value="">—</MenuItem>
        {(question.choices ?? []).map(choice => <MenuItem key={choice} value={choice}>{choice}</MenuItem>)}
      </TextField>
    )
  }
  return (
    <TextField {...shared} multiline={question.kind === 'LONG_TEXT'} minRows={question.kind === 'LONG_TEXT' ? 3 : undefined}
      inputProps={{
        maxLength: question.kind === 'NUMBER' ? 30 : question.maxLength ?? undefined,
        ...(question.kind === 'NUMBER' ? { inputMode: 'decimal' as const, dir: 'ltr' } : {})
      }} />
  )
}
