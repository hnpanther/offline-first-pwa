import { useEffect, useState } from 'react'
import { Alert, Button } from '@mui/material'
import { useLocation } from 'react-router-dom'
import { t } from '@/i18n'
import { isFillRoute } from '@/hooks/useOfflineSessionGuard'
import { applyAppUpdate, isAppUpdateReady, subscribeAppUpdate } from '@/services/pwa/appUpdate'

/**
 * Offers a downloaded build (issue P-14). Hidden on a fill route: the operator finishes and
 * saves there first, and the notice appears on the next list page.
 */
export function AppUpdateNotice() {
  const [ready, setReady] = useState(isAppUpdateReady)
  const [busy, setBusy] = useState(false)
  const { pathname } = useLocation()

  useEffect(() => subscribeAppUpdate(setReady), [])

  if (!ready || isFillRoute(pathname)) return null
  return (
    <Alert
      severity="info"
      sx={{ mb: 2 }}
      action={
        <Button
          color="inherit"
          size="small"
          disabled={busy}
          onClick={() => {
            setBusy(true)
            void applyAppUpdate().finally(() => setBusy(false))
          }}
        >
          {busy ? t.app.updating : t.app.updateNow}
        </Button>
      }
    >
      {t.app.updateReady}
    </Alert>
  )
}
