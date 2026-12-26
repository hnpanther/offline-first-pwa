import { useState } from 'react'
import { Box, Toolbar } from '@mui/material'
import { Outlet } from 'react-router-dom'
import { Header } from './Header'
import { Sidebar } from './Sidebar'
import { useOnlineStatus } from '@/hooks/useOnlineStatus'
import { useServerReachabilityRecovery } from '@/hooks/useServerReachabilityRecovery'
import { useSyncManager } from '@/hooks/useSync'
import { useMasterDataSync } from '@/hooks/useMasterDataSync'
import { useInboxSync } from '@/hooks/useInboxSync'
import { InstallPwaPrompt } from '@/components/common/InstallPwaPrompt'
import { AppUpdateNotice } from '@/components/common/AppUpdateNotice'
import { ClockNotice } from '@/components/common/ClockNotice'
import { SessionBindingNotice } from '@/components/common/SessionBindingNotice'
import { OfflineSessionNotice } from '@/components/common/OfflineSessionNotice'
import { useOfflineSessionGuard } from '@/hooks/useOfflineSessionGuard'
import { useDeviceStatusWatch } from '@/hooks/useDeviceStatusWatch'

const DRAWER_WIDTH = 240

export function AppLayout() {
  const [sidebarOpen, setSidebarOpen] = useState(false)

  // Global hooks — must run for the lifetime of the app
  useOnlineStatus()
  // §62 invariant 6: a server believed down is asked again, so nothing stays disabled after it returns.
  useServerReachabilityRecovery()
  useSyncManager()
  useMasterDataSync()
  useInboxSync(true)
  // Backend V28: lock a session that has gone too long without the server, never mid-form.
  const offlineSession = useOfflineSessionGuard()
  // Backend V28: a revoke or wipe order reaches a signed-in tablet within 30 minutes online, even
  // when its session is not tied to the device (opened while enrolment was off).
  useDeviceStatusWatch()

  return (
    <Box sx={{ display: 'flex', minHeight: '100vh', bgcolor: 'background.default' }}>
      <Header onMenuToggle={() => setSidebarOpen(v => !v)} />

      <Sidebar open={sidebarOpen} onClose={() => setSidebarOpen(false)} />

      <Box
        component="main"
        sx={{
          flexGrow: 1,
          // In RTL, stylis-plugin-rtl flips ml→margin-right, leaving room for the right-side drawer
          ml: { md: `${DRAWER_WIDTH}px` },
          minHeight: '100vh',
          display: 'flex',
          flexDirection: 'column',
          // Without this a flex item refuses to shrink below its content, so any
          // page with a wide row pushes the whole main column past the viewport.
          minWidth: 0
        }}
      >
        {/* Spacer so content starts below AppBar */}
        <Toolbar />

        <Box sx={{ flexGrow: 1, p: { xs: 1.5, sm: 2, md: 3 } }}>
          <InstallPwaPrompt />
          <AppUpdateNotice />
          <ClockNotice />
          <SessionBindingNotice />
          <OfflineSessionNotice verdict={offlineSession} />
          <Outlet />
        </Box>
      </Box>
    </Box>
  )
}
