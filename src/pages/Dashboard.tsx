import {
  Box,
  Card,
  CardContent,
  CardActionArea,
  Typography,
  Button,
  Chip
} from '@mui/material'
import FactCheckIcon from '@mui/icons-material/FactCheck'
import HistoryIcon from '@mui/icons-material/History'
import SyncIcon from '@mui/icons-material/Sync'
import CheckCircleIcon from '@mui/icons-material/CheckCircle'
import ErrorOutlineIcon from '@mui/icons-material/ErrorOutline'
import PendingIcon from '@mui/icons-material/Pending'
import { useNavigate } from 'react-router-dom'
import { useAppStore } from '@/store'
import { useLogSheets } from '@/hooks/useLogSheets'
import { useManualSync } from '@/hooks/useSync'
import { useRefusedForms } from '@/hooks/useRefusedForms'
import { computeDashboardStats, scopeSheetsToViewer } from '@/utils/dashboardStats'
import { computeUndeliveredBacklog } from '@/services/sync/undelivered'
import CloudOffIcon from '@mui/icons-material/CloudOff'
import { hasPlantWideScope } from '@/types/auth'
import { canReachServer } from '@/utils/connectivity'
import { formatJalaliDateTime } from '@/utils/formatDate'
import { RefusedFormsNotice } from '@/components/forms/RefusedFormsNotice'
import { DataAgeNotice } from '@/components/common/DataAgeNotice'
import { t } from '@/i18n'

function StatCard({
  title,
  value,
  icon,
  color = 'primary',
  onClick
}: {
  title: string
  value: number | string
  icon: React.ReactNode
  color?: 'primary' | 'success' | 'warning' | 'error'
  onClick?: () => void
}) {
  const content = (
    <CardContent>
      <Box sx={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 1 }}>
        <Box sx={{ minWidth: 0 }}>
          <Typography variant="h4" fontWeight={700} color={`${color}.main`}>
            {value}
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
            {title}
          </Typography>
        </Box>
        <Box
          sx={{
            p: 1.5,
            borderRadius: 2,
            bgcolor: `${color}.light`,
            color: `${color}.contrastText`,
            display: 'flex',
            opacity: 0.85
          }}
        >
          {icon}
        </Box>
      </Box>
    </CardContent>
  )

  return (
    <Card sx={{ height: '100%', minWidth: 0 }}>
      {onClick ? (
        <CardActionArea onClick={onClick} sx={{ height: '100%' }}>
          {content}
        </CardActionArea>
      ) : (
        content
      )}
    </Card>
  )
}

