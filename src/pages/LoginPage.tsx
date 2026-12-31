import {
  Box,
  Card,
  CardContent,
  Typography,
  TextField,
  Button,
  Alert,
  CircularProgress
} from '@mui/material'
import LoginIcon from '@mui/icons-material/Login'
import { useState, useEffect } from 'react'
import { useNavigate, useLocation } from 'react-router-dom'
import { useForm, Controller } from 'react-hook-form'
import { useAuth } from '@/hooks/useAuth'
import { useAppStore } from '@/store'
import { useSettings } from '@/hooks/useSettings'
import { useServerReachability } from '@/hooks/useServerReachability'
import { DeviceEnrollmentCard } from '@/components/auth/DeviceEnrollmentCard'
import type { DeviceGate } from '@/services/device/deviceAuth'
import type { Reachability } from '@/services/api/serverProbe'
import { t } from '@/i18n'
import { postLoginPath } from '@/utils/loginRedirect'
import { ClockNotice } from '@/components/common/ClockNotice'
import { DataAgeNotice } from '@/components/common/DataAgeNotice'
import { UnsentPeopleNotice } from '@/components/common/UnsentOnDevice'
import { checkForWipeOrder, confirmPendingWipe, takeWipedNotice } from '@/services/device/deviceWipe'
import { signOutNoticeForLock, type OfflineLockReason } from '@/services/auth/offlineSession'
import type { SignOutNotice } from '@/store'
import { CaptchaBox } from '@/components/auth/CaptchaBox'
import { useLoginCaptcha } from '@/hooks/useLoginCaptcha'
import { SignInCodeForm } from '@/components/auth/SignInCodeForm'
import type { SignInCodeRequired } from '@/types/auth'

/** The sentence the login page shows for a sign-out the app made on its own. */
function signOutMessage(notice: SignOutNotice): string {
  switch (notice) {
    case 'offlineLockedClock':
      return t.auth.offlineLockedClock
    case 'offlineLockedToken':
      return t.auth.offlineLockedToken
    case 'offlineLockedLimit':
      return t.auth.offlineLockedLimit
    case 'deviceRevoked':
      return t.auth.deviceRevokedSignedOut
  }
}

const REACHABILITY_COLOR: Record<Reachability, string> = {
  checking: 'text.disabled',
  reachable: 'success.main',
  unreachable: 'error.main'
}

interface LoginForm {
  username: string
  password: string
}

interface LoginLocationState {
  sessionEnded?: boolean
  /** Backend V28: the offline-session ceiling locked the app — and why. */
  offlineLocked?: OfflineLockReason
  /** Backend V28: the device-status watch found this device revoked under enforced enrolment. */
  deviceRevoked?: boolean
}

