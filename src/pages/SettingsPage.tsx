import {
  Box,
  Card,
  CardContent,
  Typography,
  TextField,
  Button,
  Alert,
  Divider,
  InputAdornment
} from '@mui/material'
import SaveIcon from '@mui/icons-material/Save'
import { useForm, Controller } from 'react-hook-form'
import { useState } from 'react'
import { UnsentByOwnerCard } from '@/components/common/UnsentOnDevice'
import { useTabletVisibility } from '@/hooks/useTabletVisibility'
import { useSettings } from '@/hooks/useSettings'
import { getSettings } from '@/services/storage'
import { useAuth } from '@/hooks/useAuth'
import { hasPlantWideScope, isManualTagEntryAllowed } from '@/types/auth'
import { t } from '@/i18n'
import { DEFAULT_SETTINGS } from '@/services/storage/db'
import { isOrientationLockSupported } from '@/services/device/screenOrientation'
import { clampSyncInterval, fromSeconds, toSeconds } from '@/services/settings/syncInterval'
import { normalizeCaptureQuality, STANDARD_QUALITY } from '@/services/settings/captureQuality'
import { withDeviceSettings } from '@/services/settings/deviceSettings'
import { checkServerUrl, requiresReauthentication } from '@/services/settings/serverUrl'
import { applyServerUrlChange, type ServerUrlChangeOutcome } from '@/services/settings/applyServerUrlChange'
import { deviceServerFollowsPage } from '@/services/settings/deliveryServerUrl'
import { probeServer } from '@/services/api/serverProbe'
import { resolveBaseUrl } from '@/services/api/client'
import { clearAuthSession } from '@/services/auth'
import { syncManager } from '@/services/sync'
import { useScreenOrientation } from '@/hooks/useScreenOrientation'
import {
  DEFAULT_SYNCED_RETENTION_HOURS,
  normalizeDeviceRetention,
  resolveMaxDataAgeDays
} from '@/services/sync/deviceRetention'
import { normalizeOfflineSessionLimit } from '@/services/auth/offlineSession'
import { currentServerClock } from '@/services/clock/serverClock'
import type { AppSettings } from '@/types'

