import { Alert, Box, Button, IconButton, TextField, Tooltip } from '@mui/material'
import RefreshIcon from '@mui/icons-material/Refresh'
import type { LoginCaptchaState } from '@/hooks/useLoginCaptcha'
import { t } from '@/i18n'

/** The picture and its digits, between the password and «ورود». Draws nothing where none is asked. */
export function CaptchaBox({ state, disabled }: { state: LoginCaptchaState; disabled: boolean }) {
  const { captcha, typed, setTyped, loading, failed, renew } = state
  if (failed) {
    return (
      <Alert
        severity="warning"
        sx={{ py: 0.25 }}
        action={<Button size="small" color="inherit" onClick={renew} disabled={loading}>{t.auth.captcha.again}</Button>}
      >
        {t.auth.captcha.failed}
      </Alert>
    )
  }
  if (!captcha) return null
  return (
    <Box data-testid="login-captcha" sx={{ display: 'flex', flexDirection: 'column', gap: 1.25 }}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
        <Box
          component="img"
          src={`data:image/png;base64,${captcha.image}`}
          alt={t.auth.captcha.picture}
          sx={{
            flex: 1,
            minWidth: 0,
            height: 68,
            objectFit: 'contain',
            bgcolor: '#fff',
            border: '1px solid #d5dee7',
            borderRadius: 2,
            opacity: loading ? 0.35 : 1
          }}
        />
        <Tooltip title={t.auth.captcha.renew}>
          <span>
            <IconButton
              aria-label={t.auth.captcha.renew}
              onClick={renew}
              disabled={disabled || loading}
              sx={{ width: 48, height: 48 }}
            >
              <RefreshIcon />
            </IconButton>
          </span>
        </Tooltip>
      </Box>
      <TextField
        label={t.auth.captcha.label}
        value={typed}
        onChange={event => setTyped(event.target.value)}
        fullWidth
        disabled={disabled || loading}
        size="small"
        inputProps={{
          inputMode: 'numeric',
          autoComplete: 'off',
          maxLength: 12,
          dir: 'ltr',
          enterKeyHint: 'go',
          style: { textAlign: 'center', letterSpacing: '0.3em' }
        }}
      />
    </Box>
  )
}