export function Dashboard() {
  const navigate = useNavigate()
  const authSession = useAppStore(s => s.authSession)
  const isOnline = useAppStore(s => s.isOnline)
  const isSyncing = useAppStore(s => s.isSyncing)
  const sessionUserId = useAppStore(s => s.sessionUserId)
  const pendingCount = useAppStore(s => s.pendingCount)
  const failedCount = useAppStore(s => s.failedCount)
  const serverReachable = useAppStore(s => s.serverReachable)
  // When the server last answered with this user's work — persisted with the inbox snapshot. Not
  // the store's `lastSyncAt`: that one also moves after a purely local clean-up at app start, so
  // the card used to show a «last sync» of a minute ago on a tablet with no server (issue S-17).
  const lastServerSyncAt = useAppStore(s => s.inboxLastSyncAt)
  const connected = canReachServer(isOnline, serverReachable)
  const { logs: logSheets } = useLogSheets()
  const manualSync = useManualSync()

  // Log sheets are the only work unit this app tracks. The device's table is
  // shared between everyone who signs in, so the counters are scoped to the
  // viewer — see utils/dashboardStats.ts for the exact rule.
  const isAdmin = hasPlantWideScope(authSession ?? null)
  const { open: openCount, submittedToday: todayCount, synced: syncedCount } =
    computeDashboardStats(logSheets, { sessionUserId, isAdmin })
  // Backend V25 — the viewer's own, for a plant-wide user too: nobody can send another person's
  // work. The device's whole state is on the settings page (backend roadmap §81). Not the store's `failedCount`, which is only the last pass's result and
  // drops to zero on the next pass even while refused rounds sit on the device.
  const undeliveredCount = computeUndeliveredBacklog(scopeSheetsToViewer(logSheets, { sessionUserId, isAdmin: false })).count
  const refusedForms = useRefusedForms(sessionUserId)

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
      {/* Page title + status */}
      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 1 }}>
        <Box>
          <Typography variant="h5" fontWeight={700}>
            {t.dashboard.title}
          </Typography>
          {authSession && (
            <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
              {t.dashboard.username}: <Box component="span" dir="ltr" sx={{ fontWeight: 600 }}>{authSession.username}</Box>
              {' · '}
              {t.dashboard.fullName}: <strong>{authSession.fullName || '—'}</strong>
            </Typography>
          )}
        </Box>
        <Chip
          label={connected ? t.sync.online : isOnline ? t.sync.serverUnreachable : t.sync.offline}
          color={connected ? 'success' : isOnline ? 'warning' : 'default'}
          size="small"
          variant="filled"
        />
      </Box>

      <DataAgeNotice />
      {refusedForms > 0 && <RefusedFormsNotice count={refusedForms} />}

      {/*
        Stat cards. Plain CSS grid rather than MUI's <Grid container>: that one
        lays out with negative margins, which on a wide tablet pushed the last
        card past the right edge of the content box with nothing to scroll it
        back into view. `gap` needs no negative margins, and `minmax(0, 1fr)`
        lets a track shrink below its content instead of forcing the row wider.
      */}
      <Box
        sx={{
          display: 'grid',
          gap: 2,
          gridTemplateColumns: {
            xs: 'repeat(2, minmax(0, 1fr))',
            sm: 'repeat(5, minmax(0, 1fr))'
          }
        }}
      >
        <StatCard
          title={t.dashboard.openLogSheets}
          value={openCount}
          icon={<FactCheckIcon />}
          color="primary"
          onClick={() => navigate('/logsheets/active')}
        />
        <StatCard
          title={t.dashboard.todaySubmitted}
          value={todayCount}
          icon={<CheckCircleIcon />}
          color="success"
        />
        <StatCard
          title={t.dashboard.pendingSync}
          value={pendingCount}
          icon={<PendingIcon />}
          color={pendingCount > 0 ? 'warning' : 'success'}
        />
        <StatCard
          title={t.dashboard.syncedCount}
          value={syncedCount}
          icon={<SyncIcon />}
          color={failedCount > 0 ? 'error' : 'success'}
        />
        <StatCard
          title={t.dashboard.undelivered}
          value={undeliveredCount}
          icon={<CloudOffIcon />}
          color={undeliveredCount > 0 ? 'error' : 'success'}
          onClick={() => navigate('/logsheets/history')}
        />
      </Box>
      {undeliveredCount > 0 && (
        <Typography variant="caption" color="error" sx={{ mt: -2 }}>
          {t.dashboard.undeliveredHint}
        </Typography>
      )}
      {!isAdmin && (
        <Typography variant="caption" color="text.secondary" sx={{ mt: -2 }}>
          {t.dashboard.ownStatsHint}
        </Typography>
      )}

      {/* Quick actions */}
      <Card>
        <CardContent>
          <Typography variant="h6" gutterBottom>
            عملیات سریع
          </Typography>
          <Box sx={{ display: 'flex', gap: 2, flexWrap: 'wrap' }}>
            <Button
              variant="contained"
              size="large"
              startIcon={<FactCheckIcon />}
              onClick={() => navigate('/logsheets/active')}
              sx={{ flex: 1, minWidth: 160 }}
            >
              {t.nav.logSheetActive}
            </Button>
            <Button
              variant="outlined"
              size="large"
              startIcon={<HistoryIcon />}
              onClick={() => navigate('/logsheets/history')}
              sx={{ flex: 1, minWidth: 160 }}
            >
              {t.nav.logSheetHistory}
            </Button>
          </Box>
        </CardContent>
      </Card>

      {/* Sync status card */}
      <Card>
        <CardContent>
          <Typography variant="h6" gutterBottom>
            وضعیت همگام‌سازی
          </Typography>
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
            <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <Typography variant="body2" color="text.secondary">
                {t.sync.lastSync}
              </Typography>
              <Typography variant="body2" fontWeight={500}>
                {formatJalaliDateTime(lastServerSyncAt)}
              </Typography>
            </Box>
            <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <Typography variant="body2" color="text.secondary">
                در انتظار ارسال
              </Typography>
              <Chip
                label={pendingCount}
                size="small"
                color={pendingCount > 0 ? 'warning' : 'success'}
              />
            </Box>
            {failedCount > 0 && (
              <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <Typography variant="body2" color="error">
                  خطادار
                </Typography>
                <Chip label={failedCount} size="small" color="error" icon={<ErrorOutlineIcon />} />
              </Box>
            )}
            {isOnline && pendingCount > 0 && (
              <Button
                variant="outlined"
                startIcon={isSyncing ? undefined : <SyncIcon />}
                onClick={manualSync}
                disabled={isSyncing}
                size="small"
                sx={{ mt: 1, alignSelf: 'flex-start' }}
              >
                {isSyncing ? t.sync.syncing : t.sync.manualSync}
              </Button>
            )}
          </Box>
        </CardContent>
      </Card>
    </Box>
  )
}
