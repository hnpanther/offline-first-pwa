import { Alert } from '@mui/material'
import { useAppStore } from '@/store'
import { serverNow } from '@/services/clock/serverClock'
import { t } from '@/i18n'

const DAY_MS = 24 * 60 * 60 * 1000

/**
 * What the data-age ceiling (backend V77) is about to remove from this tablet, and what it removed
 * that the panel has not heard of yet. Shown on the dashboard and on the login page: the work may
 * belong to somebody who is not signed in, and the tablet may have been opened by nobody for weeks.
 */
export function DataAgeNotice() {
  const notice = useAppStore(s => s.dataAgeNotice)
  if (!notice) return null
  const daysLeft = notice.firstDeletionAt == null
    ? 0
    : Math.max(0, Math.ceil((notice.firstDeletionAt - serverNow()) / DAY_MS))
  return (
    <>
      {notice.expiring > 0 && (
        <Alert severity="warning" sx={{ py: 0.25 }}>{t.dataAge.expiring(notice.expiring, daysLeft)}</Alert>
      )}
      {notice.removed > 0 && (
        <Alert severity="error" sx={{ py: 0.25 }}>{t.dataAge.removed(notice.removed)}</Alert>
      )}
    </>
  )
}
