import {
  Box,
  Typography,
  Button,
  Card,
  CardContent,
  Stack,
  Chip,
  Alert,
  CircularProgress,
  Divider,
  IconButton,
  TextField,
  Pagination,
  Tooltip
} from '@mui/material'
import OpenInNewIcon from '@mui/icons-material/OpenInNew'
import SearchIcon from '@mui/icons-material/Search'
import SyncIcon from '@mui/icons-material/Sync'
import BackHandIcon from '@mui/icons-material/BackHand'
import CloudOffIcon from '@mui/icons-material/CloudOff'
import UndoIcon from '@mui/icons-material/Undo'
import PersonAddIcon from '@mui/icons-material/PersonAdd'
import SwapHorizIcon from '@mui/icons-material/SwapHoriz'
import RestoreIcon from '@mui/icons-material/Restore'
import { useState, useEffect, useCallback, useMemo } from 'react'
import { useNavigate } from 'react-router-dom'
import { useLogSheets } from '@/hooks/useLogSheets'
import { useInboxSync } from '@/hooks/useInboxSync'
import { useAppStore } from '@/store'
import { claimLogSheet, releaseLogSheet, assignLogSheet, reassignLogSheet } from '@/services/api'
import { ensureLocalLogSheet, applyLogSheetBundle } from '@/services/sync/logSheetSync'
import { getLogSheetByServerId, updateLogSheet } from '@/services/storage'
import { t } from '@/i18n'
import type { LogSheet } from '@/types'
import type { ServerLogSheet } from '@/services/api'
import { toIdString } from '@/utils/ids'
import { canAssignWork } from '@/types/auth'
import { SYNC_OUTCOME_MESSAGES, isHistoryLogSheet, isActiveLogSheet, resolveLocalLogSheetStatusChip, isRevokedAssignment, isSupersededSyncError, isCancelledDraft } from '@/utils/logSheetStatus'
import { canReachServer, isEffectivelyOffline } from '@/utils/connectivity'
import { excuseChip } from '@/utils/roundExcuse'
import { ScopeLabel } from '@/components/common/ScopeLabel'
import { LogSheetIdentityMeta } from '@/components/common/LogSheetIdentityMeta'
import { loadLogSheetsForSessionUser } from '@/services/auth/sessionContext'
import { AssignOperatorDialog } from '@/components/logsheet/AssignOperatorDialog'
import RestoreArchivedWorkDialog from '@/components/logsheets/RestoreArchivedWorkDialog'
import { parseArchivedLogSheetViewId } from '@/services/storage/logSheetArchive'
import { buildRestorePlan, restoreArchivedEntries } from '@/services/storage/restoreArchivedWork'
import type { RestorePlan, RestoreRefusal } from '@/services/storage/restoreArchivedWork'
import { errorMessageFa } from '@/utils/storageError'
import { formatJalaliDateTime } from '@/utils/formatDate'

const PAGE_SIZE = 20

/**
 * Why a restore was declined, in the operator's words.
 *
 * <p>Every refusal is a real state the plan could not have anticipated: a background sync ran
 * between the moment the dialog opened and the moment they confirmed, and the sheet moved on.
 * Saying which one it was is the difference between a user retrying and a user giving up.
 */
const RESTORE_REFUSALS: Record<RestoreRefusal, string> = {
  'no-archive': t.restoreArchived.refusalNoArchive,
  'no-live-sheet': t.restoreArchived.refusalNoLiveSheet,
  'not-your-work': t.restoreArchived.refusalNotYourWork,
  'sheet-not-editable': t.restoreArchived.refusalNotEditable
}

// Asia/Tehran like every other time in the app (issue S-16), never the device's zone.
const formatDate = (ts: number) => formatJalaliDateTime(ts)

interface LogSheetListPageProps {
  mode: 'active' | 'history'
}

function serverStatusLabel(status?: string | null): string {
  switch (status) {
    case 'ASSIGNED': return 'اختصاص یافته'
    case 'IN_PROGRESS': return 'در حال انجام'
    case 'PENDING': return 'در انتظار پیک‌آپ'
    case 'SUBMITTED': return 'ارسال شده'
    case 'APPROVED': return 'تأییدشده'
    case 'EXPIRED': return 'منقضی'
    case 'CANCELLED': return 'لغو شده'
    default: return status ?? '—'
  }
}

