import { useEffect, useState } from 'react'
import { Alert, Box, Button, CircularProgress, Stack, TextField, Typography } from '@mui/material'
import LoginIcon from '@mui/icons-material/Login'
import { resendSignInCode } from '@/services/api'
import { countdown, readSignInCode, secondsLeft, signInCodeEnded } from '@/services/auth/signInCode'
import type { SignInCodeRequired } from '@/types/auth'
import type { SignInResult } from '@/hooks/useAuth'
import { t } from '@/i18n'

interface SignInCodeFormProps {
  awaited: SignInCodeRequired
  onSubmit: (challengeId: string, code: string) => Promise<SignInResult>
  onSignedIn: () => void
  /** Back to the password, with the reason when there is one. */
  onBack: (message?: string) => void
}

/** Takes the place of the password form once the server has sent a code (backend V82). */
export function SignInCodeForm({ awaited, onSubmit, onSignedIn, onBack }: SignInCodeFormProps) {
  const [current, setCurrent] = useState(() => ({ ...awaited, since: performance.now() }))
  const [now, setNow] = useState(() => performance.now())
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [resent, setResent] = useState(false)

  useEffect(() => {
    const timer = setInterval(() => setNow(performance.now()), 500)
    return () => clearInterval(timer)
  }, [])

  const validLeft = secondsLeft(current.since + current.validSeconds * 1000, now)
  const resendLeft = secondsLeft(current.since + current.resendSeconds * 1000, now)
  const code = readSignInCode(typed)

  const submit = async () => {
    if (!code || busy) return
    setBusy(true)
    setError(null)
    setResent(false)
    const result = await onSubmit(current.challengeId, code)
    if (result.ok) {
      onSignedIn()
      return
    }
    setBusy(false)
    if (result.codeEnded) {
      onBack(result.message)
      return
    }
    setTyped('')
    setError(result.message)
  }

  const resend = async () => {
    setBusy(true)
    setError(null)
    setResent(false)
    try {
      const next = await resendSignInCode(current.challengeId)
      setCurrent({ ...next, since: performance.now() })
      setNow(performance.now())
      setTyped('')
      setResent(true)
    } catch (err) {
      const message = err instanceof Error ? err.message : t.auth.code.failed
      if (signInCodeEnded(err)) {
        onBack(message)
        return
      }
      setError(message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Box
      component="form"
      data-testid="sign-in-code"
      noValidate
      onSubmit={event => {
        event.preventDefault()
        void submit()
      }}
      sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}
    >
      <Typography variant="body2" sx={{ textAlign: 'center' }}>
        {t.auth.code.sentTo}
        <bdi dir="ltr" style={{ display: 'block', fontWeight: 600 }}>{current.sentTo}</bdi>
      </Typography>
      {error && <Alert severity="error" sx={{ py: 0.25 }}>{error}</Alert>}
      {resent && <Alert severity="success" sx={{ py: 0.25 }}>{t.auth.code.resent}</Alert>}
      <TextField
        label={t.auth.code.label}
        value={typed}
        onChange={event => setTyped(event.target.value)}
        fullWidth
        autoFocus
        disabled={busy}
        size="small"
        inputProps={{
          inputMode: 'numeric',
          autoComplete: 'one-time-code',
          maxLength: 12,
          dir: 'ltr',
          enterKeyHint: 'go',
          style: { textAlign: 'center', fontSize: '1.25rem' }
        }}
      />
      <Typography variant="caption" color="text.secondary" sx={{ textAlign: 'center' }}>
        {validLeft > 0 ? t.auth.code.valid(countdown(validLeft)) : t.auth.code.expired}
      </Typography>
      <Button
        type="submit"
        variant="contained"
        size="large"
        fullWidth
        disabled={busy || !code || validLeft === 0}
        startIcon={busy ? <CircularProgress size={18} color="inherit" /> : <LoginIcon />}
        sx={{ minHeight: 48, borderRadius: 2.25, boxShadow: 'none' }}
      >
        {t.auth.login}
      </Button>
      <Stack direction="row" justifyContent="space-between">
        <Button size="small" onClick={() => onBack()} disabled={busy}>
          {t.auth.code.back}
        </Button>
        {/* An expired sign-in has nothing to send another code for. */}
        <Button size="small" onClick={() => void resend()} disabled={busy || resendLeft > 0 || validLeft === 0}>
          {resendLeft > 0 && validLeft > 0 ? t.auth.code.resendIn(countdown(resendLeft)) : t.auth.code.resend}
        </Button>
      </Stack>
    </Box>
  )
}
