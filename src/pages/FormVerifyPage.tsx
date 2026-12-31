import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  CircularProgress,
  Divider,
  FormControl,
  InputAdornment,
  InputLabel,
  MenuItem,
  Select,
  Stack,
  TextField,
  Typography
} from '@mui/material'
import SearchIcon from '@mui/icons-material/Search'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useAppStore } from '@/store'
import { useNFC } from '@/hooks/useNFC'
import { ScanFieldAdornment } from '@/components/forms/ScanFieldAdornment'
import { StageFieldInput } from '@/components/forms/StageFieldInput'
import { offerTagToField, releaseFieldTagClaim } from '@/services/scan/nfcFieldCapture'
import { ApiError } from '@/services/api/client'
import {
  fetchVerificationProfiles,
  lookupFormNumber,
  recordFormUse,
  type StageViewDto,
  type VerificationLookupResult,
  type VerificationProfileDto
} from '@/services/api/formVerification'
import { canReachServer } from '@/utils/connectivity'
import { formatJalaliDateTime } from '@/utils/formatDate'
import {
  canRecordUse,
  initialStageDraft,
  isStale,
  missingStageFields,
  newClientActionId,
  scanSourcesOf,
  refusedStageNumbers,
  stageValuesPayload,
  unionOfMethods,
  verdictText,
  type StageDraft
} from '@/utils/formVerification'
import { canRecordFormUse } from '@/types/auth'

/**
 * «استعلام فرم / مجوز» (backend V74): an approved filing — a work permit, a gas test — looked up
 * by its number, typed or scanned as the form allows, and «استفاده شد» recorded against it.
 *
 * <h3>Online only, and why</h3>
 *
 * The question is «is this permit valid now», and only the server can answer it: a supervisor
 * may have revoked it a minute ago. A cached answer would be a green «معتبر» for a permit that is
 * no longer one, so nothing here is stored, the page says plainly when the server cannot be
 * reached, and an answer older than five minutes, or one held while the connection dropped, can
 * no longer be acted on. A use is stamped with the server's clock and re-judged when it arrives.
 *
 * <h3>The NFC hand-off</h3>
 *
 * As on the form page, this page hands `lastScannedTag` to {@link offerTagToField}, so a tag read
 * by the scan button reaches the number box and is never treated as an asset.
 *
 * <h3>Stages (backend V75)</h3>
 *
 * What is recorded is one of the form's stages — «شروع کار», «تست گاز مجدد», «پایان کار» — with
 * its own fields: a time (starting at «now», which the person corrects), text, a number, yes/no, a
 * choice, photographs uploaded at once. Only the stages the server says may be recorded now are
 * offered, each one it holds back is listed with its reason, and the answer to a recorded use
 * carries the next ones. A fresh lookup of the same filing keeps what was being entered, so an
 * answer that went stale while photographs were taken does not cost them.
 */
