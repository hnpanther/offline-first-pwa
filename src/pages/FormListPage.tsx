import {
  Alert,
  Box,
  Button,
  Card,
  CardActionArea,
  CardContent,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  Divider,
  Stack,
  Typography
} from '@mui/material'
import AddIcon from '@mui/icons-material/Add'
import DescriptionIcon from '@mui/icons-material/Description'
import SyncIcon from '@mui/icons-material/Sync'
import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { t } from '@/i18n'
import { errorMessageFa } from '@/utils/storageError'
import { useAppStore } from '@/store'
import { getAllFormDefinitions } from '@/services/storage/formDefinitions'
import {
  claimUnattributedForm, getFormSubmissionsForUser, getUnattributedForms, queueFormDraftDiscard
} from '@/services/storage/formSubmissions'
import { getSessionUserId } from '@/services/auth/sessionContext'
import { loadAccessibleUnitIds } from '@/services/forms/formLookups'
import { pullFillableForms } from '@/services/sync/formCatalogSync'
import { formHistoryIsStale, pullOwnFormHistory } from '@/services/sync/formHistorySync'
import { isActiveFormSubmission, isHistoryFormSubmission } from '@/utils/formHistory'
import { persianFormDescription, persianFormTitle } from '@/utils/persianFormTitle'
import { canReachServer } from '@/utils/connectivity'
import { formFilingGate } from '@/utils/formVerification'
import { isAwaitingApproval } from '@/utils/formVerification'
import { syncManager } from '@/services/sync'
import { hasPlantWideScope } from '@/types/auth'
import type { CachedFormDefinition, LocalFormSubmission } from '@/types'
import { FilingNeedResults } from '@/components/forms/FilingNeedResults'
import { RefusedFormsNotice } from '@/components/forms/RefusedFormsNotice'
import { isRefusedForm } from '@/services/sync/undelivered'
import { DiscardDraftDialog } from '@/components/forms/DiscardDraftDialog'

function statusChip(row: LocalFormSubmission): { label: string; color: 'default' | 'warning' | 'success' | 'error' | 'primary' } {
  if (row.serverRemoved) return { label: t.forms.statusRemoved, color: 'error' }
  if (row.serverStatus === 'APPROVED') return { label: t.forms.statusApproved, color: 'success' }
  if (isAwaitingApproval(row)) return { label: t.forms.statusAwaitingApproval, color: 'warning' }
  if (row.serverStatus === 'VOIDED') return { label: t.forms.statusVoided, color: 'default' }
  if (row.status === 'draft' && row.syncConflict) return { label: t.forms.statusConflict, color: 'error' }
  if (row.status === 'draft' && row.underCorrection) return { label: t.forms.statusCorrection, color: 'error' }
  if (row.status === 'draft') return { label: t.forms.statusDraft, color: 'warning' }
  if (row.syncStatus === 'synced') return { label: t.forms.statusSubmitted, color: 'success' }
  if (row.syncStatus === 'failed') return { label: t.forms.statusFailed, color: 'error' }
  return { label: t.forms.statusPending, color: 'primary' }
}

function cardTitle(title?: string | null): string {
  return persianFormTitle(title) || t.forms.title
}

const titleSx = { whiteSpace: 'normal', overflowWrap: 'anywhere' } as const

