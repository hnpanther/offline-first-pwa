import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom'
import { ThemeProvider, CssBaseline } from '@mui/material'
import { CacheProvider } from '@emotion/react'
import createCache from '@emotion/cache'
import { prefixer } from 'stylis'
import rtlPlugin from 'stylis-plugin-rtl'
import { theme } from '@/theme'
import { AppLayout } from '@/components/layout/AppLayout'
import { BackNavigationController } from '@/components/layout/BackNavigationController'
import { ProtectedRoute } from '@/components/auth/ProtectedRoute'
import { PermissionRoute } from '@/components/auth/PermissionRoute'
import { canFillForms, canManageNfcSerial, canVerifyForms, hasPlantWideScope } from '@/types/auth'
import { Dashboard } from '@/pages/Dashboard'
import { SettingsPage } from '@/pages/SettingsPage'
import { LogSheetListPage } from '@/pages/LogSheetListPage'
import { LogSheetFillPage } from '@/pages/LogSheetFillPage'
import { FormListPage } from '@/pages/FormListPage'
import { FormFillPage } from '@/pages/FormFillPage'
import { NfcInspectPage } from '@/pages/NfcInspectPage'
import { FormVerifyPage } from '@/pages/FormVerifyPage'
import { DeviceCheckPage } from '@/pages/DeviceCheckPage'
import { LoginPage } from '@/pages/LoginPage'
import { useAuthInit } from '@/hooks/useAuth'

const rtlCache = createCache({
  key: 'muirtl',
  stylisPlugins: [prefixer, rtlPlugin]
})

function AuthBootstrap({ children }: { children: React.ReactNode }) {
  useAuthInit()
  return <>{children}</>
}

import { useScreenOrientation } from '@/hooks/useScreenOrientation'

export function App() {
  // Re-applied on every launch: an orientation lock does not survive the app being closed,
  // so the stored preference has to be put back each time rather than only when it changes.
  useScreenOrientation()

  return (
    <CacheProvider value={rtlCache}>
      <ThemeProvider theme={theme}>
        <CssBaseline />
        <BrowserRouter>
          <BackNavigationController />
          <AuthBootstrap>
            <Routes>
              <Route path="/login" element={<LoginPage />} />
              <Route
                element={
                  <ProtectedRoute>
                    <AppLayout />
                  </ProtectedRoute>
                }
              >
                <Route index element={<Dashboard />} />
                <Route path="logsheets">
                  <Route index element={<Navigate to="active" replace />} />
                  <Route path="active" element={<LogSheetListPage mode="active" />} />
                  <Route path="history" element={<LogSheetListPage mode="history" />} />
                  <Route path=":localId" element={<LogSheetFillPage />} />
                </Route>
                <Route path="forms">
                  <Route
                    index
                    element={
                      <PermissionRoute allow={canFillForms}>
                        <FormListPage mode="active" />
                      </PermissionRoute>
                    }
                  />
                  <Route
                    path="history"
                    element={
                      <PermissionRoute allow={canFillForms}>
                        <FormListPage mode="history" />
                      </PermissionRoute>
                    }
                  />
                  <Route
                    path="new/:formId"
                    element={
                      <PermissionRoute allow={canFillForms}>
                        <FormFillPage />
                      </PermissionRoute>
                    }
                  />
                  <Route
                    path=":localId"
                    element={
                      <PermissionRoute allow={canFillForms}>
                        <FormFillPage />
                      </PermissionRoute>
                    }
                  />
                </Route>
                <Route path="verify" element={<PermissionRoute allow={canVerifyForms}><FormVerifyPage /></PermissionRoute>} />
                <Route path="nfc-inspect" element={<PermissionRoute allow={canManageNfcSerial}><NfcInspectPage /></PermissionRoute>} />
                {/* Device-only: it reads this tablet's own capabilities and talks to no
                    server, so it is gated on the same admin reach as the inspector beside
                    it rather than on a permission of its own. */}
                <Route path="device-check" element={<PermissionRoute allow={canManageNfcSerial}><DeviceCheckPage /></PermissionRoute>} />
                <Route path="settings" element={<PermissionRoute allow={hasPlantWideScope}><SettingsPage /></PermissionRoute>} />
                {/*
                  Master data, asset registry and log-sheet templates are managed in the web
                  admin panel, not here — the PWA only ever consumes them through log-sheet
                  bundles. The old routes redirect so existing bookmarks/PWA shortcuts land
                  somewhere sensible instead of a blank screen.
                */}
                <Route path="master-data/*" element={<Navigate to="/" replace />} />
                <Route path="logsheet-templates" element={<Navigate to="/" replace />} />
                <Route path="admin" element={<Navigate to="/" replace />} />
                <Route path="records" element={<Navigate to="/" replace />} />
                <Route path="*" element={<Navigate to="/" replace />} />
              </Route>
            </Routes>
          </AuthBootstrap>
        </BrowserRouter>
      </ThemeProvider>
    </CacheProvider>
  )
}