function resolveAssignedStatusChip(
  sheet: ServerLogSheet,
  local?: LogSheet
): { label: string; color: 'primary' | 'warning' | 'success' | 'error' | 'default' } {
  if (local) {
    return resolveLocalLogSheetStatusChip(local)
  }
  return { label: serverStatusLabel(sheet.status), color: 'primary' }
}

export function LogSheetListPage({ mode }: LogSheetListPageProps) {
  const navigate = useNavigate()
  const isOnline = useAppStore(s => s.isOnline)
  const serverReachable = useAppStore(s => s.serverReachable)
  const canUseServer = canReachServer(isOnline, serverReachable)
  const effectivelyOffline = isEffectivelyOffline(isOnline, serverReachable)
  const authSession = useAppStore(s => s.authSession)
  const sessionUserId = useAppStore(s => s.sessionUserId)
  const inboxAssigned = useAppStore(s => s.inboxAssigned)
  const inboxAvailable = useAppStore(s => s.inboxAvailable)
  const inboxTeamOpen = useAppStore(s => s.inboxTeamOpen)
  const inboxLoading = useAppStore(s => s.inboxLoading)
  const inboxError = useAppStore(s => s.inboxError)
  const inboxWarning = useAppStore(s => s.inboxWarning)
  const inboxLastSyncAt = useAppStore(s => s.inboxLastSyncAt)
  const lastSyncAt = useAppStore(s => s.lastSyncAt)
  const isSupervisor = canAssignWork(authSession ?? null)
  const { refreshInbox } = useInboxSync()
  const { logs, loading, refresh: refreshLocal } = useLogSheets()

  const inboxAssignedIds = useMemo(
    () => new Set(inboxAssigned.map(s => toIdString(s.id))),
    [inboxAssigned]
  )

  const [userLogs, setUserLogs] = useState<LogSheet[]>([])
  /** Keyed by the archived card's synthetic localId, so a card can ask "is there anything to offer?" */
  const [restorePlans, setRestorePlans] = useState<Map<string, RestorePlan>>(new Map())

  useEffect(() => {
    let cancelled = false
    void loadLogSheetsForSessionUser(logs, sessionUserId, inboxAssignedIds).then(
      async merged => {
        if (cancelled) return
        setUserLogs(merged)

        // Only archived cards can offer a restore, and a device holds at most a handful of them,
        // so this is a couple of Dexie reads rather than one per sheet in the list.
        const plans = new Map<string, RestorePlan>()
        for (const sheet of merged) {
          const parsed = parseArchivedLogSheetViewId(sheet.localId)
          if (!parsed || !sessionUserId) continue
          const plan = await buildRestorePlan(parsed.serverId, toIdString(sessionUserId))
          if (plan) plans.set(sheet.localId, plan)
        }
        if (!cancelled) setRestorePlans(plans)
      }
    )
    return () => {
      cancelled = true
    }
  }, [logs, sessionUserId, inboxAssignedIds])

  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const [actionError, setActionError] = useState<string | null>(null)
  const [claimingId, setClaimingId] = useState<string | null>(null)
  const [releasingId, setReleasingId] = useState<string | null>(null)
  const [assignTarget, setAssignTarget] = useState<{
    sheet: ServerLogSheet
    mode: 'assign' | 'reassign'
  } | null>(null)
  const [assigning, setAssigning] = useState(false)
  const [restoreTarget, setRestoreTarget] = useState<RestorePlan | null>(null)
  const [restoring, setRestoring] = useState(false)
  const [restoreNotice, setRestoreNotice] = useState<string | null>(null)

  useEffect(() => setPage(1), [search, mode])

  useEffect(() => {
    void refreshLocal()
  }, [mode, refreshLocal])

  useEffect(() => {
    if (mode === 'active' && inboxLastSyncAt != null) {
      void refreshLocal()
    }
  }, [mode, inboxLastSyncAt, refreshLocal])

  useEffect(() => {
    if (mode === 'active' && lastSyncAt != null) {
      void refreshLocal()
    }
  }, [mode, lastSyncAt, refreshLocal])

  const openSheet = useCallback(
    async (serverSheet: ServerLogSheet) => {
      setActionError(null)
      try {
        const local = await ensureLocalLogSheet(serverSheet, {
          refreshBundleOnline: canUseServer
        })
        await refreshLocal()
        navigate(`/logsheets/${local.localId}`)
      } catch (err) {
        setActionError(errorMessageFa(err, 'خطا در باز کردن کار'))
      }
    },
    [navigate, refreshLocal, canUseServer]
  )

  const handleClaim = async (sheet: ServerLogSheet) => {
    if (!canUseServer) {
      setActionError(t.inbox.pickupRequiresOnline)
      return
    }
    setActionError(null)
    setClaimingId(toIdString(sheet.id))
    try {
      const bundle = await claimLogSheet(sheet.id)
      await applyLogSheetBundle(bundle)
      await refreshInbox()
      const local = await getLogSheetByServerId(toIdString(bundle.sheet.id))
      if (local) {
        navigate(`/logsheets/${local.localId}`)
      } else {
        await openSheet(bundle.sheet)
      }
    } catch (err) {
      setActionError(errorMessageFa(err, t.inbox.claimFailed))
    } finally {
      setClaimingId(null)
    }
  }

  const handleOpenAssigned = async (sheet: ServerLogSheet) => {
    const serverId = toIdString(sheet.id)
    const existing = await getLogSheetByServerId(serverId)
    if (existing && isSupersededSyncError(existing)) {
      setActionError(SYNC_OUTCOME_MESSAGES.SUPERSEDED)
      return
    }
    if (!existing && !canUseServer) {
      setActionError(t.inbox.pickupRequiresOnline)
      return
    }
    // Ensure local copy; online refresh pulls latest bundle (NFC/asset updates).
    await openSheet(sheet)
  }

  const handleRelease = async (sheet: ServerLogSheet) => {
    if (!canUseServer) {
      setActionError(t.inbox.pickupRequiresOnline)
      return
    }
    const serverId = toIdString(sheet.id)
    setReleasingId(serverId)
    setActionError(null)
    try {
      await releaseLogSheet(sheet.id)
      const local = await getLogSheetByServerId(serverId)
      if (local) {
        await updateLogSheet(local.localId, {
          syncStatus: 'failed',
          syncError: SYNC_OUTCOME_MESSAGES.REVOKED
        })
      }
      await refreshInbox()
      await refreshLocal()
    } catch (err) {
      setActionError(errorMessageFa(err, t.inbox.releaseFailed))
    } finally {
      setReleasingId(null)
    }
  }

  const handleAssignConfirm = async (operatorId: number) => {
    if (!assignTarget || !canUseServer) return
    setAssigning(true)
    setActionError(null)
    try {
      const { sheet, mode } = assignTarget
      const serverId = toIdString(sheet.id)
      if (mode === 'assign') {
        await assignLogSheet(sheet.id, operatorId)
      } else {
        await reassignLogSheet(sheet.id, operatorId)
      }
      const local = await getLogSheetByServerId(serverId)
      if (local) {
        await updateLogSheet(local.localId, {
          syncStatus: 'failed',
          syncError: SYNC_OUTCOME_MESSAGES.REVOKED
        })
      }
      setAssignTarget(null)
      await refreshInbox()
      await refreshLocal()
    } catch (err) {
      setActionError(errorMessageFa(err, t.inbox.assignFailed))
    } finally {
      setAssigning(false)
    }
  }

  /**
   * Copy the chosen assets back into the live sheet, then take the operator to it.
   *
   * <p>The plan is rebuilt inside {@link restoreArchivedEntries}, so a sync that landed while the
   * dialog was open cannot make this write something the operator was never shown: it refuses
   * instead, and the refusal is what they read. Navigating afterwards is the point of the whole
   * action — the values are back in a form they still have to review and submit.
   */
  const handleRestoreConfirm = async (assetIds: string[]) => {
    if (!restoreTarget || !sessionUserId) return
    setRestoring(true)
    setActionError(null)
    setRestoreNotice(null)
    try {
      const outcome = await restoreArchivedEntries(
        restoreTarget.serverId,
        toIdString(sessionUserId),
        assetIds
      )
      if (outcome.refusal) {
        setActionError(RESTORE_REFUSALS[outcome.refusal])
        setRestoreTarget(null)
        await refreshLocal()
        return
      }
      if (outcome.restoredAssetIds.length === 0) {
        setActionError(t.restoreArchived.nothing)
        setRestoreTarget(null)
        return
      }
      const liveLocalId = restoreTarget.liveLocalId
      setRestoreTarget(null)
      setRestoreNotice(
        t.restoreArchived.done.replace('{{count}}', String(outcome.restoredAssetIds.length))
      )
      await refreshLocal()
      navigate(`/logsheets/${liveLocalId}`)
    } catch (err) {
      setActionError(errorMessageFa(err, t.restoreArchived.failed))
    } finally {
      setRestoring(false)
    }
  }

  const localActiveWork = useMemo(
    () => userLogs.filter(l => l.serverId && isActiveLogSheet(l)),
    [userLogs]
  )

  const localByServerId = useMemo(() => {
    const map = new Map<string, LogSheet>()
    for (const log of userLogs) {
      if (!log.serverId) continue
      const key = toIdString(log.serverId)
      const existing = map.get(key)
      if (!existing) {
        map.set(key, log)
        continue
      }
      const preferCurrent =
        (log.status === 'submitted' && existing.status !== 'submitted') ||
        (log.status === existing.status && log.updatedAt > existing.updatedAt)
      if (preferCurrent) map.set(key, log)
    }
    return map
  }, [userLogs])

  const offlineLocalCards = useMemo(() => {
    if (!effectivelyOffline) return []
    const inboxIds = new Set([
      ...inboxAssigned.map(s => toIdString(s.id)),
      ...inboxTeamOpen.map(s => toIdString(s.id))
    ])
    return localActiveWork.filter(l => !inboxIds.has(toIdString(l.serverId!)))
  }, [effectivelyOffline, inboxAssigned, inboxTeamOpen, localActiveWork])

  // Active: assigned from server inbox + local drafts not yet in history
  // History: submitted sheets + expired local drafts
  const historyLogs = userLogs.filter(log => isHistoryLogSheet(log))

  const filteredHistory = historyLogs.filter(log => {
    const q = search.toLowerCase()
    if (!q) return true
    return (
      log.templateName.toLowerCase().includes(q) ||
      log.scopeSummary.toLowerCase().includes(q) ||
      (log.operatorName ?? '').toLowerCase().includes(q)
    )
  })

  const filteredAssigned = inboxAssigned.filter(s => {
    const local = localByServerId.get(toIdString(s.id))
    if (local?.status === 'submitted' && local.syncStatus === 'synced') return false
    const q = search.toLowerCase()
    if (!q) return true
    return (
      (s.templateName ?? '').toLowerCase().includes(q) ||
      (s.scopeSummary ?? '').toLowerCase().includes(q)
    )
  })

  const filteredAvailable = inboxAvailable.filter(s => {
    const q = search.toLowerCase()
    if (!q) return true
    return (
      (s.templateName ?? '').toLowerCase().includes(q) ||
      (s.scopeSummary ?? '').toLowerCase().includes(q)
    )
  })

  const filteredTeamOpen = inboxTeamOpen.filter(s => {
    const q = search.toLowerCase()
    if (!q) return true
    return (
      (s.templateName ?? '').toLowerCase().includes(q) ||
      (s.scopeSummary ?? '').toLowerCase().includes(q) ||
      (s.operatorName ?? '').toLowerCase().includes(q)
    )
  })

  const totalPages =
    mode === 'history'
      ? Math.ceil(filteredHistory.length / PAGE_SIZE)
      : Math.ceil((filteredAssigned.length + filteredAvailable.length) / PAGE_SIZE)

  const paginatedHistory = filteredHistory.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)

  const syncStatusLabel = (log: LogSheet) => resolveLocalLogSheetStatusChip(log).label

  const syncStatusColor = (log: LogSheet) => resolveLocalLogSheetStatusChip(log).color

  const renderExcuseChip = (log: LogSheet | undefined) => {
    const chip = log && excuseChip(log, sessionUserId)
    return chip
      ? <Chip label={chip.label} color={chip.color} size="small" variant="outlined" sx={{ alignSelf: 'flex-start' }} />
      : null
  }

  const historyCardBorderColor = (log: LogSheet) => {
    if (isRevokedAssignment(log)) return 'warning.main'
    if (isCancelledDraft(log)) return 'error.main'
    if (log.status === 'submitted' && log.syncStatus === 'synced') return 'success.main'
    if (log.syncStatus === 'failed') return 'error.main'
    return 'grey.400'
  }

  const renderServerCard = (
    sheet: ServerLogSheet,
    variant: 'assigned' | 'available' | 'team'
  ) => {
    const serverId = toIdString(sheet.id)
    const localLog = localByServerId.get(serverId)
    const isClaiming = claimingId === serverId
    const isReleasing = releasingId === serverId
    const borderColor =
      variant === 'assigned' ? 'primary.main' : variant === 'team' ? 'warning.main' : 'info.main'
    const statusChip =
      variant === 'assigned'
        ? resolveAssignedStatusChip(sheet, localLog)
        : { label: serverStatusLabel(sheet.status), color: (variant === 'team' ? 'warning' : 'info') as 'warning' | 'info' }

    return (
      <Card
        key={`${variant}-${serverId}`}
        variant="outlined"
        sx={{
          borderRight: '4px solid',
          borderRightColor: borderColor
        }}
      >
        <CardContent sx={{ pb: '8px !important' }}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 0.75 }}>
            <Box sx={{ flex: 1 }}>
              <Typography variant="subtitle1" fontWeight={700}>
                {sheet.templateName}
              </Typography>
              <ScopeLabel
                scopeSummary={sheet.scopeSummary}
                templateId={sheet.templateId != null ? toIdString(sheet.templateId) : undefined}
                scopeDisplayLabel={localLog?.scopeDisplayLabel}
              />
            </Box>
            <Chip
              label={statusChip.label}
              size="small"
              color={statusChip.color}
              variant="outlined"
            />
            {variant === 'assigned' ? (
              <Button
                size="small"
                variant="contained"
                startIcon={<OpenInNewIcon />}
                onClick={() => void handleOpenAssigned(sheet)}
              >
                {t.inbox.open}
              </Button>
            ) : variant === 'team' ? (
              <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap>
                <Tooltip title={!canUseServer ? t.inbox.pickupRequiresOnline : ''} arrow>
                  <span>
                    <Button
                      size="small"
                      variant="outlined"
                      color="warning"
                      disabled={!canUseServer || isReleasing}
                      startIcon={
                        isReleasing ? <CircularProgress size={14} color="inherit" /> : <UndoIcon />
                      }
                      onClick={() => void handleRelease(sheet)}
                    >
                      {isReleasing ? t.inbox.releasing : t.inbox.release}
                    </Button>
                  </span>
                </Tooltip>
                {isSupervisor && (
                  <Tooltip title={!canUseServer ? t.inbox.pickupRequiresOnline : ''} arrow>
                    <span>
                      <Button
                        size="small"
                        variant="outlined"
                        disabled={!canUseServer}
                        startIcon={<SwapHorizIcon />}
                        onClick={() => setAssignTarget({ sheet, mode: 'reassign' })}
                      >
                        {t.inbox.reassignTitle}
                      </Button>
                    </span>
                  </Tooltip>
                )}
              </Stack>
            ) : (
              <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap>
                <Tooltip title={!canUseServer ? t.inbox.pickupRequiresOnline : ''} arrow>
                  <span>
                    <Button
                      size="small"
                      variant="contained"
                      color="info"
                      disabled={!canUseServer || isClaiming}
                      startIcon={
                        isClaiming ? (
                          <CircularProgress size={14} color="inherit" />
                        ) : !canUseServer ? (
                          <CloudOffIcon />
                        ) : (
                          <BackHandIcon />
                        )
                      }
                      onClick={() => void handleClaim(sheet)}
                    >
                      {isClaiming ? t.inbox.claiming : t.inbox.claim}
                    </Button>
                  </span>
                </Tooltip>
                {isSupervisor && (
                  <Tooltip title={!canUseServer ? t.inbox.pickupRequiresOnline : ''} arrow>
                    <span>
                      <Button
                        size="small"
                        variant="outlined"
                        color="secondary"
                        disabled={!canUseServer}
                        startIcon={<PersonAddIcon />}
                        onClick={() => setAssignTarget({ sheet, mode: 'assign' })}
                      >
                        {t.inbox.assign}
                      </Button>
                    </span>
                  </Tooltip>
                )}
              </Stack>
            )}
          </Box>

          <Box sx={{ display: 'flex', gap: 2, flexWrap: 'wrap', flexDirection: 'column' }}>
            <LogSheetIdentityMeta serverId={sheet.id} createdAt={sheet.createdAt} />
            {sheet.dueAt && (
              <Typography variant="caption" color="text.secondary">
                مهلت: {formatDate(sheet.dueAt)}
              </Typography>
            )}
            {variant === 'team' && sheet.operatorName && (
              <Typography variant="caption" color="text.secondary">
                {t.inbox.assignee}: {sheet.operatorName}
              </Typography>
            )}
            {sheet.assignmentType === 'SUPERVISOR_ASSIGNED' && (
              <Chip label="اختصاص سرپرست" size="small" variant="outlined" />
            )}
            {variant === 'assigned' && renderExcuseChip(localLog)}
          </Box>
        </CardContent>
      </Card>
    )
  }

  return (
    <Box sx={{ maxWidth: 720, mx: 'auto' }}>
      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 2 }}>
        <Typography variant="h5" fontWeight={700}>
          {mode === 'active' ? t.nav.logSheetActive : t.nav.logSheetHistory}
        </Typography>
        {mode === 'active' && (
          <Button
            size="small"
            variant="outlined"
            startIcon={inboxLoading ? <CircularProgress size={14} /> : <SyncIcon />}
            onClick={() => void refreshInbox(true)}
            disabled={!canUseServer || inboxLoading}
          >
            {t.inbox.refresh}
          </Button>
        )}
      </Box>

      {mode === 'active' && effectivelyOffline && (
        <Alert severity="warning" sx={{ mb: 2 }} icon={<CloudOffIcon />}>
          {t.inbox.offlineHint}
        </Alert>
      )}

      {inboxWarning && mode === 'active' && (
        <Alert severity="warning" sx={{ mb: 2 }} onClose={() => useAppStore.getState().setInboxWarning(null)}>
          {inboxWarning}
        </Alert>
      )}

      {inboxError && mode === 'active' && (
        <Alert severity="error" sx={{ mb: 2 }} onClose={() => useAppStore.getState().setInboxError(null)}>
          {inboxError}
        </Alert>
      )}

      {actionError && (
        <Alert severity="error" sx={{ mb: 2 }} onClose={() => setActionError(null)}>
          {actionError}
        </Alert>
      )}

      {restoreNotice && (
        <Alert severity="success" sx={{ mb: 2 }} onClose={() => setRestoreNotice(null)}>
          {restoreNotice}
        </Alert>
      )}

      {mode === 'active' && inboxLastSyncAt && (
        <Typography variant="caption" color="text.disabled" sx={{ mb: 1, display: 'block' }}>
          {t.inbox.lastSync}: {formatDate(inboxLastSyncAt)}
        </Typography>
      )}

      <TextField
        size="small"
        placeholder="جستجو..."
        value={search}
        onChange={e => setSearch(e.target.value)}
        fullWidth
        sx={{ mb: 1 }}
        InputProps={{
          startAdornment: (
            <SearchIcon fontSize="small" sx={{ ml: 0.5, color: 'text.disabled', mr: 0.5 }} />
          )
        }}
      />

      {(loading || (mode === 'active' && inboxLoading && inboxAssigned.length === 0 && inboxLastSyncAt == null)) ? (
        <Box sx={{ display: 'flex', justifyContent: 'center', py: 4 }}>
          <CircularProgress />
        </Box>
      ) : mode === 'active' ? (
        <>
          <Typography variant="subtitle2" fontWeight={700} sx={{ mb: 1, mt: 1 }}>
            {t.inbox.myWork} ({filteredAssigned.length})
          </Typography>
          {filteredAssigned.length === 0 && offlineLocalCards.length === 0 ? (
            <Alert severity="info" sx={{ mb: 2 }}>{t.inbox.noAssigned}</Alert>
          ) : (
            <Stack spacing={1.5} sx={{ mb: 3 }}>
              {filteredAssigned.map(s => renderServerCard(s, 'assigned'))}
              {offlineLocalCards.map(log => {
                const statusChip = resolveLocalLogSheetStatusChip(log)
                return (
                <Card
                  key={`local-${log.localId}`}
                  variant="outlined"
                  sx={{ borderRight: '4px solid', borderRightColor: 'grey.400' }}
                >
                  <CardContent sx={{ pb: '8px !important' }}>
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                      <Box sx={{ flex: 1 }}>
                        <Typography variant="subtitle1" fontWeight={700}>
                          {log.templateName}
                        </Typography>
                        <ScopeLabel
                          scopeSummary={log.scopeSummary}
                          templateId={log.templateId}
                          scopeDisplayLabel={log.scopeDisplayLabel}
                        />
                      </Box>
                      <Chip
                        label={statusChip.label}
                        size="small"
                        color={statusChip.color}
                        variant="outlined"
                      />
                      <Button
                        size="small"
                        variant="outlined"
                        onClick={() => navigate(`/logsheets/${log.localId}`)}
                      >
                        {t.inbox.open}
                      </Button>
                    </Box>
                    {renderExcuseChip(log)}
                  </CardContent>
                </Card>
                )
              })}
            </Stack>
          )}

          {isSupervisor && filteredTeamOpen.length > 0 && (
            <>
              <Divider sx={{ my: 2 }} />
              <Typography variant="subtitle2" fontWeight={700} sx={{ mb: 1 }}>
                {t.inbox.teamWork} ({filteredTeamOpen.length})
              </Typography>
              <Stack spacing={1.5} sx={{ mb: 3 }}>
                {filteredTeamOpen.map(s => renderServerCard(s, 'team'))}
              </Stack>
            </>
          )}

          <Divider sx={{ my: 2 }} />

          <Typography variant="subtitle2" fontWeight={700} sx={{ mb: 1 }}>
            {t.inbox.pickupPool} ({filteredAvailable.length})
          </Typography>
          {filteredAvailable.length === 0 ? (
            <Alert severity="info">{t.inbox.noAvailable}</Alert>
          ) : (
            <Stack spacing={1.5}>
              {filteredAvailable.map(s => renderServerCard(s, 'available'))}
            </Stack>
          )}
        </>
      ) : filteredHistory.length === 0 ? (
        <Alert severity="info">{search ? 'نتیجه‌ای یافت نشد' : t.logSheet.noLogSheets}</Alert>
      ) : (
        <>
          <Typography variant="caption" color="text.secondary" sx={{ mb: 2, display: 'block' }}>
            {filteredHistory.length} مورد
          </Typography>
          <Stack spacing={1.5}>
            {paginatedHistory.map(log => (
              <Card
                key={log.localId}
                variant="outlined"
                sx={{ borderRight: '4px solid', borderRightColor: historyCardBorderColor(log) }}
              >
                <CardContent sx={{ pb: '8px !important' }}>
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 0.75 }}>
                    <Box sx={{ flex: 1 }}>
                      <Typography variant="subtitle1" fontWeight={700}>
                        {log.templateName}
                      </Typography>
                      <ScopeLabel
                        scopeSummary={log.scopeSummary}
                        templateId={log.templateId}
                        scopeDisplayLabel={log.scopeDisplayLabel}
                      />
                    </Box>
                    <Chip
                      label={syncStatusLabel(log)}
                      size="small"
                      color={syncStatusColor(log)}
                      variant="outlined"
                    />
                    <IconButton
                      size="small"
                      color="primary"
                      onClick={() => navigate(`/logsheets/${log.localId}`)}
                    >
                      <OpenInNewIcon fontSize="small" />
                    </IconButton>
                  </Box>
                  {restorePlans.has(log.localId) && (
                    <Button
                      size="small"
                      variant="outlined"
                      startIcon={<RestoreIcon />}
                      sx={{ mb: 0.75 }}
                      onClick={() => setRestoreTarget(restorePlans.get(log.localId) ?? null)}
                    >
                      {t.restoreArchived.action}
                    </Button>
                  )}
                  <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.25 }}>
                    <LogSheetIdentityMeta
                      serverId={log.serverId}
                      createdAt={log.createdAt}
                    />
                    <Typography variant="caption" color="text.disabled">
                      ارسال: {log.submittedAt ? formatDate(log.submittedAt) : '—'}
                    </Typography>
                    {renderExcuseChip(log)}
                  </Box>
                </CardContent>
              </Card>
            ))}
          </Stack>
          {totalPages > 1 && (
            <Box sx={{ display: 'flex', justifyContent: 'center', mt: 3 }}>
              <Pagination
                count={totalPages}
                page={page}
                onChange={(_, p) => setPage(p)}
                size="small"
                color="primary"
              />
            </Box>
          )}
        </>
      )}
      <AssignOperatorDialog
        open={assignTarget != null}
        unitId={assignTarget?.sheet.operationalUnitId}
        mode={assignTarget?.mode ?? 'assign'}
        loading={assigning}
        onClose={() => {
          if (!assigning) setAssignTarget(null)
        }}
        onConfirm={operatorId => void handleAssignConfirm(operatorId)}
      />
      <RestoreArchivedWorkDialog
        open={restoreTarget != null}
        plan={restoreTarget}
        busy={restoring}
        onClose={() => {
          if (!restoring) setRestoreTarget(null)
        }}
        onConfirm={assetIds => void handleRestoreConfirm(assetIds)}
      />
    </Box>
  )
}