export function SettingsPage() {
  const { settings, updateSettings } = useSettings()
  const { authSession } = useAuth()
  const shows = useTabletVisibility()
  const isAdmin = hasPlantWideScope(authSession ?? null)
  // The policy is an AND with the viewer's own permission, so the raw switch alone can mislead:
  // an admin reading «فعال» while their own account lacks the permission would go looking for a
  // bug in the fill screen. Both answers are shown, the effective one second.
  const manualEntryEffective = isManualTagEntryAllowed(
    authSession ?? null,
    settings.nfcManualEntryEnabled
  )
  const [saved, setSaved] = useState(false)
  const [serverUrlError, setServerUrlError] = useState<string | null>(null)
  // True while the new address is being asked whether the server answers there — up to the
  // probe's own time limit. The save button is held for that long so it cannot be pressed twice.
  const [checkingServer, setCheckingServer] = useState(false)
  // In a browser's production bundle the server is the page's own origin, whatever is typed here
  // (services/settings/deliveryServerUrl.ts), so the field is shown but cannot be edited.
  const serverFixedByPage = deviceServerFollowsPage()
  const limits = settings.attachmentLimits ?? DEFAULT_SETTINGS.attachmentLimits
  const quality = normalizeCaptureQuality(settings.captureQuality) ?? STANDARD_QUALITY
  // `undefined` until a server has sent one — the purge then runs on the shipped constants.
  const retention = normalizeDeviceRetention(settings.deviceRetention)
  const maxDataAgeDays = resolveMaxDataAgeDays(settings.deviceRetention)
  // Backend V28 — shown as this device runs it: absent means it never locks.
  const offlineLimit = normalizeOfflineSessionLimit(settings.offlineSessionLimit)
  const measuredClock = currentServerClock()
  const orientationLockSupported = isOrientationLockSupported()
  // Calling the hook here re-applies the lock and reports back, so the alert below reflects
  // the choice that was just saved rather than the one in force when the app launched.
  const orientationOutcome = useScreenOrientation()

  const { control, handleSubmit } = useForm<AppSettings>({
    values: settings
  })

  const onSubmit = async (data: AppSettings) => {
    // Re-read the stored row instead of trusting the snapshot this form was built from. The
    // server-owned values below can change under an open page — a bootstrap runs on every
    // reconnect — and a form initialised minutes ago would otherwise write the policy it
    // remembers back over the one the server has since sent. That is not a cosmetic race: for
    // `nfcStrictSerialMatch` it would silently restore a scan rule an administrator changed.
    const stored = await getSettings()

    // The server address is the one field on this page that can send a credential somewhere it
    // does not belong: the API client attaches the current JWT to whatever URL is stored here,
    // so a typo, a stale address or a plain-HTTP host would hand this plant's bearer token to
    // it on the very next request.
    let serverUrl: string
    if (serverFixedByPage) {
      // Not editable here, and not read from the form even so: what is stored is the page's own
      // origin, which is also what every request uses. Writing it back heals a row an older
      // build seeded with some other address.
      serverUrl = stored.serverUrl
    } else {
      const urlCheck = checkServerUrl(data.serverUrl)
      if (urlCheck.error || !urlCheck.normalized) {
        setServerUrlError(urlCheck.error)
        return
      }
      // The normalised value, not the raw field. Storing what was typed let a stray space
      // through validation and into every subsequent request URL.
      serverUrl = urlCheck.normalized
    }
    setServerUrlError(null)

    // Changing origin ends the session. A token issued by one server is never sent to another,
    // because by the time the other one is configured there is no token left to send. Confirmed
    // first, since it logs the operator out and they may be mid-round.
    const reauth = requiresReauthentication(stored.serverUrl, serverUrl)
    if (reauth && !window.confirm(t.settings.serverUrlChangeConfirm(stored.serverUrl, serverUrl))) {
      return
    }

    // ORDER IS THE WHOLE POINT, and it used to be the other way round — see
    // `applyServerUrlChange`, which owns the sequence so that it can be tested without
    // rendering this page. On an origin change it first asks the new address whether the
    // server answers, and changes nothing if it does not.
    if (reauth) setCheckingServer(true)
    let outcome: ServerUrlChangeOutcome
    try {
      outcome = await applyServerUrlChange(reauth, {
        // Exactly the request the login page makes, resolved exactly as it resolves it — so a
        // yes here means the login screen this reloads onto can reach its server: same name,
        // same certificate trust, same network.
        verify: () => probeServer(resolveBaseUrl(serverUrl)),
        stopSync: () => syncManager.stop(),
        clearSession: clearAuthSession,
        // Only the device's own choices come from this form; every server-owned value stays as it is
        // stored now, whatever it was when the page was opened.
        save: () => updateSettings(withDeviceSettings(stored, {
          serverUrl,
          // Already milliseconds: the field converts on the way in and out (see below).
          // Converting again here multiplied the interval by 1000 on every save — including a
          // save where nobody touched the field — so 30 seconds silently became 30,000 and grew
          // from there.
          syncIntervalMs: clampSyncInterval(data.syncIntervalMs),
          screenOrientation: data.screenOrientation
        })),
        reload: () => window.location.reload()
      })
    } finally {
      setCheckingServer(false)
    }

    // Nothing was changed: the session, the sync loop and the stored address are all as they
    // were. Said on the field, where the address that did not answer is.
    if (outcome === 'unreachable') {
      setServerUrlError(t.settings.serverUrlUnreachable)
      return
    }
    // The page is going away; a "saved" tick on it would only be seen as a flicker.
    if (outcome === 'reloading') return

    syncManager.changeInterval(clampSyncInterval(data.syncIntervalMs))
    setSaved(true)
    setTimeout(() => setSaved(false), 3000)
  }

  return (
    <Box
      component="form"
      onSubmit={handleSubmit(onSubmit)}
      sx={{ maxWidth: 600, mx: 'auto', display: 'flex', flexDirection: 'column', gap: 2 }}
      noValidate
    >
      <Typography variant="h5" fontWeight={700}>
        {t.settings.title}
      </Typography>

      {saved && <Alert severity="success">{t.settings.saved}</Alert>}

      {/* Server connection */}
      <Card>
        <CardContent sx={{ display: 'flex', flexDirection: 'column', gap: 2.5 }}>
          <Typography variant="subtitle1" fontWeight={600} color="text.secondary">
            {t.settings.connection}
          </Typography>

          <Controller
            name="serverUrl"
            control={control}
            render={({ field }) => (
              <TextField
                {...field}
                label={t.settings.serverUrl}
                fullWidth
                dir="ltr"
                error={serverUrlError != null}
                // The rejection reason where the mistake is, and — when the address is fine —
                // a standing note that changing it logs you out. Said before the operator
                // commits, not only in the confirmation that follows. In a browser, where the
                // page's own origin is the server, the note says that instead.
                helperText={
                  serverUrlError ??
                  (serverFixedByPage ? t.settings.serverUrlFollowsPage : t.settings.serverUrlHint)
                }
                onChange={event => {
                  setServerUrlError(null)
                  field.onChange(event)
                }}
                // Read-only rather than disabled: the address stays selectable and copyable — an
                // administrator on the phone with support will be asked to read it out — and it
                // reads as information rather than a control that is broken.
                InputProps={{ readOnly: serverFixedByPage }}
                inputProps={{ style: { textAlign: 'left', direction: 'ltr' } }}
                // The address is left-to-right; the sentence under it is Persian. Without this
                // the helper inherits the field's `dir="ltr"` and a Persian sentence that holds a
                // URL is laid out backwards. `start`, not `right`: stylis-plugin-rtl flips every
                // physical left/right in an emotion style, so `right` here renders as `left`.
                FormHelperTextProps={{ dir: 'rtl', sx: { textAlign: 'start' } }}
              />
            )}
          />

          <Controller
            name="syncIntervalMs"
            control={control}
            render={({ field }) => (
              <TextField
                {...field}
                value={toSeconds(field.value)}
                onChange={e => field.onChange(fromSeconds(e.target.value))}
                label={t.settings.syncInterval}
                type="number"
                fullWidth
                inputProps={{ min: 10, max: 3600 }}
                InputProps={{
                  endAdornment: <InputAdornment position="end">ثانیه</InputAdornment>
                }}
              />
            )}
          />
        </CardContent>
      </Card>

      {/* Rules the device follows but does not own — shown, never edited.
          Manual tag entry is listed but not editable here: it used to be a device switch that
          *granted* the capability to anyone who could open this screen, and it is now a
          server-owned restriction ANDed with the user's permission. */}
      {isAdmin && (
        <Card variant="outlined">
          <CardContent>
            <Typography variant="subtitle1" fontWeight={700} gutterBottom>
              {t.settings.serverPolicyTitle}
            </Typography>
            <Alert severity="info" sx={{ mb: 2 }}>
              {t.settings.serverPolicyHint}
            </Alert>
            <Box
              component="dl"
              sx={{ m: 0, display: 'grid', gridTemplateColumns: '1fr auto', rowGap: 1.5, columnGap: 2 }}
            >
              <Box sx={{ display: 'contents' }}>
                <Box component="dt">
                  <Typography variant="body2" color="text.secondary">
                    {t.settings.strictSerialMatch}
                  </Typography>
                  <Typography variant="caption" color="text.disabled" component="div">
                    {t.settings.strictSerialMatchHint}
                  </Typography>
                </Box>
                <Typography component="dd" variant="body2" fontWeight={700} sx={{ m: 0 }}>
                  {settings.nfcStrictSerialMatch ? t.settings.policyOn : t.settings.policyOff}
                </Typography>
              </Box>
              <Box sx={{ display: 'contents' }}>
                <Box component="dt">
                  <Typography variant="body2" color="text.secondary">
                    {t.settings.manualTagEntry}
                  </Typography>
                  <Typography variant="caption" color="text.disabled" component="div">
                    {t.settings.manualTagEntryHint}
                  </Typography>
                </Box>
                <Box component="dd" sx={{ m: 0, textAlign: 'start' }}>
                  <Typography variant="body2" fontWeight={700}>
                    {settings.nfcManualEntryEnabled ? t.settings.policyOn : t.settings.policyOff}
                  </Typography>
                  <Typography variant="caption" color="text.disabled" component="div">
                    {t.settings.manualTagEntryYou}:{' '}
                    {manualEntryEffective ? t.settings.policyOn : t.settings.policyOff}
                  </Typography>
                </Box>
              </Box>
              {([
                [t.settings.assetHistory, t.settings.assetHistoryHint, shows.assetHistory],
                [t.settings.documentsShown, t.settings.documentsShownHint, shows.documents]
              ] as const).map(([label, hint, shown]) => (
                <Box key={label} sx={{ display: 'contents' }}>
                  <Box component="dt">
                    <Typography variant="body2" color="text.secondary">{label}</Typography>
                    <Typography variant="caption" color="text.disabled" component="div">{hint}</Typography>
                  </Box>
                  <Typography component="dd" variant="body2" fontWeight={700} sx={{ m: 0 }}>
                    {shown ? t.settings.policyOn : t.settings.policyOff}
                  </Typography>
                </Box>
              ))}
              <Box sx={{ display: 'contents' }}>
                <Box component="dt">
                  <Typography variant="body2" color="text.secondary">
                    {t.settings.imageAnnotation}
                  </Typography>
                  <Typography variant="caption" color="text.disabled" component="div">
                    {t.settings.imageAnnotationHint}
                  </Typography>
                </Box>
                <Typography component="dd" variant="body2" fontWeight={700} sx={{ m: 0 }}>
                  {settings.imageAnnotationEnabled ? t.settings.policyOn : t.settings.policyOff}
                </Typography>
              </Box>
              {/* Backend roadmap §41. Read through the same normalisation the purge uses, so the
                  numbers shown are the ones this device actually runs under. */}
              <Box sx={{ display: 'contents' }}>
                <Box component="dt">
                  <Typography variant="body2" color="text.secondary">
                    {t.settings.syncedRetention}
                  </Typography>
                  <Typography variant="caption" color="text.disabled" component="div">
                    {t.settings.syncedRetentionHint}
                  </Typography>
                </Box>
                <Box component="dd" sx={{ m: 0, textAlign: 'start' }}>
                  <Typography variant="body2" fontWeight={700}>
                    {t.settings.retentionHours(
                      retention?.syncedRetentionHours ?? DEFAULT_SYNCED_RETENTION_HOURS
                    )}
                  </Typography>
                  {!retention && (
                    <Typography variant="caption" color="text.disabled" component="div">
                      {t.settings.retentionNotReceived}
                    </Typography>
                  )}
                </Box>
              </Box>
              <Box sx={{ display: 'contents' }}>
                <Box component="dt">
                  <Typography variant="body2" color="text.secondary">
                    {t.settings.unsyncedPurge}
                  </Typography>
                  <Typography variant="caption" color="text.disabled" component="div">
                    {t.settings.unsyncedPurgeHint}
                  </Typography>
                </Box>
                <Box component="dd" sx={{ m: 0, textAlign: 'start' }}>
                  <Typography variant="body2" fontWeight={700}>
                    {!retention
                      ? t.settings.unsyncedPurgeLegacy
                      : retention.unsyncedPurgeEnabled
                        ? t.settings.unsyncedPurgeAfter(retention.unsyncedRetentionHours)
                        : t.settings.unsyncedPurgeNever}
                  </Typography>
                  {!retention && (
                    <Typography variant="caption" color="text.disabled" component="div">
                      {t.settings.retentionNotReceived}
                    </Typography>
                  )}
                </Box>
              </Box>
              {/* Backend V77. An older server sends nothing, which this device runs as «off». */}
              <Box sx={{ display: 'contents' }}>
                <Box component="dt">
                  <Typography variant="body2" color="text.secondary">
                    {t.settings.maxDataAge}
                  </Typography>
                  <Typography variant="caption" color="text.disabled" component="div">
                    {t.settings.maxDataAgeHint}
                  </Typography>
                </Box>
                <Typography component="dd" variant="body2" fontWeight={700} sx={{ m: 0, textAlign: 'start' }}>
                  {maxDataAgeDays != null ? t.settings.maxDataAgeAfter(maxDataAgeDays) : t.settings.policyOff}
                </Typography>
              </Box>
              <Box sx={{ display: 'contents' }}>
                <Box component="dt">
                  <Typography variant="body2" color="text.secondary">
                    {t.settings.offlineSessionLimit}
                  </Typography>
                  <Typography variant="caption" color="text.disabled" component="div">
                    {t.settings.offlineSessionLimitHint}
                  </Typography>
                </Box>
                <Box component="dd" sx={{ m: 0, textAlign: 'start' }}>
                  <Typography variant="body2" fontWeight={700}>
                    {offlineLimit?.enabled
                      ? t.settings.offlineSessionLimitAfter(offlineLimit.hours)
                      : t.settings.offlineSessionLimitOff}
                  </Typography>
                </Box>
              </Box>
              <Box sx={{ display: 'contents' }}>
                <Box component="dt">
                  <Typography variant="body2" color="text.secondary">
                    {t.settings.serverClockOffset}
                  </Typography>
                  <Typography variant="caption" color="text.disabled" component="div">
                    {t.settings.serverClockOffsetHint}
                  </Typography>
                </Box>
                <Box component="dd" sx={{ m: 0, textAlign: 'start' }}>
                  <Typography variant="body2" fontWeight={700}>
                    {measuredClock
                      ? t.settings.serverClockOffsetValue(Math.trunc(measuredClock.offsetMs / 60_000))
                      : t.settings.serverClockUnmeasured}
                  </Typography>
                </Box>
              </Box>
            </Box>
          </CardContent>
        </Card>
      )}

      {/* A device preference, not an account one — which is why it lives here and never syncs.
          Admin-only to change, like the NFC scan rule: an operator flipping the orientation of
          a wall-mounted tablet mid-round is not a decision that belongs to them. */}
      <Card variant="outlined" sx={{ mb: 2 }}>
        <CardContent>
          <Typography variant="subtitle1" fontWeight={700} gutterBottom>
            {t.settings.displaySection}
          </Typography>

          <Controller
            name="screenOrientation"
            control={control}
            render={({ field }) => (
              <TextField
                {...field}
                value={field.value ?? 'auto'}
                select
                fullWidth
                size="small"
                label={t.settings.screenOrientation}
                disabled={!isAdmin}
                SelectProps={{ native: true }}
                helperText={t.settings.screenOrientationHint}
              >
                <option value="auto">{t.settings.screenOrientationAuto}</option>
                <option value="portrait">{t.settings.screenOrientationPortrait}</option>
                <option value="landscape">{t.settings.screenOrientationLandscape}</option>
              </TextField>
            )}
          />

          {/* What actually happened, rather than silence. An administrator who picks Landscape
              and watches the tablet keep rotating cannot otherwise tell a browser that refuses
              to lock from a setting that did not save. */}
          {!orientationLockSupported ? (
            <Alert severity="info" sx={{ mt: 2 }}>
              {t.settings.screenOrientationUnsupported}
            </Alert>
          ) : (
            orientationOutcome && (
              <Alert
                severity={
                  orientationOutcome.applied || orientationOutcome.reason === 'auto'
                    ? 'success'
                    : orientationOutcome.reason === 'notInstalled'
                      ? 'warning'
                      : 'info'
                }
                sx={{ mt: 2 }}
              >
                {orientationOutcome.applied
                  ? t.settings.screenOrientationApplied
                  : orientationOutcome.reason === 'auto'
                    ? t.settings.screenOrientationAutoActive
                    : orientationOutcome.reason === 'notInstalled'
                      ? t.settings.screenOrientationNotInstalled
                      : t.settings.screenOrientationRefused}
              </Alert>
            )
          )}

          {!isAdmin && (
            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>
              {t.settings.adminOnly}
            </Typography>
          )}
        </CardContent>
      </Card>

      {/* Server-owned, so read-only and admin-only: showing it to an operator would invite a
          support call about a setting they cannot change, and the value they see would be
          whatever the last bootstrap brought rather than anything they control. */}
      {isAdmin && (
        <Card variant="outlined">
          <CardContent>
            <Typography variant="subtitle1" fontWeight={700} gutterBottom>
              {t.attachments.limitsTitle}
            </Typography>
            <Alert severity="info" sx={{ mb: 2 }}>
              {t.attachments.limitsHint}
            </Alert>
            <Box component="dl" sx={{ m: 0, display: 'grid', gridTemplateColumns: '1fr auto', rowGap: 1, columnGap: 2 }}>
              {[
                [t.attachments.limitImages, limits.maxImagesPerField],
                [t.attachments.limitAudios, limits.maxAudiosPerField],
                [t.attachments.limitVideos, limits.maxVideosPerField],
                [t.attachments.limitAudioSeconds, limits.maxAudioSeconds],
                [t.attachments.limitVideoSeconds, limits.maxVideoSeconds],
                [t.attachments.qualityPhoto, t.attachments.qualityLevel[quality.photo]],
                [t.attachments.qualityVideo, t.attachments.qualityLevel[quality.video]],
                [t.attachments.qualityAudio, t.attachments.qualityLevel[quality.audio]]
              ].map(([label, value]) => (
                <Box key={String(label)} sx={{ display: 'contents' }}>
                  <Typography component="dt" variant="body2" color="text.secondary">
                    {label}
                  </Typography>
                  <Typography component="dd" variant="body2" fontWeight={700} sx={{ m: 0 }}>
                    {String(value)}
                  </Typography>
                </Box>
              ))}
            </Box>
          </CardContent>
        </Card>
      )}

      {isAdmin && <UnsentByOwnerCard />}

      <Divider />

      <Button
        type="submit"
        variant="contained"
        size="large"
        startIcon={<SaveIcon />}
        disabled={checkingServer}
        sx={{ alignSelf: 'flex-end', minWidth: 140 }}
      >
        {checkingServer ? t.settings.serverUrlChecking : t.settings.save}
      </Button>
    </Box>
  )
}