export function FormVerifyPage() {
  const isOnline = useAppStore(s => s.isOnline)
  const serverReachable = useAppStore(s => s.serverReachable)
  const authSession = useAppStore(s => s.authSession)
  const setLastScannedTag = useAppStore(s => s.setLastScannedTag)
  const online = canReachServer(isOnline, serverReachable)
  const mayRecord = canRecordFormUse(authSession)
  const { lastTag, isScanning } = useNFC()

  const [profiles, setProfiles] = useState<VerificationProfileDto[] | null>(null)
  const [profilesError, setProfilesError] = useState<string | null>(null)
  const [formId, setFormId] = useState<string>('')
  const [number, setNumber] = useState('')
  const [scanProblem, setScanProblem] = useState<string | null>(null)
  const [looking, setLooking] = useState(false)
  const [lookupError, setLookupError] = useState<string | null>(null)
  const [result, setResult] = useState<VerificationLookupResult | null>(null)
  const [lastQuery, setLastQuery] = useState<{ number: string; method: string } | null>(null)
  const [receivedAt, setReceivedAt] = useState(0)
  const [now, setNow] = useState(() => Date.now())
  const [action, setAction] = useState('')
  const [stageDraft, setStageDraft] = useState<StageDraft>({})
  const [note, setNote] = useState('')
  const [recording, setRecording] = useState(false)
  const [recordMessage, setRecordMessage] = useState<{ tone: 'success' | 'error' | 'warning'; text: string } | null>(null)
  // One press of «ثبت» and its retries share this key, so a lost answer retried is one use.
  const pendingActionId = useRef<string | null>(null)
  const lookupAbort = useRef<AbortController | null>(null)

  // Hand a tag read by the scan button to it, before anything else on the page sees it.
  useEffect(() => {
    if (!lastTag || !isScanning) return
    if (offerTagToField(lastTag)) setLastScannedTag(null)
  }, [lastTag, isScanning, setLastScannedTag])

  useEffect(() => () => {
    releaseFieldTagClaim()
    lookupAbort.current?.abort()
  }, [])

  // Re-judged on a timer as well as on a render, so a result left on screen goes stale by itself.
  useEffect(() => {
    if (!result) return
    const timer = window.setInterval(() => setNow(Date.now()), 15_000)
    return () => window.clearInterval(timer)
  }, [result])

  const loadProfiles = useCallback(async () => {
    setProfilesError(null)
    try {
      const list = await fetchVerificationProfiles()
      setProfiles(list)
      // One form to choose from is no choice: pick it, so its own scan methods apply.
      if (list.length === 1) setFormId(String(list[0].formId))
    } catch (err) {
      setProfiles(null)
      setProfilesError(messageOf(err, 'فهرست فرم‌های قابل استعلام دریافت نشد.'))
    }
  }, [])

  useEffect(() => {
    if (online && profiles === null) void loadProfiles()
  }, [online, profiles, loadProfiles])

  const selected = useMemo(
    () => (profiles ?? []).find(p => String(p.formId) === formId) ?? null,
    [profiles, formId]
  )
  const methods = useMemo(
    () => (selected ? selected.methods : unionOfMethods(profiles ?? [])),
    [selected, profiles]
  )
  const scan = scanSourcesOf(methods)

  const lookup = useCallback(async (rawNumber: string, method: string, chosenFormId?: string) => {
    const text = rawNumber.trim()
    if (!text) {
      setLookupError('شماره را وارد یا اسکن کنید.')
      return
    }
    lookupAbort.current?.abort()
    const controller = new AbortController()
    lookupAbort.current = controller
    setLooking(true)
    setLookupError(null)
    setRecordMessage(null)
    try {
      const answer = await lookupFormNumber(
        { number: text, method, formId: chosenFormId || formId || null },
        controller.signal
      )
      if (controller.signal.aborted) return
      const keep = sameFilingStillOffers(result, answer, action)
      setResult(answer)
      setLastQuery({ number: text, method })
      setReceivedAt(Date.now())
      setNow(Date.now())
      if (!keep) {
        const first = answer.useActions?.[0] ?? ''
        setAction(first)
        setStageDraft(initialStageDraft(stageOf(answer, first), Date.now()))
        setNote('')
        pendingActionId.current = null
      }
    } catch (err) {
      if (controller.signal.aborted) return
      setResult(null)
      setLookupError(
        err instanceof ApiError && err.status === 429
          ? 'تعداد استعلام‌ها در یک دقیقه زیاد شده است. کمی صبر کنید و دوباره تلاش کنید.'
          : messageOf(err, 'استعلام انجام نشد. اتصال به سرور را بررسی کنید.')
      )
    } finally {
      if (lookupAbort.current === controller) setLooking(false)
    }
  }, [formId, result, action])

  const chooseAction = (next: string) => {
    setAction(next)
    setStageDraft(initialStageDraft(stageOf(result, next), Date.now()))
    pendingActionId.current = null
  }

  const record = async () => {
    if (!result?.submissionId || !action) return
    const stage = stageOf(result, action)
    const missing = missingStageFields(stage, stageDraft)
    if (missing.length > 0) {
      setRecordMessage({ tone: 'warning', text: `این موارد را پر کنید: ${missing.join('، ')}` })
      return
    }
    const impossible = refusedStageNumbers(stage, stageDraft)
    if (impossible.length > 0) {
      setRecordMessage({ tone: 'warning', text: `عدد این موارد را دوباره بررسی کنید: ${impossible.join('، ')}` })
      return
    }
    pendingActionId.current ??= newClientActionId()
    setRecording(true)
    setRecordMessage(null)
    try {
      const answer = await recordFormUse({
        submissionId: result.submissionId,
        checkId: result.checkId ?? null,
        action,
        note: note.trim() || null,
        clientActionId: pendingActionId.current,
        values: stageValuesPayload(stage, stageDraft)
      })
      if (answer.recorded) {
        pendingActionId.current = null
        setNote('')
        const closed = answer.verdict === 'CLOSED'
        const nextStages = answer.stages
        const nextActions = nextStages ? nextStages.filter(s => s.available).map(s => s.label) : result.useActions
        setResult(r => r && {
          ...r,
          verdict: answer.verdict ?? r.verdict,
          uses: answer.uses ?? r.uses,
          usesTotal: answer.usesTotal ?? r.usesTotal,
          stages: closed ? undefined : nextStages ?? r.stages,
          useActions: closed ? undefined : nextActions,
          submissionId: closed ? undefined : r.submissionId,
          closedAt: closed ? answer.use?.usedAt ?? Date.now() : r.closedAt
        })
        const following = closed ? '' : nextActions?.[0] ?? ''
        setAction(following)
        setStageDraft(initialStageDraft(nextStages?.find(s => s.label === following), Date.now()))
        const at = answer.use?.usedAt ? formatJalaliDateTime(answer.use.usedAt) : ''
        setRecordMessage({
          tone: 'success',
          text: answer.duplicate
            ? `این استفاده پیش‌تر ثبت شده بود${at ? ` (${at})` : ''}.`
            : `«${action}» با ساعت سرور ثبت شد${at ? `: ${at}` : ''}.${closed ? ' این فرم اکنون بسته شده است.' : ''}`
        })
      } else {
        // The permit changed between the lookup and the press: show the server's new answer.
        pendingActionId.current = null
        setResult(r => r && { ...r, verdict: answer.verdict, submissionId: undefined, answers: undefined })
        setRecordMessage({ tone: 'error', text: `ثبت نشد: ${verdictText(answer.verdict).detail}` })
      }
    } catch (err) {
      // Kept: the same press retried must not become a second use.
      setRecordMessage({ tone: 'error', text: messageOf(err, 'ثبت نشد. اتصال را بررسی کنید و دوباره «ثبت» را بزنید.') })
    } finally {
      setRecording(false)
    }
  }

  const stale = result ? isStale(receivedAt, now) : false
  // An answer left on screen after the connection dropped says so at once, not after five minutes:
  // the permit may have been revoked since, and only the server can say (issue: a green «معتبر»
  // stayed on screen with the server down, live check 2026-12-19).
  const answeredBeforeDisconnect = !!result && !online && !stale
  const verdict = verdictText(result?.verdict)
  const currentStage = stageOf(result, action)
  const heldBack = (result?.stages ?? []).filter(s => !s.available)
  const recordable = mayRecord && !!result && canRecordUse({
    verdict: result.verdict,
    submissionId: result.submissionId,
    useActions: result.useActions,
    receivedAt,
    now,
    online
  })

  return (
    <Box sx={{ p: { xs: 1.5, sm: 2 }, maxWidth: 760, mx: 'auto' }}>
      <Typography variant="h6" fontWeight={700} sx={{ mb: 1.5 }}>
        استعلام فرم / مجوز
      </Typography>

      {!online && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          استعلام فقط با اتصال به سرور ممکن است، چون اعتبار یک مجوز را فقط سرور در همین لحظه می‌داند.
          پس از وصل شدن دوباره استعلام کنید.
        </Alert>
      )}
      {profilesError && online && (
        <Alert severity="error" sx={{ mb: 2 }} action={<Button color="inherit" size="small" onClick={() => void loadProfiles()}>تلاش دوباره</Button>}>
          {profilesError}
        </Alert>
      )}
      {profiles && profiles.length === 0 && (
        <Alert severity="info" sx={{ mb: 2 }}>فرمی که شما بتوانید شماره‌اش را استعلام کنید تعریف نشده است.</Alert>
      )}

      <Card variant="outlined" sx={{ mb: 2 }}>
        <CardContent>
          <Stack spacing={2}>
            <FormControl size="small" fullWidth disabled={!profiles || profiles.length === 0}>
              <InputLabel id="verify-form-label">فرم</InputLabel>
              <Select
                labelId="verify-form-label"
                label="فرم"
                value={formId}
                onChange={e => setFormId(String(e.target.value))}
              >
                <MenuItem value="">همهٔ فرم‌های من</MenuItem>
                {(profiles ?? []).map(p => (
                  <MenuItem key={String(p.formId)} value={String(p.formId)}>{p.formTitle}</MenuItem>
                ))}
              </Select>
            </FormControl>

            <Box
              component="form"
              onSubmit={e => {
                e.preventDefault()
                void lookup(number, 'TYPED')
              }}
            >
              <TextField
                fullWidth
                label="شماره"
                value={number}
                onChange={e => setNumber(e.target.value)}
                disabled={!online}
                inputProps={{ maxLength: 64, dir: 'ltr', autoComplete: 'off', readOnly: !scan.typed && methods.length > 0 }}
                helperText={
                  scanProblem
                    ?? (!scan.typed && methods.length > 0
                      ? 'این فرم فقط با اسکن استعلام می‌شود.'
                      : selected?.numberMode === 'FILING_ID'
                        ? 'شمارهٔ این فرم همان شناسهٔ ثبت آن است.'
                        : 'شماره را وارد کنید یا با دکمهٔ اسکن بخوانید.')
                }
                error={!!scanProblem}
                InputProps={{
                  endAdornment: (
                    <InputAdornment position="end">
                      {online && scan.sources.length > 0 && (
                        <ScanFieldAdornment
                          config={{ sources: scan.sources, manual: scan.typed }}
                          onValue={(value, source) => {
                            setNumber(value)
                            void lookup(value, source)
                          }}
                          onError={setScanProblem}
                        />
                      )}
                    </InputAdornment>
                  )
                }}
              />
              {scan.typed && (
                <Button
                  type="submit"
                  variant="contained"
                  startIcon={looking ? <CircularProgress size={16} color="inherit" /> : <SearchIcon />}
                  disabled={!online || looking || !number.trim()}
                  sx={{ mt: 1.5 }}
                >
                  استعلام
                </Button>
              )}
            </Box>
            {lookupError && <Alert severity="error">{lookupError}</Alert>}
          </Stack>
        </CardContent>
      </Card>

      {result && (
        <Card variant="outlined" data-testid="verification-result">
          <CardContent>
            <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" sx={{ mb: 1 }}>
              <Chip label={verdict.label} color={verdict.tone} />
              {result.number && <Typography fontWeight={700} dir="ltr">{result.number}</Typography>}
              {result.formTitle && <Typography color="text.secondary">{result.formTitle}</Typography>}
            </Stack>
            <Alert severity={verdict.tone} sx={{ mb: 1.5 }}>{verdict.detail}</Alert>
            {stale && (
              <Alert
                severity="warning"
                sx={{ mb: 1.5 }}
                action={online && lastQuery ? (
                  <Button color="inherit" size="small" disabled={looking}
                    onClick={() => void lookup(lastQuery.number, lastQuery.method)}>
                    استعلام دوباره
                  </Button>
                ) : undefined}
              >
                این پاسخ مربوط به {formatJalaliDateTime(receivedAt)} است. پیش از هر اقدام دوباره استعلام کنید؛
                آنچه وارد کرده‌اید و عکس‌ها می‌مانند.
              </Alert>
            )}
            {answeredBeforeDisconnect && (
              <Alert severity="warning" sx={{ mb: 1.5 }}>
                این پاسخ پیش از قطع اتصال، در {formatJalaliDateTime(receivedAt)}، دریافت شده و ممکن است از آن زمان تغییر کرده باشد.
                پس از وصل شدن دوباره استعلام کنید.
              </Alert>
            )}

            {result.verdict === 'AMBIGUOUS' && (
              <Stack spacing={1} sx={{ mb: 1 }}>
                {(result.candidates ?? []).map(c => (
                  <Button
                    key={String(c.formId)}
                    variant="outlined"
                    disabled={!online || looking}
                    onClick={() => {
                      setFormId(String(c.formId))
                      void lookup(lastQuery?.number ?? number, lastQuery?.method ?? 'TYPED', String(c.formId))
                    }}
                  >
                    {c.formTitle}
                  </Button>
                ))}
              </Stack>
            )}

            <Stack spacing={0.5} sx={{ mb: 1 }}>
              <Info label="واحد" value={result.unitLabel} />
              <Info label="ثبت‌کننده" value={result.reportedByName} />
              <Info label="تأییدکننده" value={result.approvedByName} />
              <Info label="زمان تأیید" value={result.approvedAt ? formatJalaliDateTime(result.approvedAt) : null} />
              <Info label="شروع اعتبار" value={result.validFrom ? formatJalaliDateTime(result.validFrom) : null} />
              <Info label="پایان اعتبار" value={result.validUntil ? formatJalaliDateTime(result.validUntil) : null} />
              <Info label="بسته شده در" value={result.closedAt ? formatJalaliDateTime(result.closedAt) : null} />
            </Stack>

            {result.answers && result.answers.length > 0 && (
              <>
                <Divider sx={{ my: 1 }} />
                <Stack spacing={0.5}>
                  {result.answers.map(a => <Info key={a.key} label={a.label} value={a.value ?? '—'} />)}
                </Stack>
              </>
            )}

            {recordable && (
              <>
                <Divider sx={{ my: 1.5 }} />
                <Stack spacing={1.5}>
                  <FormControl size="small" fullWidth>
                    <InputLabel id="verify-action-label">مرحله</InputLabel>
                    <Select
                      labelId="verify-action-label"
                      label="مرحله"
                      value={action}
                      onChange={e => chooseAction(String(e.target.value))}
                    >
                      {(result.useActions ?? []).map(a => (
                        <MenuItem key={a} value={a}>
                          {a}{stageOf(result, a)?.closes ? ' (بستن فرم)' : ''}
                        </MenuItem>
                      ))}
                    </Select>
                  </FormControl>
                  {heldBack.length > 0 && (
                    <Box>
                      {heldBack.map(s => (
                        <Typography key={s.label} variant="caption" color="text.secondary" component="div">
                          {s.reason ?? s.label}
                        </Typography>
                      ))}
                    </Box>
                  )}
                  {(currentStage?.fields ?? []).map(f => (
                    <StageFieldInput
                      key={`${action}:${f.key}`}
                      field={f}
                      stage={action}
                      checkId={result.checkId}
                      value={stageDraft[f.key]}
                      disabled={recording}
                      onChange={next => {
                        setStageDraft(d => ({ ...d, [f.key]: next }))
                        pendingActionId.current = null
                      }}
                    />
                  ))}
                  {currentStage?.closes && (
                    <Alert severity="info">با ثبت این مرحله فرم بسته می‌شود و پس از آن ثبتی نمی‌پذیرد.</Alert>
                  )}
                  <TextField
                    size="small"
                    label="یادداشت (اختیاری)"
                    value={note}
                    onChange={e => {
                      setNote(e.target.value)
                      pendingActionId.current = null
                    }}
                    inputProps={{ maxLength: 1000 }}
                    multiline
                    minRows={1}
                  />
                  <Button variant="contained" disabled={recording || !action} onClick={() => void record()}>
                    {recording ? <CircularProgress size={18} color="inherit" /> : 'ثبت'}
                  </Button>
                  <Typography variant="caption" color="text.secondary">
                    زمان ثبت را سرور تعیین می‌کند، نه ساعت این دستگاه.
                  </Typography>
                </Stack>
              </>
            )}
            {result.verdict === 'VALID' && !recordable && mayRecord && (result.useActions?.length ?? 0) > 0 && (
              <Alert severity="info" sx={{ mt: 1.5 }}>
                {online ? 'برای ثبت استفاده، دوباره استعلام کنید.' : 'برای ثبت استفاده باید به سرور وصل باشید.'}
              </Alert>
            )}
            {recordMessage && <Alert severity={recordMessage.tone} sx={{ mt: 1.5 }}>{recordMessage.text}</Alert>}

            {result.uses && result.uses.length > 0 && (
              <>
                <Divider sx={{ my: 1.5 }} />
                <Typography variant="subtitle2" sx={{ mb: 0.5 }}>
                  استفاده‌های ثبت‌شده{result.usesTotal != null ? ` (${result.usesTotal})` : ''}
                </Typography>
                <Stack spacing={0.5}>
                  {result.uses.map(u => (
                    <Box key={String(u.id)}>
                      <Typography variant="body2">
                        {formatJalaliDateTime(u.usedAt)} — {u.actionLabel}
                        {u.usedByName ? ` — ${u.usedByName}` : ''}
                        {u.note ? ` — ${u.note}` : ''}
                      </Typography>
                      {(u.values ?? []).map(v => (
                        <Typography key={v.key} variant="caption" color="text.secondary" component="div" sx={{ ps: 2 }}>
                          {v.label}:{' '}
                          <Box component="span" sx={v.severity ? {
                            color: v.severity === 'DANGER' ? 'error.main' : 'warning.dark',
                            fontWeight: 700
                          } : undefined}>
                            {v.value}
                            {v.severity === 'DANGER' ? ' — خارج از حد مجاز' : v.severity === 'WARNING' ? ' — هشدار' : ''}
                          </Box>
                        </Typography>
                      ))}
                    </Box>
                  ))}
                </Stack>
              </>
            )}
          </CardContent>
        </Card>
      )}
    </Box>
  )
}