export function FormListPage({ mode = 'active' }: { mode?: 'active' | 'history' }) {
  const navigate = useNavigate()
  const isOnline = useAppStore(s => s.isOnline)
  const serverReachable = useAppStore(s => s.serverReachable)
  const authSession = useAppStore(s => s.authSession)
  const canUseServer = canReachServer(isOnline, serverReachable)
  const plantWide = hasPlantWideScope(authSession)

  const [loading, setLoading] = useState(true)
  const [forms, setForms] = useState<CachedFormDefinition[]>([])
  const [mine, setMine] = useState<LocalFormSubmission[]>([])
  const [unattributed, setUnattributed] = useState<LocalFormSubmission[]>([])
  const [error, setError] = useState<string | null>(null)
  const [discardId, setDiscardId] = useState<string | null>(null)
  const [discardBusy, setDiscardBusy] = useState(false)
  const [claimId, setClaimId] = useState<string | null>(null)
  const [stale, setStale] = useState(false)

  const reload = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      if (canUseServer) {
        await pullFillableForms()
        await pullOwnFormHistory()
      }
      const [userId, accessibleUnitIds] = await Promise.all([
        getSessionUserId(),
        loadAccessibleUnitIds()
      ])
      const [catalog, rows, authorless] = await Promise.all([
        getAllFormDefinitions(),
        getFormSubmissionsForUser(userId, { accessibleUnitIds, plantWide }),
        userId ? getUnattributedForms({ accessibleUnitIds: new Set(accessibleUnitIds), plantWide }) : []
      ])
      setUnattributed(authorless)
      setStale(await formHistoryIsStale(userId))
      setForms(catalog.filter(f => f.active))
      setMine(rows)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطا در بارگذاری فرم‌ها')
    } finally {
      setLoading(false)
    }
  }, [canUseServer, plantWide])

  useEffect(() => {
    void reload()
  }, [reload])

  const drafts = mine.filter(r => isActiveFormSubmission(r) && r.status === 'draft' && !r.pendingDiscard)
  const pendingFinals = mine.filter(r => isActiveFormSubmission(r) && r.status === 'submitted')
  const history = mine.filter(r => isHistoryFormSubmission(r))
  const refusedFinals = history.filter(r => isRefusedForm(r))

  return (
    <Box sx={{ p: 2, maxWidth: 900, mx: 'auto' }}>
      <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mb: 2 }}>
        <Typography variant="h5" fontWeight={700} sx={titleSx}>
          {mode === 'history' ? t.forms.historyTitle : t.forms.title}
        </Typography>
        <Button
          size="small"
          startIcon={<SyncIcon />}
          onClick={() => {
            void reload()
            void syncManager.sync()
          }}
          disabled={!canUseServer}
        >
          به‌روزرسانی
        </Button>
      </Stack>

      {!canUseServer && (
        <Alert severity="info" sx={{ mb: 2 }}>
          آفلاین — فهرست کش‌شده و پیش‌نویس‌های محلی در دسترس‌اند.
        </Alert>
      )}
      {error && (
        <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError(null)}>
          {error}
        </Alert>
      )}

      {canUseServer && stale && (
        <Alert severity="warning" sx={{ mb: 2 }} data-testid="form-history-stale">{t.forms.historyStale}</Alert>
      )}

      {mode === 'active' && refusedFinals.length > 0 && (
        <RefusedFormsNotice count={refusedFinals.length} />
      )}

      {mode === 'active' && unattributed.length > 0 && (
        <Alert severity="warning" sx={{ mb: 2 }} data-testid="unattributed-forms">
          <Typography fontWeight={700}>{t.forms.unattributedTitle}</Typography>
          {t.forms.unattributedHint}
          {unattributed.map(row => (
            <Stack key={row.localId} direction="row" alignItems="center" spacing={1} flexWrap="wrap" useFlexGap>
              <Typography variant="body2" sx={titleSx}>
                {cardTitle(row.formTitle)} — {new Date(row.createdAt).toLocaleString('fa-IR', { timeZone: 'Asia/Tehran' })}
              </Typography>
              <Button size="small" onClick={() => setClaimId(row.localId)}>{t.forms.claim}</Button>
            </Stack>
          ))}
        </Alert>
      )}

      {loading ? (
        <Box sx={{ display: 'flex', justifyContent: 'center', py: 6 }}>
          <CircularProgress />
        </Box>
      ) : (
        <Stack spacing={3}>
          {mode === 'active' && (
            <>
              <Box>
                <Typography variant="subtitle1" fontWeight={700} sx={{ mb: 1 }}>
                  {t.forms.fillable}
                </Typography>
                {forms.length === 0 ? (
                  <Alert severity="info">{t.forms.emptyCatalog}</Alert>
                ) : (
                  <Stack spacing={1}>
                    {forms.map(form => {
                      const description = persianFormDescription(form.description)
                      const gate = formFilingGate(form, canUseServer)
                      return (
                        <Card key={form.id} variant="outlined">
                          <CardContent sx={{ display: 'flex', alignItems: 'center', gap: 2, py: 1.5, '&:last-child': { pb: 1.5 } }}>
                            <DescriptionIcon color="action" />
                            <Box sx={{ flex: 1, minWidth: 0 }}>
                              <Typography fontWeight={600} sx={titleSx}>
                                {cardTitle(form.title)}
                              </Typography>
                              {description && (
                                <Typography variant="body2" color="text.secondary" sx={titleSx}>
                                  {description}
                                </Typography>
                              )}
                              {!gate.mayStart && (
                                <Typography variant="caption" color="text.secondary" component="div">
                                  {gate.panelOnly ? 'فقط از پنل ثبت می‌شود' : 'فقط با اتصال به سرور'}
                                </Typography>
                              )}
                            </Box>
                            <Button
                              variant="contained"
                              size="small"
                              startIcon={<AddIcon />}
                              disabled={!gate.mayStart}
                              onClick={() => navigate(`/forms/new/${form.id}`)}
                            >
                              {t.forms.newDraft}
                            </Button>
                          </CardContent>
                        </Card>
                      )
                    })}
                  </Stack>
                )}
              </Box>

              <Divider />

              <Box>
                <Typography variant="subtitle1" fontWeight={700} sx={{ mb: 1 }}>
                  {t.forms.myDrafts}
                </Typography>
                {drafts.length === 0 && pendingFinals.length === 0 ? (
                  <Typography variant="body2" color="text.secondary">
                    {t.forms.emptyDrafts}
                  </Typography>
                ) : (
                  <Stack spacing={1}>
                    {[...drafts, ...pendingFinals].map(row => {
                      const chip = statusChip(row)
                      return (
                        <Card key={row.localId} variant="outlined">
                          <Stack direction="row" alignItems="stretch">
                            <CardActionArea sx={{ flex: 1 }} onClick={() => navigate(`/forms/${row.localId}`)}>
                              <CardContent sx={{ py: 1.5, '&:last-child': { pb: 1.5 } }}>
                                <Stack direction="row" alignItems="center" spacing={1}>
                                  <Box sx={{ flex: 1, minWidth: 0 }}>
                                    <Typography fontWeight={600} sx={titleSx}>
                                      {cardTitle(row.formTitle)}
                                    </Typography>
                                    <Typography variant="caption" color="text.secondary">
                                      {new Date(row.updatedAt).toLocaleString('fa-IR', { timeZone: 'Asia/Tehran' })}
                                    </Typography>
                                    {row.serverId && (
                                      <Typography variant="caption" color="text.secondary" display="block">
                                        {t.forms.serverId}: <bdi>{row.serverId}</bdi>
                                      </Typography>
                                    )}
                                  </Box>
                                  <Chip size="small" label={chip.label} color={chip.color} />
                                </Stack>
                              </CardContent>
                            </CardActionArea>
                            {row.status === 'draft' && (
                              <Button
                                color="error"
                                disabled={loading || discardBusy}
                                onClick={() => setDiscardId(row.localId)}
                              >
                                {t.forms.discardDraft}
                              </Button>
                            )}
                          </Stack>
                        </Card>
                      )
                    })}
                  </Stack>
                )}
              </Box>
            </>
          )}

          {mode === 'history' && (
            <Box>
              <Typography variant="subtitle1" fontWeight={700} sx={{ mb: 1 }}>
                {t.forms.mySubmitted}
              </Typography>
              {history.length === 0 ? (
                <Alert severity="info">{t.forms.historyEmpty}</Alert>
              ) : (
                <Stack spacing={1}>
                  {history.map(row => {
                    const chip = statusChip(row)
                    return (
                      <Card key={row.localId} variant="outlined">
                        <CardActionArea onClick={() => navigate(`/forms/${row.localId}`)}>
                          <CardContent sx={{ py: 1.5, '&:last-child': { pb: 1.5 } }}>
                            <Stack direction="row" alignItems="center" spacing={1}>
                              <Box sx={{ flex: 1, minWidth: 0 }}>
                                <Typography fontWeight={600} sx={titleSx}>
                                  {cardTitle(row.formTitle)}
                                </Typography>
                                <Typography variant="caption" color="text.secondary">
                                  {new Date(row.submittedAt ?? row.updatedAt).toLocaleString('fa-IR', { timeZone: 'Asia/Tehran' })}
                                </Typography>
                                {row.serverId && (
                                  <Typography variant="caption" color="text.secondary" display="block">
                                    {t.forms.serverId}: <bdi>{row.serverId}</bdi>
                                  </Typography>
                                )}
                                {row.syncError && (
                                  <Typography variant="caption" color="error" display="block" sx={titleSx}>
                                    {row.syncError}
                                  </Typography>
                                )}
                                <FilingNeedResults needs={row.needs} />
                              </Box>
                              <Chip size="small" label={chip.label} color={chip.color} />
                            </Stack>
                          </CardContent>
                        </CardActionArea>
                      </Card>
                    )
                  })}
                </Stack>
              )}
            </Box>
          )}
        </Stack>
      )}
      <Dialog open={claimId != null} onClose={() => setClaimId(null)} dir="rtl">
        <DialogContent>{t.forms.claimConfirm}</DialogContent>
        <DialogActions>
          <Button onClick={() => setClaimId(null)}>انصراف</Button>
          <Button variant="contained" onClick={() => {
            const localId = claimId
            setClaimId(null)
            if (localId) void claimUnattributedForm(localId).then(reload)
              .catch(err => setError(errorMessageFa(err, 'ثبت ممکن نشد.')))
          }}>{t.forms.claim}</Button>
        </DialogActions>
      </Dialog>
      <DiscardDraftDialog
        open={discardId != null}
        busy={discardBusy}
        onCancel={() => setDiscardId(null)}
        onConfirm={() => {
          if (!discardId) return
          const localId = discardId
          setDiscardBusy(true)
          void queueFormDraftDiscard(localId).then(async outcome => {
            if (outcome === 'queued') void syncManager.pushFormDraftsNow()
            await reload()
            if (outcome === 'busy') setError(t.forms.discardWhileSending)
          }).finally(() => {
            setDiscardBusy(false)
            setDiscardId(null)
          })
        }}
      />
    </Box>
  )
}