export function LoginPage() {
  const { signIn, submitSignInCode, isAuthenticated, authLoaded } = useAuth()
  const sessionEnded = useAppStore(s => s.sessionEnded)
  const signOutNotice = useAppStore(s => s.signOutNotice)
  const setSignOutNotice = useAppStore(s => s.setSignOutNotice)
  const setSessionEnded = useAppStore(s => s.setSessionEnded)
  const { settings } = useSettings()
  const navigate = useNavigate()
  const location = useLocation()
  const [error, setError] = useState<string | null>(null)
  const [sessionNotice, setSessionNotice] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  // Set when the device, not the password, stopped the login: the enrolment card replaces the
  // error. Cleared once the device is approved, with a one-line notice to press «ورود» again.
  const [deviceGate, setDeviceGate] = useState<DeviceGate | null>(null)
  const [deviceApproved, setDeviceApproved] = useState(false)
  // Set while the server waits for a one-time code (backend V82): the code form replaces the password's.
  const [awaitedCode, setAwaitedCode] = useState<SignInCodeRequired | null>(null)
  const { reachability, recheck } = useServerReachability(settings.serverUrl)
  const picture = useLoginCaptcha(settings.serverUrl, authLoaded && !isAuthenticated && reachability === 'reachable')

  useEffect(() => {
    if (authLoaded && isAuthenticated) {
      navigate(postLoginPath(), { replace: true })
    }
  }, [authLoaded, isAuthenticated, navigate])

  useEffect(() => {
    // Either source counts: the store flag (set by the unauthorized handler and
    // immune to the redirect race) or the router state, kept for the direct
    // navigate path. Both are cleared once shown so a refresh or a back
    // navigation does not replay the notice.
    const routerState = location.state as LoginLocationState | null
    // Backend V28: the store first — router state can lose the race to ProtectedRoute's redirect.
    if (signOutNotice) {
      setSessionNotice(signOutMessage(signOutNotice))
      setSignOutNotice(null)
      // The specific reason wins over the generic one. While this sign-out was clearing the
      // session, a request already in flight can find it gone and raise `sessionEnded` too; left
      // set, the next run of this effect replaced the lock's notice with «نشست شما به پایان رسیده
      // است» — found live.
      if (sessionEnded) setSessionEnded(false)
      if (routerState) navigate(location.pathname, { replace: true, state: null })
      return
    }
    if (routerState?.offlineLocked) {
      setSessionNotice(signOutMessage(signOutNoticeForLock(routerState.offlineLocked)))
      navigate(location.pathname, { replace: true, state: null })
      return
    }
    if (routerState?.deviceRevoked) {
      setSessionNotice(t.auth.deviceRevokedSignedOut)
      navigate(location.pathname, { replace: true, state: null })
      return
    }
    const fromRouter = routerState?.sessionEnded
    if (!sessionEnded && !fromRouter) return
    setSessionNotice(t.auth.sessionEnded)
    if (sessionEnded) setSessionEnded(false)
    if (fromRouter) navigate(location.pathname, { replace: true, state: null })
  }, [location.pathname, location.state, navigate, sessionEnded, setSessionEnded, signOutNotice, setSignOutNotice])

  // Backend V28 — wipe on revoke. A start that followed a wipe says so, once.
  useEffect(() => {
    if (takeWipedNotice()) setSessionNotice(t.auth.deviceWiped)
  }, [])

  // Whenever the server is reachable from here: a revoked tablet lands on this page (its session
  // answered 401), so this is where it learns of a wipe order — and where a wipe already carried
  // out retries its signed confirmation. Neither does anything without an enrolled identity.
  useEffect(() => {
    if (reachability !== 'reachable') return
    void (async () => {
      await confirmPendingWipe()
      await checkForWipeOrder()
    })()
  }, [reachability])

  const { control, handleSubmit, setValue } = useForm<LoginForm>({
    defaultValues: { username: '', password: '' }
  })

  if (!authLoaded) {
    return (
      <Box sx={{ display: 'flex', justifyContent: 'center', alignItems: 'center', minHeight: '100vh' }}>
        <CircularProgress />
      </Box>
    )
  }

  if (isAuthenticated) {
    return null
  }

  const onSubmit = async (data: LoginForm) => {
    setError(null)
    setSessionNotice(null)
    setSessionEnded(false)
    setDeviceApproved(false)
    setSubmitting(true)
    try {
      const result = await signIn(data.username.trim(), data.password, picture.answer())
      // A picture answers for one attempt, whatever came of it; «بازگشت» from the code needs a new one too.
      if (!result.ok) picture.renew()
      if (result.ok) {
        setDeviceGate(null)
        navigate(postLoginPath(), { replace: true })
      } else if (result.codeRequired) {
        // The form is only hidden: on a shared tablet «بازگشت» showed the next person this password,
        // filled in and one press from being sent (issue S-32). Another code needs no password.
        setValue('password', '')
        setDeviceGate(null)
        setAwaitedCode(result.codeRequired)
      } else if (result.deviceGate) {
        setDeviceGate(result.deviceGate)
      } else {
        setDeviceGate(null)
        setError(result.message)
        // So the dot agrees with the error under it.
        recheck()
      }
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Box
      component="main"
      sx={{
        minHeight: '100dvh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        bgcolor: '#f3f6f9',
        backgroundImage:
          'radial-gradient(circle at 12% 8%, rgba(21, 101, 192, 0.07), transparent 30%), radial-gradient(circle at 88% 92%, rgba(0, 137, 123, 0.055), transparent 28%)',
        px: { xs: 2, sm: 3 },
        pt: 'max(20px, env(safe-area-inset-top))',
        pb: 'max(20px, env(safe-area-inset-bottom))'
      }}
    >
      <Card
        variant="outlined"
        sx={{
          width: '100%',
          maxWidth: 390,
          borderColor: '#dde5ed',
          borderRadius: 3,
          boxShadow: '0 12px 34px rgba(28, 48, 69, 0.08)',
          overflow: 'hidden'
        }}
      >
        <Box sx={{ height: 3, bgcolor: 'primary.main' }} aria-hidden="true" />
        <CardContent
          sx={{
            display: 'flex',
            flexDirection: 'column',
            gap: 2,
            p: { xs: 2.5, sm: 3.25 },
            '&:last-child': { pb: { xs: 2.5, sm: 3.25 } }
          }}
        >
          <Box sx={{ textAlign: 'center' }}>
            <Box
              sx={{
                width: 42,
                height: 42,
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                mb: 1.25,
                color: 'primary.main',
                border: '1px solid #d7e5f5',
                borderRadius: 2.5,
                bgcolor: '#eef5fd'
              }}
              aria-hidden="true"
            >
              <LoginIcon fontSize="small" />
            </Box>
            <Typography
              variant="caption"
              color="primary"
              fontWeight={600}
              sx={{ display: 'block', mb: 0.35, letterSpacing: 0.2 }}
            >
              {t.app.name}
            </Typography>
            <Typography variant="h5" fontWeight={750} sx={{ mb: 0.5, color: '#24384d' }}>
              {t.auth.loginTitle}
            </Typography>
            {!awaitedCode && (
              <Typography variant="body2" color="text.secondary" sx={{ fontSize: '0.82rem' }}>
                {t.auth.loginSubtitle}
              </Typography>
            )}
          </Box>

          {sessionNotice && <Alert severity="warning" sx={{ py: 0.25 }}>{sessionNotice}</Alert>}
          <DataAgeNotice />
          <UnsentPeopleNotice />
          <ClockNotice />
          {error && <Alert severity="error" sx={{ py: 0.25 }}>{error}</Alert>}
          {deviceApproved && <Alert severity="success" sx={{ py: 0.25 }}>{t.device.approved}</Alert>}

          {awaitedCode && (
            <SignInCodeForm
              awaited={awaitedCode}
              onSubmit={async (challengeId, code) => {
                const result = await submitSignInCode(challengeId, code)
                if (!result.ok && result.deviceGate) {
                  // Revoked while the code was on its way: the device is what has to be put right.
                  setAwaitedCode(null)
                  setDeviceGate(result.deviceGate)
                }
                return result
              }}
              onSignedIn={() => navigate(postLoginPath(), { replace: true })}
              onBack={message => {
                setAwaitedCode(null)
                setError(message ?? null)
              }}
            />
          )}

          {/* Kept mounted, so going back from the code finds the name still typed. */}
          <Box
            component="form"
            onSubmit={handleSubmit(onSubmit)}
            onFocus={picture.renewIfStale}
            noValidate
            sx={{ display: awaitedCode ? 'none' : 'flex', flexDirection: 'column', gap: 1.5 }}
          >
            <Controller
              name="username"
              control={control}
              rules={{ required: true }}
              render={({ field }) => (
                <TextField
                  {...field}
                  label={t.auth.username}
                  fullWidth
                  autoComplete="username"
                  autoFocus
                  disabled={submitting}
                  size="small"
                  inputProps={{ enterKeyHint: 'next' }}
                />
              )}
            />

            <Controller
              name="password"
              control={control}
              rules={{ required: true }}
              render={({ field }) => (
                <TextField
                  {...field}
                  label={t.auth.password}
                  type="password"
                  fullWidth
                  autoComplete="current-password"
                  disabled={submitting}
                  size="small"
                  inputProps={{ enterKeyHint: 'go' }}
                />
              )}
            />

            <CaptchaBox state={picture} disabled={submitting} />

            <Button
              type="submit"
              variant="contained"
              size="large"
              fullWidth
              disabled={submitting || (picture.captcha !== null && (picture.loading || !picture.typed.trim()))}
              startIcon={
                submitting ? <CircularProgress size={18} color="inherit" /> : <LoginIcon />
              }
              sx={{ minHeight: 48, mt: 0.25, borderRadius: 2.25, boxShadow: 'none' }}
            >
              {submitting ? t.auth.loggingIn : t.auth.login}
            </Button>
          </Box>

          {deviceGate && (
            <DeviceEnrollmentCard
              gate={deviceGate}
              onApproved={() => {
                setDeviceGate(null)
                setDeviceApproved(true)
              }}
            />
          )}

          <Box
            sx={{
              minWidth: 0,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 0.75,
              px: 1,
              py: 0.7,
              border: '1px solid #e5eaf0',
              borderRadius: 2,
              bgcolor: '#fafbfd'
            }}
          >
            {/* The server's real answer, not decoration: green only when the backend itself
                replied to /api/health within the time limit. See serverProbe.ts for why a 502
                from the proxy or an HTML page from a wrong address does not count. */}
            <Box
              role="status"
              aria-label={t.auth.server[reachability]}
              title={t.auth.server[reachability]}
              data-reachability={reachability}
              sx={{
                width: 6,
                height: 6,
                flex: '0 0 auto',
                borderRadius: '50%',
                bgcolor: REACHABILITY_COLOR[reachability],
                transition: 'background-color 200ms ease'
              }}
            />
            <Typography
              variant="caption"
              color="text.disabled"
              dir="ltr"
              noWrap
              sx={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', fontSize: '0.65rem' }}
            >
              {settings.serverUrl}
            </Typography>
          </Box>
        </CardContent>
      </Card>
    </Box>
  )
}
