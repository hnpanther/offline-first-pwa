import { useEffect, useState } from 'react'
import { Alert } from '@mui/material'
import { t } from '@/i18n'
import { clockBehindMs, rawServerNow } from '@/services/clock/serverClock'
import { formatJalaliDateTime } from '@/utils/formatDate'

const CHECK_EVERY_MS = 10_000

/**
 * Says that this tablet's clock is behind its own last contact with the server, on every page and on
 * the login page. It stops nothing — work is recorded and delivered as always — and goes away by
 * itself once the clock is set or the server is reached. See `clockBehindMs`.
 */
export function ClockNotice() {
  const [seen, setSeen] = useState(read)
  useEffect(() => {
    const check = () => setSeen(read())
    const timer = setInterval(check, CHECK_EVERY_MS)
    // The clock is set in the tablet's own settings; coming back should not show the old state.
    document.addEventListener('visibilitychange', check)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', check)
    }
  }, [])
  if (seen == null) return null
  return (
    <Alert severity="error" sx={{ mb: 2 }} data-testid="clock-notice">{t.clock.behind(seen)}</Alert>
  )
}

/** What the app takes «now» to be, when that is behind; `null` when the clock is usable. */
function read(): string | null {
  return clockBehindMs() == null ? null : formatJalaliDateTime(rawServerNow())
}