/** The stage of an answer by label; an older server's plain action reads as a stage with no fields. */
function stageOf(result: VerificationLookupResult | null | undefined, label: string): StageViewDto | undefined {
  if (!result || !label) return undefined
  const found = result.stages?.find(s => s.label === label)
  if (found) return found
  return result.useActions?.includes(label)
    ? { label, available: true, once: false, closes: false, fields: [] }
    : undefined
}

/**
 * A fresh lookup of the filing already on screen, which still offers the stage being entered:
 * what the person typed and photographed stays.
 */
function sameFilingStillOffers(
  previous: VerificationLookupResult | null,
  next: VerificationLookupResult,
  action: string
): boolean {
  return !!previous?.submissionId && previous.submissionId === next.submissionId
    && !!action && (next.useActions ?? []).includes(action)
}

function Info({ label, value }: { label: string; value?: string | null }) {
  if (!value) return null
  return (
    <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
      <Typography variant="body2" color="text.secondary" sx={{ minWidth: 110 }}>{label}</Typography>
      <Typography variant="body2" fontWeight={600} sx={{ wordBreak: 'break-word' }}>{value}</Typography>
    </Box>
  )
}

function messageOf(err: unknown, fallback: string): string {
  if (err instanceof ApiError && err.message && err.status >= 400 && err.status < 500) return err.message
  return fallback
}
