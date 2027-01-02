import { roundEditor } from '@/services/storage/roundEditor'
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
  IconButton,
  TextField,
  LinearProgress,
  Snackbar,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Tooltip
} from '@mui/material'
import ArrowBackIcon from '@mui/icons-material/ArrowBack'
import NfcIcon from '@mui/icons-material/Nfc'
import QrCodeScannerIcon from '@mui/icons-material/QrCodeScanner'
import CheckCircleIcon from '@mui/icons-material/CheckCircle'
import PersonOutlineIcon from '@mui/icons-material/PersonOutline'
import RadioButtonUncheckedIcon from '@mui/icons-material/RadioButtonUnchecked'
import SendIcon from '@mui/icons-material/Send'
import SaveIcon from '@mui/icons-material/Save'
import UndoIcon from '@mui/icons-material/Undo'
import SyncIcon from '@mui/icons-material/Sync'
import ReportProblemOutlinedIcon from '@mui/icons-material/ReportProblemOutlined'
import EventBusyIcon from '@mui/icons-material/EventBusy'
import RuleIcon from '@mui/icons-material/Rule'
import EditIcon from '@mui/icons-material/Edit'
import { useState, useEffect, useCallback, useRef, useMemo, type FormEvent, type MouseEvent } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { useForm } from 'react-hook-form'
import { hasUnsavedAnswers } from '@/utils/unsavedAnswers'
import { v4 as uuidv4 } from 'uuid'
import {
  getLogSheet,
  updateLogSheet,
  updateLogSheetFrom,
  revertLogSheetToDraft,
  resetLogSheetToOpenDraft,
  getAssetClass,
  getAssetEntriesByIds
} from '@/services/storage'
import {
  getArchivedLogSheetByViewId,
  parseArchivedLogSheetViewId
} from '@/services/storage/logSheetArchive'
import {
  createNfcFaultReport,
  getNfcFaultReportsForSheet
} from '@/services/storage/nfcFaultReports'
import { DynamicClassForm } from '@/components/forms/DynamicClassForm'
import { SheetQuestionsCard } from '@/components/logsheet/SheetQuestionsCard'
import { ExcuseReasonDialog, type ExcuseDialogKind, type GivenReason } from '@/components/logsheet/ExcuseReasonDialog'
import { RoundExcuseNotice } from '@/components/logsheet/RoundExcuseNotice'
import { hasRefusedExcuse, maySayNotDone } from '@/utils/roundExcuse'
import { roundQuestionProblems, type RoundQuestionProblems } from '@/utils/roundQuestions'
import { RecordActionsPanel } from '@/components/common/RecordActionsPanel'
import { roundActionsPath, roundAssetActionsPath } from '@/services/api/recordActions'
import { PERM_ROUND_ACTIONS, PERM_ROUND_ASSET_ACTIONS } from '@/utils/recordActions'
import { AssetAlarmChip, AssetCardPanel } from '@/components/logsheet/AssetCardPanel'
import { ReferenceDocumentList } from '@/components/common/ReferenceDocumentList'
import { assetDocuments, templateDocuments } from '@/utils/referenceDocuments'
import { alarmedFields } from '@/utils/assetCard'
import { sheetFormDelivery } from '@/utils/sheetFormDelivery'
import { QrScanDialog } from '@/components/logsheet/QrScanDialog'
import { qrScanSupport } from '@/services/scan/qrScanner'
import { offerTagToField, releaseFieldTagClaim } from '@/services/scan/nfcFieldCapture'
import { useFieldDefinitions } from '@/hooks/useFieldDefinitions'
import { sheetFieldDefinitions } from '@/utils/sheetFieldDefinitions'
import { layoutForAsset, layoutForQuestions } from '@/utils/formLayout'
import {
  formInitialValues,
  needsFormInitialisation,
  type FormDraftCache
} from '@/utils/formDraftCache'
import { shouldShowFullPageLoader } from '@/utils/pageLoadState'
import { editingHint, emptyAssetsNotice, roundProgress, submittedHint } from '@/utils/fillPageHints'
import { useNFC } from '@/hooks/useNFC'
import { resolveNfcTagId } from '@/services/nfc'
import { matchLogSheetEntryByTag } from '@/services/nfc/matchLogSheetEntry'
import { useSettings } from '@/hooks/useSettings'
import { useAppStore } from '@/store'
import { hasPermission, isManualTagEntryAllowed, PERM_NFC_FAULT_REPORT, PERM_ROUND_EXCUSE } from '@/types/auth'
import { ScopeLabel } from '@/components/common/ScopeLabel'
import { LogSheetIdentityMeta } from '@/components/common/LogSheetIdentityMeta'
import {
  canSubmitLogSheet,
  canRevertSubmittedLogSheetToDraft,
  failedOnFieldValidation,
  isLogSheetExpired,
  isExpiredDraft,
  isLogSheetCancelled,
  isCancelledDraft,
  shouldShowLogSheetExpiryAlert,
  isSupersededSyncError,
  isOwnershipReassignError,
  isRevokedAssignment,
  isReopenedAfterSync,
  resolveLocalLogSheetStatusChip,
  SYNC_OUTCOME_MESSAGES
} from '@/utils/logSheetStatus'
import { canContinueReopenedLogSheet } from '@/utils/logSheetWorkflow'
import { askedAnswers } from '@/utils/fieldDependencies'
import { removeUnaskedFiles } from '@/services/storage/attachments'
import { evaluateEntryCompletion } from '@/utils/entryCompletion'
import { fillGapsFromAssets } from '@/utils/roundEntryGaps'
import { applyOperatorEntrySave } from '@/utils/entryTimestamps'
import { nextEditMarker } from '@/services/sync/undelivered'
import { formatJalaliDateTime } from '@/utils/formatDate'
import { RejectedReadingNote } from '@/components/logsheet/RejectedReadingNote'
import { rejectedReading } from '@/utils/readingRejection'
import { EntryTimestampsMeta } from '@/components/logsheet/EntryTimestampsMeta'
import { getFieldsForClass } from '@/services/storage/fieldDefinitions'
import type { FieldDefinition } from '@/types/sync'
import { t } from '@/i18n'
import { applyLogSheetBundle } from '@/services/sync/logSheetSync'
import { markBeforeServerRead } from '@/services/sync/deliveryOrder'
import { fetchLogSheetBundle } from '@/services/api'
import { useTabletVisibility } from '@/hooks/useTabletVisibility'
import { cardWithoutHistory } from '@/utils/tabletVisibility'
import { syncManager } from '@/services/sync'
import { isEffectivelyOffline, canReachServer } from '@/utils/connectivity'
import { useInboxSync } from '@/hooks/useInboxSync'
import { isLogSheetAccessibleToUser } from '@/services/auth/sessionContext'
import { toIdString } from '@/utils/ids'
import type { LogSheet, AssetClass, LogSheetEntryData, NfcFaultReport } from '@/types'
import { FONT_MONO } from '@/theme'
import { clockBehindMs, clockOffsetMs, serverNow } from '@/services/clock/serverClock'
import { errorMessageFa } from '@/utils/storageError'

const formatDate = formatJalaliDateTime

/** Where the round's own answers wait in the draft cache until they are saved. */
const QUESTIONS_DRAFT = 'round-questions'

async function loadAssetClassesForEntries(
  entries: LogSheetEntryData[]
): Promise<AssetClass[]> {
  const classIds = [...new Set(entries.map(e => toIdString(e.classId)))]
  const classes = await Promise.all(classIds.map(id => getAssetClass(id)))
  return classes.filter((c): c is AssetClass => c != null)
}

async function persistNfcMetadata(localId: string, enriched: LogSheetEntryData[]) {
  const byAsset = new Map(enriched.map(entry => [entry.assetId, entry]))
  await updateLogSheetFrom(localId, current => ({
    entries: current.entries.map(entry => ({
      ...entry,
      nfcTagId: entry.nfcTagId || byAsset.get(entry.assetId)?.nfcTagId,
      nfcSerial: entry.nfcSerial || byAsset.get(entry.assetId)?.nfcSerial
    }))
  }))
}

async function enrichEntriesWithNfc(
  entries: LogSheetEntryData[]
): Promise<{ entries: LogSheetEntryData[]; nfcBackfilled: boolean }> {
  // Only this round's assets, by key (issue R-21): the store holds every asset ever delivered.
  return fillGapsFromAssets(entries, await getAssetEntriesByIds(entries.map(e => toIdString(e.assetId))))
}

// ---------------------------------------------------------------------------
// Asset fill dialog — view on tap, edit only via NFC / tag ID
// ---------------------------------------------------------------------------

interface AssetFillDialogProps {
  entry: LogSheetEntryData | null
  assetClass: AssetClass | undefined
  /** The sheet being filled — supplies the schema it was raised with. */
  logSheet: LogSheet | null
  open: boolean
  readOnly: boolean
  onClose: () => void
  onSave: (assetId: string, formData: Record<string, unknown>, fields: FieldDefinition[]) => Promise<void>
  /**
   * Where in-progress values are kept, owned by the page rather than by this dialog.
   *
   * This dialog can be unmounted without being closed — anything that makes the page render a
   * blocking state takes its whole subtree, and react-hook-form's values go with it. Handing
   * the draft up to something that stays mounted is what lets a remount restore the operator's
   * work instead of silently rebuilding the form from stored data.
   */
  draftCache: FormDraftCache
}

function AssetFillDialog({
  entry,
  assetClass,
  logSheet,
  open,
  readOnly,
  onClose,
  onSave,
  draftCache
}: AssetFillDialogProps) {
  // Applied where it is drawn as well as removed from storage: a round read on another day, or a
  // page open while the answer changed, still holds the copy (backend V83).
  const shows = useTabletVisibility()
  // The shared per-class table is only the fallback: it holds whichever bundle merged last,
  // which for a device holding two sheets of the same class may not be this sheet's schema.
  const { fields: fallbackFields, loading: fieldsLoading, refresh: refreshFields } =
    useFieldDefinitions(entry && !logSheet?.entrySchema ? toIdString(entry.classId) : undefined)
  const fields = useMemo(
    // assetId, not only classId: a band may belong to this machine rather than to its class.
    () => sheetFieldDefinitions(logSheet, entry?.classId, fallbackFields, entry?.assetId),
    [logSheet, entry?.classId, entry?.assetId, fallbackFields]
  )
  const issuedKeys = useMemo(() => logSheet?.entrySchema ? new Set(fields.map(f => f.key)) : null,
    [logSheet?.entrySchema, fields])
  const unissued = issuedKeys ? Object.keys(entry?.formData ?? {}).filter(key => !issuedKeys.has(key)) : []
  const {
    control,
    handleSubmit,
    reset,
    watch,
    getValues,
    formState: { errors, isSubmitting }
  } = useForm<Record<string, unknown>>({ defaultValues: {} })

  // Back, Escape and a tap outside close this form — and closing discards what was typed. So
  // with typed values they ask first. «انصراف» stays a deliberate discard and does not ask.
  // Compared with the stored answers, not `isDirty` — see utils/unsavedAnswers.ts.
  const [askDiscard, setAskDiscard] = useState(false)
  const requestClose = () => {
    if (!readOnly && hasUnsavedAnswers(getValues(), entry?.formData)) setAskDiscard(true)
    else onClose()
  }
  useEffect(() => { if (!open) setAskDiscard(false) }, [open])

  // Deliberately keyed on the asset's identity, not on the `entry` object. `entry` is replaced
  // on every save, so depending on it would re-fetch the field definitions mid-round and reset
  // the form the operator is typing into. The asset and its class are what actually decide
  // which fields to load, and that is exactly what is listed.
  useEffect(() => {
    if (open && entry) void refreshFields()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, entry?.assetId, entry?.classId, refreshFields])

  /** What the form is currently showing: one asset while open, nothing while closed. */
  const draftKey = open && entry ? entry.assetId : null

  // Which asset this form instance has been filled in for. A **ref**, so it dies with the
  // component: after an unmount it is null again, which is exactly the signal that the form
  // needs re-filling — this time from the draft the page kept, not from stored data.
  const initialisedFor = useRef<string | null>(null)

  useEffect(() => {
    if (!draftKey || !entry) {
      // Closed. Arm the next open so re-opening the same asset starts from stored data rather
      // than from whatever this instance happened to be showing.
      initialisedFor.current = null
      return
    }
    // Already filled in for this asset, and still mounted: leave it alone. Re-running here is
    // what would throw away edits every time an unrelated prop changed.
    if (!needsFormInitialisation(initialisedFor.current, draftKey)) return
    initialisedFor.current = draftKey
    reset(formInitialValues(draftCache.read(draftKey), entry.formData))
  }, [draftKey, entry, reset, draftCache])

  // Mirror every change into the page-held cache, so an unmount at any moment is recoverable.
  // `watch`'s subscription form does not re-render this component — it only writes to a Map.
  useEffect(() => {
    if (!draftKey || readOnly) return
    const subscription = watch((values, change) => {
      if (change.name) draftCache.remember(draftKey, values as Record<string, unknown>)
    })
    return () => subscription.unsubscribe()
  }, [draftKey, readOnly, watch, draftCache])

  const onSubmit = async (values: Record<string, unknown>) => {
    if (!entry) return
    const answers = issuedKeys
      ? Object.fromEntries(Object.entries(values).filter(([key]) => issuedKeys.has(key))) : values
    await onSave(entry.assetId, answers, fields)
  }

  return (
    <Dialog open={open} onClose={isSubmitting ? undefined : requestClose} fullWidth maxWidth="sm" scroll="paper">
      <Dialog open={askDiscard} onClose={() => setAskDiscard(false)} dir="rtl" maxWidth="xs" fullWidth>
        <DialogTitle>مقادیر ذخیره نشده‌اند</DialogTitle>
        <DialogContent>
          <Typography variant="body2">
            مقادیری که برای این تجهیز وارد کرده‌اید هنوز ذخیره نشده است. اگر فرم را ببندید، این مقادیر از بین می‌رود.
          </Typography>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button color="error" onClick={() => { setAskDiscard(false); onClose() }}>بستن بدون ذخیره</Button>
          <Button variant="contained" autoFocus onClick={() => setAskDiscard(false)}>ادامهٔ ویرایش</Button>
        </DialogActions>
      </Dialog>
      {entry && (
        <>
          <DialogTitle
            sx={{
              display: 'flex',
              alignItems: 'center',
              gap: 1,
              pb: 1,
              borderBottom: 1,
              borderColor: 'divider'
            }}
          >
            <IconButton edge="start" onClick={onClose} size="small">
              <ArrowBackIcon />
            </IconButton>
            <Box sx={{ flex: 1, minWidth: 0 }}>
              {/* Wraps rather than truncating. The list card behind this dialog already clips
                  long names to keep its rows scannable, so this is the one place an operator can
                  read the whole name — and it was clipping too, which made opening the asset no
                  help at all. `overflow: hidden` on the parent went with it: it was what turned
                  a wrapped line into a clipped one. Names run to ~35 characters, so this costs a
                  second line on a phone and nothing on a tablet. */}
              {/* A future equipment catalogue — text and pictures of this asset — belongs
                  under this name, in the header, not inside each parameter. Previous readings
                  stay on the field they describe so they stay visible while the value is typed. */}
              <Typography
                variant="subtitle1"
                fontWeight={700}
                sx={{ overflowWrap: 'anywhere', lineHeight: 1.35 }}
              >
                {entry.assetName}
              </Typography>
              {entry.subFunctionCode && (
                <Typography variant="caption" color="text.secondary">
                  کد: {entry.subFunctionCode}
                </Typography>
              )}
              {entry.nfcTagId && (
                <Typography variant="caption" color="text.secondary" sx={{ fontFamily: FONT_MONO, fontVariantNumeric: 'tabular-nums', direction: 'ltr' }}>
                  {t.logSheet.nfcTag}: {entry.nfcTagId}
                </Typography>
              )}
              <EntryTimestampsMeta
                createdAt={entry.createdAt}
                updatedAt={entry.updatedAt}
              />
              {/*
                Whose readings these are.

                A supervisor can reopen a submitted sheet and hand it to a second operator to
                redo part of it. That operator opens this form already full of values, and
                without this line there is nothing to tell them the values are somebody else's
                — so they either redo work that was fine, or accept readings they never took.

                The server re-attributes an entry only when its value actually changes, so this
                keeps naming the original operator right up until this operator edits the field,
                which is exactly when it stops being true.
              */}
              {entry.filledByName && (
                <Typography
                  variant="caption"
                  color="warning.main"
                  sx={{ display: 'flex', alignItems: 'center', gap: 0.5, mt: 0.25 }}
                >
                  <PersonOutlineIcon sx={{ fontSize: 14 }} />
                  ثبت‌شده توسط {entry.filledByName}
                </Typography>
              )}
            </Box>
            {assetClass && (
              <Chip label={assetClass.name} size="small" color="secondary" />
            )}
          </DialogTitle>

          <DialogContent sx={{ pt: 2.5, px: 2, pb: 2, overflow: 'auto' }}>
            <RejectedReadingNote entry={entry} />
            <Box
              component="form"
              onSubmit={e => {
                e.preventDefault()
                void handleSubmit(onSubmit)()
              }}
            >
            {/* Before the first field: an open alarm or a run of high readings changes how the
                next value is read, so it is seen before typing rather than after. */}
            <AssetCardPanel
              key={toIdString(entry.assetId)}
              card={entry.assetCard && !shows.assetHistory ? cardWithoutHistory(entry.assetCard) : entry.assetCard}
              fields={fields}
              logSheetServerId={logSheet?.serverId}
              assetId={toIdString(entry.assetId)}
            />
            {/* The asset's own manuals and its class's (backend V60). Opening one is a dialog
                over this one: the answers being typed stay exactly as they are. */}
            <ReferenceDocumentList
              documents={shows.documents
                ? assetDocuments(logSheet?.referenceDocuments, entry.assetId, entry.classId)
                : []}
              source={logSheet?.serverId ? { kind: 'round', serverId: logSheet.serverId } : null}
              heading="مستندات تجهیز"
            />
            {unissued.length > 0 && !readOnly && (
              <Alert severity="warning">با ذخیرهٔ فرم، پاسخ‌های خارج از تعریف صادرشده حذف می‌شوند: {unissued.join('، ')}</Alert>
            )}
            {fieldsLoading ? (
              <Box sx={{ display: 'flex', justifyContent: 'center', py: 4 }}>
                <CircularProgress />
              </Box>
            ) : (
              <DynamicClassForm
                fields={fields}
                layout={layoutForAsset(logSheet?.layout, entry.classId, entry.assetId)}
                control={control}
                errors={errors}
                readOnly={readOnly}
                readOnlyValues={readOnly ? entry.formData : undefined}
                attachmentContext={
                  logSheet
                    ? {
                        logSheetLocalId: logSheet.localId,
                        // May be absent for a sheet raised offline; the upload queue skips
                        // those rows until the sheet itself has synced and been given an id.
                        logSheetServerId: logSheet.serverId,
                        assetId: toIdString(entry.assetId)
                      }
                    : undefined
                }
                // Where this asset's signatures stand: the server's verdict from the last bundle,
                // and this device's baseline (backend roadmap §32).
                previousReadings={shows.assetHistory ? entry.previousReadings : undefined}
                alarmedFields={alarmedFields(entry.assetCard)}
                signatureContext={
                  logSheet
                    ? {
                        owner: toIdString(entry.assetId),
                        states: logSheet.signatureStates,
                        baselines: logSheet.signatureBaselines
                      }
                    : undefined
                }
              />
            )}
            <RecordActionsPanel
              permission={PERM_ROUND_ASSET_ACTIONS}
              path={logSheet?.serverId && logSheet.status === 'submitted' && logSheet.syncStatus === 'synced'
                ? roundAssetActionsPath(logSheet.serverId, toIdString(entry.assetId)) : undefined}
            />
            {!readOnly && (
              <DialogActions sx={{ px: 0, pb: 0, pt: 2, gap: 1 }}>
                <Button variant="outlined" color="inherit" onClick={onClose} type="button">
                  انصراف
                </Button>
                <Button
                  type="submit"
                  variant="contained"
                  disabled={isSubmitting || fieldsLoading}
                  startIcon={
                    isSubmitting ? (
                      <CircularProgress size={16} color="inherit" />
                    ) : (
                      <SaveIcon />
                    )
                  }
                >
                  ذخیره
                </Button>
              </DialogActions>
            )}
            </Box>
          </DialogContent>

          {readOnly && (
            <DialogActions sx={{ px: 3, pb: 2.5 }}>
              <Button variant="outlined" onClick={onClose} type="button">
                بستن
              </Button>
            </DialogActions>
          )}
        </>
      )}
    </Dialog>
  )
}

// ---------------------------------------------------------------------------
// NFC fault report dialog — quick, context-prefilled, no NFC required
// ---------------------------------------------------------------------------

interface NfcFaultReportDialogProps {
  entry: LogSheetEntryData | null
  open: boolean
  submitting: boolean
  onClose: () => void
  onSubmit: (reason: string) => void
}

function NfcFaultReportDialog({
  entry,
  open,
  submitting,
  onClose,
  onSubmit
}: NfcFaultReportDialogProps) {
  const [reason, setReason] = useState('')

  useEffect(() => {
    if (open) setReason('')
  }, [open])

  return (
    <Dialog open={open} onClose={submitting ? undefined : onClose} fullWidth maxWidth="xs" dir="rtl">
      <DialogTitle sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
        <ReportProblemOutlinedIcon color="warning" />
        {t.logSheet.reportNfcFault}
      </DialogTitle>
      <DialogContent>
        {entry && (
          <Typography variant="subtitle2" fontWeight={700} sx={{ mb: 1 }}>
            {entry.assetName}
          </Typography>
        )}
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          {t.logSheet.reportNfcFaultHint}
        </Typography>
        <TextField
          fullWidth
          multiline
          minRows={2}
          maxRows={5}
          label={t.logSheet.nfcFaultReasonLabel}
          value={reason}
          onChange={e => setReason(e.target.value)}
          disabled={submitting}
          inputProps={{ maxLength: 2000 }}
        />
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2.5 }}>
        <Button type="button" onClick={onClose} disabled={submitting}>
          انصراف
        </Button>
        <Button
          type="button"
          variant="contained"
          color="warning"
          disabled={submitting}
          startIcon={
            submitting ? <CircularProgress size={16} color="inherit" /> : <ReportProblemOutlinedIcon />
          }
          onClick={() => onSubmit(reason)}
        >
          {t.logSheet.nfcFaultSubmit}
        </Button>
      </DialogActions>
    </Dialog>
  )
}

// ---------------------------------------------------------------------------
// Main page
// ---------------------------------------------------------------------------

export function LogSheetFillPage() {
  const { localId } = useParams<{ localId: string }>()
  const navigate = useNavigate()
  const { settings } = useSettings()
  const authSession = useAppStore(s => s.authSession)
  // The load effect only ever asks *whether* there is a session, so it depends on the boolean
  // rather than the object: a session re-published with identical contents must not be a reason
  // to reload the page underneath an operator who is filling a form.
  const hasAuthSession = !!authSession
  const sessionUserId = useAppStore(s => s.sessionUserId)
  const inboxAssigned = useAppStore(s => s.inboxAssigned)
  const inboxLastSyncAt = useAppStore(s => s.inboxLastSyncAt)
  const isOnline = useAppStore(s => s.isOnline)
  const serverReachable = useAppStore(s => s.serverReachable)
  const effectivelyOffline = isEffectivelyOffline(isOnline, serverReachable)
  const canUseServer = canReachServer(isOnline, serverReachable)
  const { refreshInbox } = useInboxSync()

  const inboxAssignedIds = useMemo(
    () => new Set(inboxAssigned.map(s => toIdString(s.id))),
    [inboxAssigned]
  )

  const redirectIfNotAccessible = useCallback(
    (sheet: LogSheet | null) => {
      if (!sheet || !sessionUserId) return false
      if (isLogSheetAccessibleToUser(sheet, sessionUserId, inboxAssignedIds)) return false
      navigate('/logsheets/active', { replace: true })
      return true
    },
    [sessionUserId, inboxAssignedIds, navigate]
  )

  /**
   * The same check, reachable from an effect without becoming one of its triggers.
   *
   * `redirectIfNotAccessible` closes over `inboxAssignedIds`, which is rebuilt from a **new
   * array** on every inbox pull, so the callback gets a new identity on every sync pass. Listing
   * it as a dependency of the load effect therefore re-ran a full sheet load — bundle fetch
   * included — every time the inbox refreshed, purely because a function's identity changed.
   * That is what put the page into its loading state mid-round and unmounted an open asset
   * form. Read through a ref, the check is always current and never a reason to reload.
   */
  const redirectIfNotAccessibleRef = useRef(redirectIfNotAccessible)
  useEffect(() => {
    redirectIfNotAccessibleRef.current = redirectIfNotAccessible
  }, [redirectIfNotAccessible])

  // Permission AND site policy. The policy arrives from the server on every bootstrap, so an
  // administrator turning manual entry off reaches every tablet on its next reconnect — and the
  // device mirror keeps the answer correct while offline.
  const allowManualEntry = isManualTagEntryAllowed(
    authSession ?? null,
    settings.nfcManualEntryEnabled
  )
  // Must mirror the sync layer's own gate (services/sync/index.ts `canSyncFaultReports`) —
  // filing a report the user can't sync would just strand it locally forever, unsynced,
  // with no visible error.
  const canReportNfcFault = hasPermission(authSession, PERM_NFC_FAULT_REPORT)
  const shows = useTabletVisibility()
  // Empty until a server that knows them has sent the reasons (backend V79).
  const excuseReasons = hasPermission(authSession, PERM_ROUND_EXCUSE) ? settings.excuseReasons ?? [] : []

  const [logSheet, setLogSheet] = useState<LogSheet | null>(null)
  const [assetClasses, setAssetClasses] = useState<AssetClass[]>([])
  // Keyed by ASSET, not by class. A FULL asset adds and removes fields, so the number of
  // fields it has is its own — see loadFieldDefsForEntries.
  const [fieldDefsByAsset, setFieldDefsByAsset] = useState<Map<string, FieldDefinition[]>>(new Map())
  const [loading, setLoading] = useState(true)
  // Which route id the sheet on screen was loaded for. Stored rather than inferred because a
  // sheet's own `localId` is not the route id in the archived view, and the loader has to be
  // able to tell "refreshing what is already here" from "showing a different sheet".
  const [loadedLocalId, setLoadedLocalId] = useState<string | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)

  // In-progress asset-form values, kept here because this component survives what the dialog
  // does not. See utils/formDraftCache.ts. `useMemo` with no dependencies rather than a ref, so
  // it is an ordinary stable value that effects can depend on.
  const draftCache = useMemo(() => roundEditor(settings.serverUrl, sessionUserId, localId,
    () => setSaveError('ذخیرهٔ خودکار ممکن نشد. پاسخ را ذخیره کنید.')), [settings.serverUrl, sessionUserId, localId])

  // NFC
  const { isScanning, isSupported, lastTag, error: nfcScanError, startScan, stopScan } = useNFC()
  const [qrScanOpen, setQrScanOpen] = useState(false)
  // Asked once per mount rather than per render: it opens no camera and requests no permission,
  // but it does walk the Capacitor bridge, and the answer cannot change while a page is open.
  const [qrSupport] = useState(() => qrScanSupport())
  const setNFCError = useAppStore(s => s.setNFCError)
  const setLastScannedTag = useAppStore(s => s.setLastScannedTag)
  const [manualTagId, setManualTagId] = useState('')
  const [nfcError, setNfcError] = useState<string | null>(null)
  const lastProcessedTag = useRef<string | null>(null)
  const questionsRef = useRef<HTMLDivElement | null>(null)

  // Dialog — tap = view-only, NFC / tag ID = editable
  const [activeEntry, setActiveEntry] = useState<LogSheetEntryData | null>(null)
  const [dialogOpen, setDialogOpen] = useState(false)
  const [dialogEditable, setDialogEditable] = useState(false)
  const [activeEntryFilledVia, setActiveEntryFilledVia] =
    useState<'nfc' | 'qr' | 'manual' | undefined>(undefined)

  // NFC fault reports — filed on this device, unlock manual entry per asset
  const [nfcFaultReports, setNfcFaultReports] = useState<NfcFaultReport[]>([])
  const [faultReportEntry, setFaultReportEntry] = useState<LogSheetEntryData | null>(null)
  const [faultReportSubmitting, setFaultReportSubmitting] = useState(false)

  // Save / submit
  const [saving, setSaving] = useState(false)
  const [savedMessage, setSavedMessage] = useState<string | null>(null)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [confirmSubmitOpen, setConfirmSubmitOpen] = useState(false)
  const [confirmRevertOpen, setConfirmRevertOpen] = useState(false)
  const [questionProblems, setQuestionProblems] = useState<RoundQuestionProblems | null>(null)
  const [excuseDialog, setExcuseDialog] = useState<ExcuseDialogKind | null>(null)
  const [rechecking, setRechecking] = useState(false)
  const [continuing, setContinuing] = useState(false)
  const [isArchivedView, setIsArchivedView] = useState(false)

  const loadFieldDefsForEntries = useCallback(
    async (entries: LogSheetEntryData[], sheet?: LogSheet | null) => {
      // One read per class, as before — the shared table is the expensive part and an asset's
      // override is applied in memory on top of it.
      const classIds = sheet?.entrySchema ? [] : [...new Set(entries.map(e => toIdString(e.classId)))]
      const fallbackByClass = new Map(
        await Promise.all(
          classIds.map(async classId => [classId, await getFieldsForClass(classId)] as const)
        )
      )

      // Resolved PER ASSET. The earlier version keyed this by class and justified it with "an
      // override changes a band rather than whether a field must be answered" — which is true
      // of RANGES_ONLY and false of FULL, the mode whose whole purpose is to add and remove
      // fields. An asset that dropped one could never reach N-of-N, and one that added a field
      // showed complete while that field was still empty. Same precedence as the fill dialog,
      // so the badge cannot disagree with the form the operator actually sees.
      const pairs = entries
        .filter(e => e.assetId != null)
        .map(e => {
          const fallback = fallbackByClass.get(toIdString(e.classId)) ?? []
          return [
            toIdString(e.assetId),
            sheetFieldDefinitions(sheet, e.classId, fallback, e.assetId)
          ] as const
        })
      setFieldDefsByAsset(new Map(pairs))
    },
    []
  )

  const getEntryCompletion = useCallback(
    (entry: LogSheetEntryData) => {
      const defs = fieldDefsByAsset.get(toIdString(entry.assetId)) ?? []
      return evaluateEntryCompletion(entry, defs)
    },
    [fieldDefsByAsset]
  )

  // -------------------------------------------------------------------------
  // Load
  // -------------------------------------------------------------------------

  useEffect(() => {
    if (!localId) return
    // A different sheet means the previous sheet's unsaved asset values can never be restored
    // into it — the keys are asset ids, which are not unique across sheets.
    draftCache.clear()
    const load = async () => {
      setLoading(true)
      setLoadError(null)
      setIsArchivedView(false)
      try {
        const archivedRef = localId ? parseArchivedLogSheetViewId(localId) : null
        if (archivedRef) {
          if (!sessionUserId || archivedRef.userId !== sessionUserId) {
            navigate('/logsheets/active', { replace: true })
            return
          }
          const archived = await getArchivedLogSheetByViewId(localId!)
          if (!archived) {
            setLoadError('لاگ شیت یافت نشد')
            return
          }
          const { entries } = await enrichEntriesWithNfc(archived.entries ?? [])
          const classes = await loadAssetClassesForEntries(entries)
          await loadFieldDefsForEntries(entries, archived)
          setLogSheet({ ...archived, entries })
          setLoadedLocalId(localId)
          setAssetClasses(classes)
          setIsArchivedView(true)
          return
        }

        let sheet = await getLogSheet(localId)
        if (!sheet) {
          setLoadError('لاگ شیت یافت نشد')
          return
        }

        if (redirectIfNotAccessibleRef.current(sheet)) return

        // Submitted sheets are deliberately excluded — a bundle refresh must never resolve a
        // completion (see AGENTS.md § Log sheet merge). The one exception is a row the inbox
        // merge has already flagged as reopened by a supervisor: it is `submitted`+`synced`, so
        // there is no unsent work a refresh could destroy, and the refresh is what keeps the
        // new deadline and server status current on the screen the operator acts from.
        const canRefreshBundle =
          navigator.onLine &&
          hasAuthSession &&
          sheet.serverId &&
          (sheet.status === 'draft' || isReopenedAfterSync(sheet))
        if (canRefreshBundle) {
          try {
            const readMark = markBeforeServerRead()
            const bundle = await fetchLogSheetBundle(sheet.serverId!)
            sheet = await applyLogSheetBundle(bundle, { readMark })
          } catch {
            // Offline / server down — use cached bundle data.
          }
        }

        if (redirectIfNotAccessibleRef.current(sheet)) return

        if (sheet.status === 'draft') await draftCache.restore()
        const { entries, nfcBackfilled } = await enrichEntriesWithNfc(sheet.entries ?? [])
        const classes = await loadAssetClassesForEntries(entries)
        await loadFieldDefsForEntries(entries, sheet)
        setLogSheet({ ...sheet, entries })
        setLoadedLocalId(localId)
        setAssetClasses(classes)
        setNfcFaultReports(sheet.serverId ? await getNfcFaultReportsForSheet(sheet.serverId) : [])
        if (nfcBackfilled && localId) {
          await persistNfcMetadata(localId, entries)
        }
        void refreshExcuseVerdict(sheet)
      } catch (err) {
        setLoadError(errorMessageFa(err, 'خطا در بارگذاری'))
      } finally {
        setLoading(false)
      }
    }
    /**
     * A delivered round is never refreshed from its bundle (above), so the supervisor's answer to
     * «پایان ناتمام با دلیل» would never be seen here. Only that answer is taken.
     */
    const refreshExcuseVerdict = async (sheet: LogSheet) => {
      const delivered = sheet.status === 'submitted' && sheet.syncStatus === 'synced'
      if (!delivered || !sheet.excuse || !sheet.serverId || !navigator.onLine || !hasAuthSession) return
      try {
        const { excuse } = await fetchLogSheetBundle(sheet.serverId)
        await updateLogSheet(sheet.localId, { excuse: excuse ?? undefined })
        setLogSheet(shown => shown?.localId === sheet.localId ? { ...shown, excuse: excuse ?? undefined } : shown)
      } catch {
        // Offline / server down — what the device last heard stays.
      }
    }
    void load()
    // Deliberately narrow. This effect puts the page into its blocking loading state, so
    // anything listed here can take an open asset form down with it. `sessionUserId` and
    // `hasAuthSession` are session identity — a change there genuinely means "load something
    // else". The accessibility check is read through a ref for the same reason (above), and
    // routine server updates are the business of the inbox effect below, which never touches
    // `loading`.
  }, [localId, hasAuthSession, sessionUserId, navigate, loadFieldDefsForEntries, draftCache])

  // Refresh local sheet when inbox sync updates dueAt / status from server.
  //
  // This is the effect that is *supposed* to run on every sync pass, and it can: it re-reads the
  // row and re-renders, without ever setting `loading`, so nothing on screen is unmounted and an
  // open form keeps what the operator has typed. Its trigger is `inboxLastSyncAt` alone — the
  // accessibility check goes through the ref so that a rebuilt callback is not a second trigger.
  useEffect(() => {
    if (!localId || !inboxLastSyncAt) return
    void getLogSheet(localId).then(async sheet => {
      if (!sheet) return
      if (redirectIfNotAccessibleRef.current(sheet)) return
      const { entries, nfcBackfilled } = await enrichEntriesWithNfc(sheet.entries ?? [])
      await loadFieldDefsForEntries(entries, sheet)
      setLogSheet({ ...sheet, entries })
      if (nfcBackfilled) {
        await persistNfcMetadata(localId, entries)
      }
    })
  }, [inboxLastSyncAt, localId, loadFieldDefsForEntries])

  // Clear stale NFC tag when entering / leaving this page
  useEffect(() => {
    setLastScannedTag(null)
    setNFCError(null)
    lastProcessedTag.current = null
    stopScan()
    return () => {
      setLastScannedTag(null)
      stopScan()
    }
  }, [localId, setLastScannedTag, setNFCError, stopScan])

  // -------------------------------------------------------------------------
  // NFC tag lookup
  // -------------------------------------------------------------------------

  const handleTagId = useCallback(
    (tagId: string, source: 'nfc' | 'qr' | 'manual' = 'manual', scannedSerial?: string | null) => {
      if (!logSheet) return
      setNfcError(null)

      // Strict serial verification only makes sense for a real chip read. Manual tag entry and
      // the NFC-fault fallback have no hardware serial to compare — and neither does a QR code,
      // which is a printed string with no hardware behind it at all. Applying the check to a QR
      // read would fail every one of them on a plant that has strict mode on, which is how the
      // two modes would silently become incompatible. A site that needs the clone-resistance of
      // a chip chooses «فقط NFC»; that is what the per-round setting exists to offer.
      const result = matchLogSheetEntryByTag(logSheet.entries ?? [], tagId, {
        strictSerial: source === 'nfc' && settings.nfcStrictSerialMatch,
        scannedSerial
      })

      if (result.kind === 'notInSheet') {
        const label = source === 'qr' ? 'کد QR' : 'تگ'
        setNfcError(`دارایی مربوط به ${label} "${tagId.trim()}" در این لاگ شیت وجود ندارد`)
        return
      }
      // Both verification failures give the same opaque answer on purpose — naming which
      // check failed would hand the holder of the tag a map of how verification works.
      if (result.kind === 'serialMissing' || result.kind === 'serialMismatch') {
        setNfcError(t.logSheet.nfcVerificationFailed)
        return
      }

      setActiveEntry(result.entry)
      setActiveEntryFilledVia(source)
      setDialogEditable(true)
      setDialogOpen(true)
    },
    [logSheet, settings.nfcStrictSerialMatch]
  )

  const openEntryForView = (entry: LogSheetEntryData) => {
    setActiveEntry(entry)
    setActiveEntryFilledVia(undefined)
    setDialogEditable(false)
    setDialogOpen(true)
  }

  /** Manual-entry fallback for an asset with an approved NFC fault report — no tag involved. */
  const handleOpenManualEntry = (entry: LogSheetEntryData) => {
    setNfcError(null)
    setActiveEntry(entry)
    setActiveEntryFilledVia('manual')
    setDialogEditable(true)
    setDialogOpen(true)
  }

  const closeDialog = () => {
    // The operator closed the form without saving, so the in-progress values are discarded on
    // purpose. Keeping them would restore an abandoned edit the next time this asset is opened,
    // which reads as the app ignoring a cancel.
    if (activeEntry) draftCache.forget(activeEntry.assetId)
    setDialogOpen(false)
    setDialogEditable(false)
    setActiveEntryFilledVia(undefined)
    lastProcessedTag.current = null
    // A field inside the dialog may have been waiting for a tag. The adornment releases its
    // own claim on unmount, and this is the belt to that braces: a claim nobody releases
    // leaves the page handing every later tag to a component that is gone.
    releaseFieldTagClaim()
  }

  /**
   * A QR read, which resolves to the same identifier a tag would have carried.
   *
   * The payload IS `nfcTagId` — no parsing, no URL unwrapping. A transformation invented here
   * would mean a sticker printed from the panel and one printed from a label machine resolving
   * differently, and the one that failed would be the one already in the plant.
   */
  const handleQrDetected = (value: string) => {
    setQrScanOpen(false)
    const trimmed = value.trim()
    if (!trimmed) return
    setManualTagId(trimmed)
    void handleTagId(trimmed, 'qr')
  }

  const handleStartNfcScan = (e?: MouseEvent) => {
    e?.preventDefault()
    e?.stopPropagation()
    lastProcessedTag.current = null
    setNfcError(null)
    setNFCError(null)
    void startScan()
  }

  const handleManualSubmit = (e?: FormEvent | MouseEvent) => {
    e?.preventDefault()
    if (!allowManualEntry) return
    const trimmed = manualTagId.trim()
    if (!trimmed) return
    void handleTagId(trimmed, 'manual')
    setManualTagId('')
  }

  // Fill tag ID from NDEF record payload (not hardware UID), then open asset for edit
  useEffect(() => {
    if (!lastTag || !isScanning) return

    // A field inside the open dialog may have asked for this tag — a nameplate serial, which
    // is deliberately NOT an asset on this round. Without standing down here, the scan that
    // just filled that field would also reach the matcher below and be reported as «این تگ در
    // این Log Sheet وجود ندارد»: a correct read shown as an error.
    if (offerTagToField(lastTag)) {
      setLastScannedTag(null)
      return
    }

    const tagId = resolveNfcTagId(lastTag)
    if (!tagId) {
      stopScan()
      // Same opaque message as a failed serial check: "Record 1 could not be read, the tag
      // must be text/plain" told the operator exactly how the tag is meant to be written.
      setNfcError(t.logSheet.nfcVerificationFailed)
      return
    }

    if (tagId === lastProcessedTag.current) return
    lastProcessedTag.current = tagId

    setManualTagId(tagId)
    stopScan()
    setLastScannedTag(null)
    // `serialNumber` is the chip's hardware UID, distinct from the Record 1 payload.
    void handleTagId(tagId, 'nfc', lastTag.serialNumber)
  }, [lastTag, isScanning, handleTagId, stopScan, setLastScannedTag])

  // -------------------------------------------------------------------------
  // Helpers
  // -------------------------------------------------------------------------

  const getAssetClass = useCallback(
    (classId: string) => assetClasses.find(c => c.id === classId),
    [assetClasses]
  )

  // -------------------------------------------------------------------------
  // Save single entry
  // -------------------------------------------------------------------------

  const assertStillEditable = (current: LogSheet) => {
    const owner = current.localOwnerUserId ?? current.assigneeUserId
    if (current.status !== 'draft' || (owner && owner !== sessionUserId)) {
      throw new Error('وضعیت یا مسئول لاگ‌شیت تغییر کرده است. صفحه را دوباره باز کنید.')
    }
  }

  const handleSaveEntry = async (
    assetId: string,
    typed: Record<string, unknown>,
    fields: FieldDefinition[]
  ) => {
    if (!logSheet || !localId) return
    const formData = askedAnswers(typed, fields)
    setSaveError(null)
    try {
      // Defaults to 'nfc' only because that is how every entry was opened before the other
      // channels existed; every path that opens the dialog sets this explicitly.
      const filledVia = activeEntryFilledVia ?? 'nfc'
      await updateLogSheetFrom(localId, current => {
        assertStillEditable(current)
        return {
          entries: current.entries.map(entry => entry.assetId === assetId
            ? applyOperatorEntrySave(entry, formData, filledVia, Date.now(), nextEditMarker(current)) : entry),
          ...(sessionUserId ? { localOwnerUserId: sessionUserId } : {}),
          // Queue a progress report so a supervisor can see how far this round has got. A
          // separate field from `syncStatus` on purpose: this is a live report about unfinished
          // work, and a refusal must never be able to mark the operator's real readings as
          // failed. The next sync tick picks it up — deliberately not an immediate push, because
          // the inbox tick is already the fleet's cost driver (backend docs/roadmap.md §3) and
          // one request per asset save would multiply it by the size of a round.
          progressSyncStatus: 'pending'
        }
      })
      await removeUnaskedFiles(typed, formData, sessionUserId)
      draftCache.forget(assetId)
      const refreshed = await getLogSheet(localId)
      if (refreshed) {
        const { entries } = await enrichEntriesWithNfc(refreshed.entries ?? [])
        setLogSheet({ ...refreshed, entries })
      }
      closeDialog()
      setSavedMessage('اطلاعات ذخیره شد')
    } catch (err) {
      setSaveError(errorMessageFa(err, 'خطا در ذخیره'))
    }
  }

  /**
   * Saves the round's own answers.
   *
   * Mirrors the per-asset save beside it, including the two writes that are not about the
   * values: `sheetFormLocallyEditedAt` is the marker that means "this device answered these"
   * — no question asked of the data can tell that from an answer the device was *sent*, which
   * is the whole lesson of `mapServerEntryToLocal` — and `progressSyncStatus` queues a report
   * so a supervisor sees the answer without waiting for the round to end.
   */
  const handleSheetQuestionsSave = async (typed: Record<string, unknown>) => {
    if (!logSheet || !localId) return
    const values = askedAnswers(typed, logSheet.sheetFieldDefinitions ?? [])
    setSaveError(null)
    try {
      await updateLogSheetFrom(localId, current => {
        assertStillEditable(current)
        return {
          sheetFormData: values,
          sheetFormLocallyEditedAt: nextEditMarker(current),
          ...(sessionUserId ? { localOwnerUserId: sessionUserId } : {}),
          progressSyncStatus: 'pending'
        }
      })
      await removeUnaskedFiles(typed, values, sessionUserId)
      draftCache.forget(QUESTIONS_DRAFT)
      const refreshed = await getLogSheet(localId)
      if (refreshed) {
        const { entries: enriched } = await enrichEntriesWithNfc(refreshed.entries ?? [])
        setLogSheet({ ...refreshed, entries: enriched })
      }
      setSavedMessage('پاسخ پرسش‌ها ذخیره شد')
      // Delivered now, not at the next tick. These answers are saved with a button, once or a
      // few times a round, and the supervisor reads them live; waiting for the timer (30 s by
      // default, up to an hour when a tablet's interval has been raised) is what made a second
      // save look as if it never left the device. Not awaited: the save is complete on the
      // device whatever the network does, and the next tick retries a push that fails here.
      if (canUseServer) {
        void syncManager.pushProgressNow().then(() => refreshSheetFormDelivery(localId))
      }
    } catch (err) {
      setSaveError(errorMessageFa(err, 'خطا در ذخیره'))
    }
  }

  /**
   * Re-reads only where the round's answers stand with the server, after a push.
   *
   * Only these fields: the rest of the page's copy carries NFC-enriched entries and whatever an
   * open dialog is showing, and a whole-row refresh here could pull the ground from under it.
   */
  const refreshSheetFormDelivery = async (sheetLocalId: string) => {
    const stored = await getLogSheet(sheetLocalId)
    if (!stored) return
    setLogSheet(prev =>
      prev && prev.localId === stored.localId
        ? {
            ...prev,
            sheetFormLocallyEditedAt: stored.sheetFormLocallyEditedAt,
            sheetFormDeliveredAt: stored.sheetFormDeliveredAt,
            progressSyncStatus: stored.progressSyncStatus,
            progressSyncedAt: stored.progressSyncedAt,
            progressError: stored.progressError
          }
        : prev
    )
  }

  // -------------------------------------------------------------------------
  // NFC fault reports
  // -------------------------------------------------------------------------

  const hasFaultReportFor = useCallback(
    (assetId: string) => nfcFaultReports.some(r => r.assetId === assetId),
    [nfcFaultReports]
  )

  const handleCreateFaultReport = async (reason: string) => {
    if (!faultReportEntry || !logSheet?.serverId) return
    setFaultReportSubmitting(true)
    try {
      const created = await createNfcFaultReport({
        logSheetServerId: logSheet.serverId,
        assetId: faultReportEntry.assetId,
        reason: reason.trim() || undefined,
        reportedByName: authSession?.fullName || authSession?.username || undefined
      })
      setNfcFaultReports(prev => [...prev, created])
      setFaultReportEntry(null)
      setSavedMessage(t.logSheet.nfcFaultSubmitted)
      if (canUseServer) void syncManager.sync()
    } catch (err) {
      setSaveError(errorMessageFa(err, 'خطا در ثبت گزارش خرابی NFC'))
    } finally {
      setFaultReportSubmitting(false)
    }
  }

  // -------------------------------------------------------------------------
  // Submit log sheet
  // -------------------------------------------------------------------------

  /**
   * The round's own answers as the operator sees them: typed ones count even before «ذخیره
   * پرسش‌ها», because once the round is submitted nothing on the page would show them again.
   */
  const answersOnScreen = (): Record<string, unknown> | undefined =>
    draftCache.read(QUESTIONS_DRAFT) ?? logSheet?.sheetFormData

  /** Opens the last question before a completion, or says which questions stand in its way. */
  const startCompletion = (unfinished: boolean) => {
    if (!logSheet) return
    const problems = roundQuestionProblems(logSheet, answersOnScreen(), unfinished)
    if (problems.missing.length > 0 || problems.refused.length > 0) setQuestionProblems(problems)
    else if (unfinished) setExcuseDialog('UNFINISHED')
    else setConfirmSubmitOpen(true)
  }

  const handleSubmitLogSheet = async (unfinished?: GivenReason) => {
    if (!logSheet || !localId) return
    if (!logSheet.serverId) {
      setSaveError('این کار از سرور دریافت نشده و قابل ارسال نیست.')
      return
    }
    const check = canSubmitLogSheet(logSheet)
    if (!check.ok) {
      setSaveError(check.reason ?? SYNC_OUTCOME_MESSAGES.EXPIRED)
      return
    }
    setSaving(true)
    setSaveError(null)
    try {
      // On the server's clock (PWA roadmap §7): the server judges the deadline on this value, and
      // a tablet whose clock nobody corrects must not make on-time work late, or late work on time.
      const completedAt = serverNow()
      const clientActionId = logSheet.clientActionId ?? uuidv4()
      const onScreen = draftCache.read(QUESTIONS_DRAFT)
      const typedAnswers = onScreen && askedAnswers(onScreen, logSheet.sheetFieldDefinitions ?? [])
      await updateLogSheetFrom(localId, current => {
        // The row as it is now: given to somebody else or finished on the panel meanwhile, it holds
        // their readings, and finishing it here would send them under this operator's name.
        assertStillEditable(current)
        return {
          ...(typedAnswers
            ? { sheetFormData: typedAnswers, sheetFormLocallyEditedAt: nextEditMarker(current) }
            : {}),
          // Whatever was said about the round not being done is over; the server ends it as well.
          excuseRequest: undefined,
          unfinishedReason: unfinished && { reasonCode: unfinished.reasonCode, comment: unfinished.comment },
          excuse: unfinished && { ...unfinished, kind: 'UNFINISHED', state: 'REQUESTED', requestedAt: completedAt },
          status: 'submitted',
          syncStatus: 'pending',
          submittedAt: completedAt,
          completedAt,
          completionClockOffsetMs: clockOffsetMs(),
          // Named even when undefined: a round finished again must not keep what its first finish said.
          completionClockBehindMs: clockBehindMs(),
          clientActionId,
          ...(sessionUserId
            ? { assigneeUserId: sessionUserId, localOwnerUserId: sessionUserId }
            : {})
        }
      })
      if (onScreen && typedAnswers) await removeUnaskedFiles(onScreen, typedAnswers, sessionUserId)
      draftCache.forget(QUESTIONS_DRAFT)
      const refreshed = await getLogSheet(localId)
      if (refreshed) {
        const { entries } = await enrichEntriesWithNfc(refreshed.entries ?? [])
        setLogSheet({ ...refreshed, entries })
      }

      if (canUseServer) {
        await syncManager.sync()
        const afterSync = await getLogSheet(localId)
        if (afterSync) {
          const { entries } = await enrichEntriesWithNfc(afterSync.entries ?? [])
          setLogSheet({ ...afterSync, entries })
        }
        if (afterSync?.syncStatus === 'synced') {
          await refreshInbox(false, true)
          setSavedMessage('لاگ شیت با موفقیت ثبت و ارسال شد')
        } else if (afterSync?.syncStatus === 'failed') {
          setSaveError(afterSync.syncError ?? 'خطا در ارسال به سرور')
        } else {
          setSavedMessage('لاگ شیت در صف ارسال قرار گرفت')
        }
      } else {
        // Offline: nothing has left the device yet (issue S-15). «ارسال شد» here told an operator
        // the server held a round that existed only on this tablet.
        setSavedMessage('لاگ شیت ثبت شد و روی همین دستگاه در انتظار ارسال است؛ با اتصال به سرور ارسال می‌شود.')
      }
    } catch (err) {
      setSaveError(errorMessageFa(err, 'خطا در ارسال'))
    } finally {
      setSaving(false)
    }
  }

  /** «نتوانستم انجام دهم»: kept on the round first, then sent; the round itself stays as it is. */
  const handleNotDone = async (reason: GivenReason) => {
    if (!localId || !sessionUserId) return
    setSaving(true)
    setSaveError(null)
    try {
      await updateLogSheetFrom(localId, () => ({
        excuseRequest: {
          ...reason,
          userId: sessionUserId,
          saidAt: serverNow(),
          clientActionId: uuidv4(),
          state: 'pending'
        }
      }))
      setExcuseDialog(null)
      if (canUseServer) await syncManager.pushExcusesNow()
      const stored = await getLogSheet(localId)
      if (!stored) return
      setLogSheet(shown => shown && { ...shown, excuseRequest: stored.excuseRequest, excuse: stored.excuse })
      if (stored.excuseRequest?.state !== 'refused') {
        setSavedMessage(stored.excuseRequest
          ? 'دلیل روی این دستگاه ثبت شد و با اتصال به سرور ارسال می‌شود.'
          : 'دلیل برای سرپرست ارسال شد')
      }
    } catch (err) {
      setSaveError(errorMessageFa(err, 'خطا در ثبت دلیل'))
    } finally {
      setSaving(false)
    }
  }

  const handleRefusedReasonSeen = async () => {
    if (!localId) return
    try {
      // Only the refusal that was on screen: a new reason given meanwhile is still to be sent.
      await updateLogSheetFrom(localId, current =>
        hasRefusedExcuse(current) ? { excuseRequest: undefined } : {})
      const stored = await getLogSheet(localId)
      if (stored) setLogSheet(shown => shown && { ...shown, excuseRequest: stored.excuseRequest })
    } catch (err) {
      setSaveError(errorMessageFa(err, 'خطا در ثبت'))
    }
  }

  const handleRevertToDraft = async () => {
    if (!logSheet || !localId) return
    const check = canRevertSubmittedLogSheetToDraft(logSheet, effectivelyOffline)
    if (!check.ok) {
      setSaveError(check.reason ?? 'امکان بازگشت به پیش‌نویس وجود ندارد.')
      return
    }
    setSaving(true)
    setSaveError(null)
    try {
      await revertLogSheetToDraft(localId)
      const refreshed = await getLogSheet(localId)
      if (refreshed) {
        const { entries } = await enrichEntriesWithNfc(refreshed.entries ?? [])
        setLogSheet({ ...refreshed, entries })
      }
      setConfirmRevertOpen(false)
      setSavedMessage(t.logSheet.revertToDraftSuccess)
    } catch (err) {
      setSaveError(errorMessageFa(err, 'خطا در بازگشت به پیش‌نویس'))
    } finally {
      setSaving(false)
    }
  }

  /**
   * Resume a completion the supervisor reopened.
   *
   * The local row says `submitted`+`synced` and the inbox merge has flagged it as reopened, but
   * that flag came from an inbox response that may have been read *before* this device's own
   * submission landed. So the server is asked again, right now, and only its live answer decides:
   * a fetch issued while the row is already `synced` cannot see a pre-submit state, because that
   * stamp only exists once the server committed the completion.
   *
   * Order matters below. `resetLogSheetToOpenDraft` runs first so the row is an ordinary draft by
   * the time the bundle is applied — `alignLocalWorkflowWithServer` then takes its plain path and
   * merges the server's metadata while `shouldPreserveLocalFormData` keeps the operator's own
   * readings. Applying the bundle first would hit the `synced` short-circuit and change nothing.
   * The reset also drops `clientActionId`, so the corrected resubmission is a new action rather
   * than a replay the server would answer "already processed".
   */
  const handleContinueReopened = async () => {
    if (!logSheet || !localId) return
    if (!logSheet.serverId) {
      setSaveError('این کار از سرور دریافت نشده است.')
      return
    }
    if (!canUseServer) {
      setSaveError(t.logSheet.continueReopenedRequiresOnline)
      return
    }
    setContinuing(true)
    setSaveError(null)
    try {
      const bundle = await fetchLogSheetBundle(logSheet.serverId)
      const check = canContinueReopenedLogSheet(bundle.sheet, sessionUserId)

      if (!check.ok) {
        // Refused — but the bundle still carries the truth, and leaving the screen showing a
        // reopen that is not there any more would send the operator back to the same button.
        const applied = await applyLogSheetBundle(bundle)
        const { entries } = await enrichEntriesWithNfc(applied.entries ?? [])
        await loadFieldDefsForEntries(entries, applied)
        setLogSheet({ ...applied, entries })
        setSaveError(check.reason ?? t.logSheet.continueReopenedFailed)
        return
      }

      await resetLogSheetToOpenDraft(localId)
      const reopened = await applyLogSheetBundle(bundle)
      const { entries } = await enrichEntriesWithNfc(reopened.entries ?? [])
      await loadFieldDefsForEntries(entries, reopened)
      setLogSheet({ ...reopened, entries })
      setNfcFaultReports(await getNfcFaultReportsForSheet(toIdString(logSheet.serverId)))
      setSavedMessage(t.logSheet.continueReopenedSuccess)
    } catch (err) {
      setSaveError(errorMessageFa(err, t.logSheet.continueReopenedFailed))
    } finally {
      setContinuing(false)
    }
  }

  const handleRecheckAssignment = async () => {
    if (!logSheet || !localId) return
    setRechecking(true)
    setSaveError(null)
    try {
      await refreshInbox(true)
      let refreshed = await getLogSheet(localId)
      if (!refreshed) return

      if (isOwnershipReassignError(refreshed.syncError)) {
        const { entries } = await enrichEntriesWithNfc(refreshed.entries ?? [])
        setLogSheet({ ...refreshed, entries })
        setSaveError(t.logSheet.recheckAssignmentStillRevoked)
        return
      }

      const needsOutboundSync =
        refreshed.status === 'submitted' && refreshed.syncStatus === 'pending'
      if (needsOutboundSync) {
        await syncManager.sync()
        refreshed = (await getLogSheet(localId)) ?? refreshed
      }

      const { entries } = await enrichEntriesWithNfc(refreshed.entries ?? [])
      setLogSheet({ ...refreshed, entries })

      if (refreshed.status === 'submitted' && refreshed.syncStatus === 'synced') {
        setSavedMessage(t.logSheet.recheckAssignmentSynced)
      } else if (refreshed.status === 'submitted' && refreshed.syncStatus === 'failed') {
        setSaveError(refreshed.syncError ?? t.logSheet.recheckAssignmentSyncFailed)
      } else if (needsOutboundSync && refreshed.syncStatus === 'pending') {
        setSaveError(t.logSheet.recheckAssignmentSyncFailed)
      } else {
        setSavedMessage(t.logSheet.recheckAssignmentRestored)
      }
    } catch (err) {
      setSaveError(errorMessageFa(err, 'خطا در بررسی انتساب'))
    } finally {
      setRechecking(false)
    }
  }

  // -------------------------------------------------------------------------
  // Render
  // -------------------------------------------------------------------------

  // Only when there is nothing else to show. A blocking loader takes the whole subtree with it,
  // including an open asset form and every unsaved value in it — see utils/pageLoadState.ts.
  if (shouldShowFullPageLoader(loading, loadedLocalId, localId)) {
    return (
      <Box sx={{ display: 'flex', justifyContent: 'center', py: 6 }}>
        <CircularProgress />
      </Box>
    )
  }

  if (loadError || !logSheet) {
    return (
      <Box sx={{ maxWidth: 720, mx: 'auto' }}>
        <Alert severity="error">{loadError ?? 'لاگ شیت یافت نشد'}</Alert>
        <Button sx={{ mt: 2 }} onClick={() => navigate('/logsheets')}>
          بازگشت
        </Button>
      </Box>
    )
  }

  const isSubmitted = logSheet.status === 'submitted'
  const isSynced = isSubmitted && logSheet.syncStatus === 'synced'
  const isExpired = isLogSheetExpired(logSheet) || isExpiredDraft(logSheet)
  const showExpiryAlert = shouldShowLogSheetExpiryAlert(logSheet)
  const isCancelled = isLogSheetCancelled(logSheet) || isCancelledDraft(logSheet)
  const statusChip = resolveLocalLogSheetStatusChip(logSheet)
  const isSuperseded = isSupersededSyncError(logSheet)
  const isRevoked = isRevokedAssignment(logSheet)
  const backInMyInbox =
    !!logSheet.serverId && inboxAssignedIds.has(toIdString(logSheet.serverId))
  // Completed, delivered, and since reopened by a supervisor with a new deadline. Only a
  // candidate flag — pressing the button re-verifies against a live bundle before anything
  // local changes.
  const isReopened = isReopenedAfterSync(logSheet)
  const canRevertToDraft = canRevertSubmittedLogSheetToDraft(logSheet, effectivelyOffline).ok
  // The server rejected the values. Same control, different framing: this is not "undo an
  // unsent completion", it is "the readings need fixing", and saying so is the difference
  // between an operator who knows what to do and one staring at a dead end.
  const needsCorrection = failedOnFieldValidation(logSheet)
  // Also offered for SUPERSEDED (already completed by someone else / taken over) and CANCELLED:
  // both are reported as terminal at the time of the failed sync, but a supervisor can still
  // reassign/reopen the sheet back to this operator afterwards — recheck picks that up the same
  // way it already does for a revoked assignment (refreshInbox re-applies the fresh bundle if
  // the sheet reappears in this operator's inbox, and retries the queued submit if it does).
  const canRecheckAssignment =
    canUseServer && (isOwnershipReassignError(logSheet.syncError) || isRevoked || isSuperseded || isCancelled)
  const canEdit =
    !isArchivedView &&
    !isSubmitted &&
    !isExpired &&
    !isCancelled &&
    !isSuperseded &&
    (!isRevoked || backInMyInbox)
  const entries = logSheet.entries ?? []
  // The round's own questions — asked once per sheet rather than once per asset. A round can
  // consist of nothing else, which is why every `entries.length` below reads this too.
  // How THIS round identifies its assets, frozen by the server when it was raised. Absent
  // means NFC: every round raised before the column existed was an NFC round, and a bundle from
  // an older server carries no such field.
  // A round with no equipment has nothing to scan, whatever the column says — and until V12
  // the column said NFC for every round raised before it, including the asset-less ones. The
  // device decides this from the entries because that fact is true by construction: a sheet's
  // entries are written when it is raised and nothing deletes them, so an empty list means the
  // round never had equipment. Stale data on an un-upgraded server cannot put a scan card in
  // front of an operator with nothing to point it at.
  const scanMode = entries.length === 0 ? 'NONE' : (logSheet.scanMode ?? 'NFC')
  const nfcAllowed = scanMode === 'NFC' || scanMode === 'NFC_OR_QR'
  const qrAllowed = scanMode === 'QR' || scanMode === 'NFC_OR_QR'
  // Nothing to scan. The operator opens an asset from the list and the reading is recorded as
  // manual, which is what it is — there was no tag and no sticker to prove otherwise.
  const noScanRequired = scanMode === 'NONE'
  const canSayNotDone =
    excuseReasons.length > 0 && !!logSheet.serverId && maySayNotDone(logSheet) && (canEdit ||
      (isExpired && !isSubmitted && !isArchivedView && !isCancelled && !isSuperseded && (!isRevoked || backInMyInbox)))
  const editingGuide = editingHint({ hasAssets: entries.length > 0, scanMode, allowManualEntry })
  const sheetQuestions = logSheet.sheetFieldDefinitions ?? []
  const sheetAnswers = logSheet.sheetFormData ?? {}
  const hasAnythingToAnswer = entries.length > 0 || sheetQuestions.length > 0
  const progress = roundProgress({
    assetsTotal: entries.length,
    assetsDone: entries.filter(e => getEntryCompletion(e).isComplete).length,
    questionKeys: sheetQuestions.map(q => q.key),
    answers: sheetAnswers
  })

  const emptyNotice = emptyAssetsNotice(
    entries.length,
    entries.filter(e => !getEntryCompletion(e).hasData).length
  )

  return (
    <Box sx={{ maxWidth: 720, mx: 'auto' }}>
      {/* Header */}
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 2 }}>
        <IconButton onClick={() => navigate('/logsheets')} size="small">
          <ArrowBackIcon />
        </IconButton>
        <Box sx={{ flex: 1 }}>
          <Typography variant="h5" fontWeight={700}>
            {logSheet.templateName}
          </Typography>
          <ScopeLabel
            scopeSummary={logSheet.scopeSummary}
            templateId={logSheet.templateId}
            scopeDisplayLabel={logSheet.scopeDisplayLabel}
          />
        </Box>
        <Chip
          label={statusChip.label}
          color={statusChip.color}
          size="small"
        />
      </Box>

      {/* The template's procedures (backend V60): how to walk this round. */}
      <ReferenceDocumentList
        documents={shows.documents ? templateDocuments(logSheet.referenceDocuments) : []}
        source={logSheet.serverId ? { kind: 'round', serverId: logSheet.serverId } : null}
        heading="مستندات قالب"
      />

      {/* Meta + progress */}
      <Card variant="outlined" sx={{ mb: 2 }}>
        <CardContent sx={{ pb: '10px !important' }}>
          <Box sx={{ display: 'flex', gap: 3, flexWrap: 'wrap', mb: 1.5 }}>
            {logSheet.operatorName && (
              <Typography variant="body2" color="text.secondary">
                اپراتور: <strong>{logSheet.operatorName}</strong>
              </Typography>
            )}
            <LogSheetIdentityMeta
              serverId={logSheet.serverId}
              createdAt={logSheet.createdAt}
              variant="body2"
              inline={false}
            />
            {logSheet.dueAt && (
              <Typography variant="body2" color="text.secondary">
                مهلت: <strong>{formatDate(logSheet.dueAt)}</strong>
              </Typography>
            )}
            {logSheet.submittedAt && (
              <Typography variant="body2" color="text.secondary">
                ارسال: <strong>{formatDate(logSheet.submittedAt)}</strong>
              </Typography>
            )}
          </Box>
          {progress.total > 0 && (
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
              <LinearProgress
                variant="determinate"
                value={(progress.done / progress.total) * 100}
                sx={{ flex: 1, height: 8, borderRadius: 4 }}
                color={progress.done === progress.total ? 'success' : 'primary'}
              />
              <Typography variant="caption" color="text.secondary" sx={{ whiteSpace: 'nowrap' }}>
                {progress.done} / {progress.total} {progress.unit}
              </Typography>
            </Box>
          )}
        </CardContent>
      </Card>

      {showExpiryAlert && (
        <Alert severity="error" sx={{ mb: 2 }}>
          {SYNC_OUTCOME_MESSAGES.EXPIRED}
          {!isOnline && ' پس از آنلاین شدن، در صورت تمدید مهلت توسط سرپرست، وضعیت به‌روز می‌شود.'}
        </Alert>
      )}

      {!showExpiryAlert && isCancelled && (
        <Alert severity="error" sx={{ mb: 2 }}>
          {SYNC_OUTCOME_MESSAGES.CANCELLED}
          {!isOnline && ' پس از آنلاین شدن، در صورت بازگشایی مجدد توسط سرپرست، وضعیت به‌روز می‌شود.'}
        </Alert>
      )}

      {isRevoked && !backInMyInbox && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          {t.logSheet.revokedAssignmentHint}
        </Alert>
      )}

      {canRecheckAssignment && (
        <Box sx={{ mb: 2 }}>
          <Button
            type="button"
            variant="outlined"
            color="primary"
            size="large"
            fullWidth
            startIcon={rechecking ? <CircularProgress size={18} color="inherit" /> : <SyncIcon />}
            onClick={() => void handleRecheckAssignment()}
            disabled={rechecking || saving}
          >
            {t.logSheet.recheckAssignment}
          </Button>
        </Box>
      )}

      {isReopened && (
        <Box sx={{ mb: 2 }}>
          <Alert severity="info" sx={{ mb: 1.5 }}>
            {t.logSheet.continueReopenedHint}
          </Alert>
          <Button
            type="button"
            variant="outlined"
            color="warning"
            size="large"
            fullWidth
            startIcon={continuing ? <CircularProgress size={18} color="inherit" /> : <UndoIcon />}
            onClick={() => void handleContinueReopened()}
            disabled={continuing || saving || rechecking || !canUseServer}
          >
            {t.logSheet.continueReopened}
          </Button>
          {!canUseServer && (
            <Typography variant="caption" color="text.secondary" sx={{ mt: 0.75, display: 'block' }}>
              {t.logSheet.continueReopenedRequiresOnline}
            </Typography>
          )}
        </Box>
      )}

      {isSuperseded && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          {SYNC_OUTCOME_MESSAGES.SUPERSEDED}
        </Alert>
      )}

      {logSheet.syncStatus === 'failed' && logSheet.syncError && !isSuperseded && !isExpired && !isCancelled && (
        <Alert severity="error" sx={{ mb: 2 }}>
          {logSheet.syncError}
        </Alert>
      )}

      <RoundExcuseNotice sheet={logSheet} sessionUserId={sessionUserId} onSeen={handleRefusedReasonSeen} />

      {canRevertToDraft && (
        <Box sx={{ mb: 2 }}>
          <Alert severity={needsCorrection ? 'warning' : 'info'} sx={{ mb: 1.5 }}>
            {needsCorrection ? t.logSheet.correctAndResubmitHint : t.logSheet.revertToDraftHint}
          </Alert>
          <Button
            type="button"
            variant="outlined"
            color="warning"
            size="large"
            fullWidth
            startIcon={saving ? <CircularProgress size={18} color="inherit" /> : <UndoIcon />}
            onClick={() => setConfirmRevertOpen(true)}
            disabled={saving || isScanning || dialogOpen}
          >
            {needsCorrection ? t.logSheet.correctAndResubmit : t.logSheet.revertToDraft}
          </Button>
        </Box>
      )}

      {/* How much of this round the supervisor can already see.
          Draft rows only: once the sheet is submitted the whole thing is on the server and a
          "progress" line would be noise. Read from `progressSyncStatus`, never `syncStatus` —
          the two are separate queues, and conflating them is what would let a refused progress
          report look like undelivered work. */}
      {canEdit && hasAnythingToAnswer && logSheet.status === 'draft' && (
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1.5 }}>
          {logSheet.progressSyncedAt
            ? `${t.logSheet.progressSyncedAt}: ${formatDate(logSheet.progressSyncedAt)}`
            : effectivelyOffline
              ? t.logSheet.progressOffline
              : t.logSheet.progressPending}
        </Typography>
      )}

      {/* Submit — top */}
      {/* `hasAnythingToAnswer`, not `entries.length`: a round made only of questions is a
          round, and gating the button on assets alone left it unsubmittable with no
          explanation on the screen. */}
      {canEdit && hasAnythingToAnswer && (
        <Box sx={{ mb: 2 }}>
          <Button
            type="button"
            variant="contained"
            color="success"
            size="large"
            fullWidth
            startIcon={
              saving ? (
                <CircularProgress size={18} color="inherit" />
              ) : (
                <SendIcon />
              )
            }
            onClick={() => startCompletion(false)}
            disabled={saving || isScanning || dialogOpen}
          >
            {t.logSheet.submit}
          </Button>
        </Box>
      )}

      {/* The two ways to say why work is missing. A deadline that has passed leaves only the
          first: the round can no longer be completed, but why it was not can still be said. */}
      {(canSayNotDone || (canEdit && hasAnythingToAnswer && excuseReasons.length > 0)) && (
        <Stack direction="row" spacing={1} sx={{ mb: 2 }}>
          {canEdit && hasAnythingToAnswer && excuseReasons.length > 0 && (
            <Button
              type="button"
              variant="outlined"
              fullWidth
              size="small"
              startIcon={<RuleIcon />}
              onClick={() => startCompletion(true)}
              disabled={saving || isScanning || dialogOpen}
            >
              پایان ناتمام با دلیل
            </Button>
          )}
          {canSayNotDone && (
            <Button
              type="button"
              variant="outlined"
              color="inherit"
              fullWidth
              size="small"
              startIcon={<EventBusyIcon />}
              onClick={() => setExcuseDialog('NOT_DONE')}
              disabled={saving || isScanning || dialogOpen}
            >
              {logSheet.excuse || logSheet.excuseRequest ? 'تغییر دلیل' : 'نتوانستم انجام دهم'}
            </Button>
          )}
        </Stack>
      )}

      {/* Scan bar — whichever kind this round asks for, or none at all */}
      {canEdit && !noScanRequired && (
        <Card
          variant="outlined"
          sx={{
            mb: 2,
            borderColor: isScanning ? 'primary.main' : 'divider',
            transition: 'border-color 0.2s'
          }}
        >
          <CardContent sx={{ pb: '12px !important' }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1.5 }}>
              <NfcIcon
                fontSize="small"
                color={isScanning ? 'primary' : 'action'}
              />
              <Typography
                variant="body2"
                color={isScanning ? 'primary' : 'text.secondary'}
                fontWeight={isScanning ? 600 : 400}
              >
                {isScanning
                  ? t.nfc.waitingForTag
                  : scanMode === 'QR'
                  ? 'برای ویرایش Asset، برچسب QR آن را اسکن کنید'
                  : scanMode === 'NFC_OR_QR'
                  ? 'برای ویرایش Asset، تگ NFC یا برچسب QR آن را اسکن کنید'
                  : isSupported
                  ? 'برای ویرایش Asset، دکمه اسکن NFC را بزنید'
                  : t.nfc.notSupported}
              </Typography>
              {isScanning && (
                <CircularProgress size={14} sx={{ ml: 'auto' }} />
              )}
            </Box>

            {nfcAllowed && isSupported && (
              <Button
                type="button"
                variant={isScanning ? 'contained' : 'outlined'}
                color={isScanning ? 'error' : 'primary'}
                fullWidth
                startIcon={isScanning ? <CircularProgress size={16} color="inherit" /> : <NfcIcon />}
                onClick={e => (isScanning ? stopScan() : handleStartNfcScan(e))}
                sx={{ mb: 1.5, height: 44 }}
              >
                {isScanning ? t.nfc.stopScan : t.nfc.startScan}
              </Button>
            )}

            {/* The QR half. Offered only when this round allows it, and only when the device can
                actually decode one — a button that opens a camera and never reads anything is
                worse than no button, because the operator cannot tell it from a bad sticker. */}
            {qrAllowed && qrSupport === 'available' && (
              <Button
                type="button"
                variant="outlined"
                color="primary"
                fullWidth
                startIcon={<QrCodeScannerIcon />}
                onClick={() => {
                  setNfcError(null)
                  setNFCError(null)
                  if (isScanning) stopScan()
                  setQrScanOpen(true)
                }}
                sx={{ mb: 1.5, height: 44 }}
              >
                اسکن QR Code
              </Button>
            )}

            {qrAllowed && qrSupport !== 'available' && (
              <Alert severity="warning" sx={{ mb: 1.5 }}>
                دوربینی برای اسکن QR Code در دسترس نیست. دسترسی دوربین را بررسی کنید یا شناسه را
                دستی وارد کنید.
              </Alert>
            )}

            {allowManualEntry ? (
              <Box
                component="form"
                onSubmit={e => handleManualSubmit(e)}
                sx={{ display: 'flex', gap: 1, alignItems: 'center' }}
              >
                <TextField
                  size="small"
                  label={t.nfc.serialNumber}
                  placeholder="شناسه تگ..."
                  value={manualTagId}
                  onChange={e => setManualTagId(e.target.value)}
                  dir="ltr"
                  sx={{ flex: 1 }}
                  inputProps={{ style: { fontFamily: FONT_MONO }, readOnly: isScanning }}
                />
                <Button
                  type="submit"
                  variant="contained"
                  size="small"
                  disabled={!manualTagId.trim() || isScanning}
                  sx={{ height: 40, minWidth: 72 }}
                >
                  تأیید
                </Button>
              </Box>
            ) : (
              <>
                {manualTagId && (
                  <Chip
                    label={`${t.nfc.serialNumber}: ${manualTagId}`}
                    variant="outlined"
                    color="success"
                    sx={{ mb: 1, fontFamily: FONT_MONO, fontVariantNumeric: 'tabular-nums', direction: 'ltr' }}
                  />
                )}
                {!isSupported && (
                  <Alert severity="error" sx={{ mt: manualTagId ? 0 : undefined }}>
                    {t.nfc.manualEntryDisabled}
                  </Alert>
                )}
              </>
            )}

            {(nfcError || nfcScanError) && (
              <Alert
                severity="warning"
                sx={{ mt: 1.5 }}
                onClose={() => {
                  setNfcError(null)
                  setNFCError(null)
                }}
              >
                {nfcError ?? nfcScanError}
              </Alert>
            )}
          </CardContent>
        </Card>
      )}

      {canEdit && editingGuide && (
        <Alert severity="info" sx={{ mb: 2 }}>
          {editingGuide}
        </Alert>
      )}

      {isSynced && (
        <Alert severity="success" sx={{ mb: 2 }}>
          {submittedHint(entries.length > 0)}
        </Alert>
      )}

      <RecordActionsPanel
        permission={PERM_ROUND_ACTIONS}
        path={isSynced && logSheet.serverId ? roundActionsPath(logSheet.serverId) : undefined}
      />

      {saveError && (
        <Alert severity="error" sx={{ mb: 2 }} onClose={() => setSaveError(null)}>
          {saveError}
        </Alert>
      )}

      {/* The round's own questions, before the asset list: a question about the whole round
          is not a property of any row in it. */}
      <Box ref={questionsRef} />
      {(sheetQuestions.length > 0 || layoutForQuestions(logSheet.layout)) && (
        <SheetQuestionsCard
          draftCache={draftCache}
          questions={sheetQuestions}
          layout={layoutForQuestions(logSheet.layout)}
          values={sheetAnswers}
          readOnly={!canEdit}
          requiredForCompletion={logSheet.requireRoundAnswers}
          savedAt={logSheet.sheetFormLocallyEditedAt}
          delivery={sheetFormDelivery(logSheet)}
          deliveryError={logSheet.progressError}
          // A round-level signature may cover every asset's readings (ROUND scope), so the card
          // gets the stored entries beside the server's verdicts and this device's baselines.
          signatureContext={{
            owner: 'sheet',
            states: logSheet.signatureStates,
            baselines: logSheet.signatureBaselines,
            roundEntries: logSheet.entries
          }}
          attachmentContext={{
            logSheetLocalId: logSheet.localId,
            // May be absent for a sheet raised offline; the upload queue skips those rows until
            // the sheet itself has synced and been given an id. No `assetId` — this media
            // answers the round, not one of its assets.
            logSheetServerId: logSheet.serverId
          }}
          onSave={handleSheetQuestionsSave}
        />
      )}

      {/* A round that asks for no scan says so, once. Without this the missing scan card
          reads as a tablet whose NFC has stopped working — and an operator who concludes that
          goes looking for a fault instead of doing the round. */}
      {canEdit && noScanRequired && entries.length > 0 && (
        <Alert severity="info" sx={{ mb: 2 }}>
          این کار اسکن نیاز ندارد — روی هر دارایی بزنید و مقادیر را ثبت کنید.
        </Alert>
      )}

      <QrScanDialog
        open={qrScanOpen}
        onDetected={handleQrDetected}
        onClose={() => setQrScanOpen(false)}
      />

      {/* Asset status list */}
      {/* An empty list only means "could not load" when the round is SUPPOSED to have assets.
          A round made of questions alone has none by design, and telling its operator to go
          and find signal would send them away from work they can finish right now. */}
      {entries.length === 0 && sheetQuestions.length === 0 ? (
        <Alert severity="warning">
          هیچ Asset ای برای این کار یافت نشد. برای دریافت لیست تجهیزات باید آنلاین باشید یا با سرپرست تماس بگیرید.
        </Alert>
      ) : entries.length === 0 ? null : (
      <Stack spacing={1}>
        {entries.map(entry => {
          const assetClass = getAssetClass(entry.classId)
          const completion = getEntryCompletion(entry)
          const { filledCount: filledFields, totalCount: totalFields, isComplete: isFilled, hasData } =
            completion
          const isPartial = hasData && !isFilled

          return (
            <Card
              key={entry.assetId}
              variant="outlined"
              // On a round that requires no scan there is nothing standing between the
              // operator and the form, so tapping the row opens it for editing. Every other
              // mode opens it read-only: the scan is what grants the edit, and a tap that
              // bypassed it would make the requirement decorative.
              onClick={() =>
                canEdit && noScanRequired ? handleOpenManualEntry(entry) : openEntryForView(entry)
              }
              sx={{
                cursor: 'pointer',
                transition: 'box-shadow 0.15s',
                '&:hover': { boxShadow: 2 },
                borderColor: isFilled
                  ? 'success.light'
                  : isPartial
                  ? 'warning.light'
                  : 'divider'
              }}
            >
              <CardContent sx={{ py: '10px !important', px: 2 }}>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
                  {/* Status icon */}
                  {isFilled ? (
                    <CheckCircleIcon color="success" sx={{ flexShrink: 0 }} />
                  ) : (
                    <RadioButtonUncheckedIcon
                      color={isPartial ? 'warning' : 'disabled'}
                      sx={{ flexShrink: 0 }}
                    />
                  )}

                  {/* Asset info */}
                  <Box sx={{ flex: 1, overflow: 'hidden' }}>
                    <Typography variant="body2" fontWeight={600} noWrap>
                      {entry.assetName}
                    </Typography>
                    <Box sx={{ display: 'flex', gap: 0.5, mt: 0.5, flexWrap: 'wrap' }}>
                      {entry.subFunctionCode && (
                        <Chip
                          label={entry.subFunctionCode}
                          size="small"
                          variant="outlined"
                          color="primary"
                          sx={{
                            fontSize: '0.65rem',
                            height: 18,
                            fontFamily: FONT_MONO
                          }}
                        />
                      )}
                      {/* An open alarm on the asset, before the row is opened. */}
                      <AssetAlarmChip card={entry.assetCard} />
                      {rejectedReading(entry) && (
                        <Chip
                          label="ثبت قبلی رد شد"
                          size="small"
                          color="error"
                          variant="outlined"
                          sx={{ fontSize: '0.65rem', height: 18 }}
                        />
                      )}
                      {entry.filledByName && (
                        /* At a glance, before opening anything: which rows are somebody
                           else's work. Without it the operator has to open every asset to
                           find out, on a round that can carry forty-seven of them. */
                        <Chip
                          icon={<PersonOutlineIcon sx={{ fontSize: 12 }} />}
                          label={entry.filledByName}
                          size="small"
                          variant="outlined"
                          color="warning"
                          sx={{ fontSize: '0.65rem', height: 18 }}
                        />
                      )}
                      {entry.nfcTagId && (
                        <Chip
                          label={entry.nfcTagId}
                          size="small"
                          variant="outlined"
                          sx={{
                            fontSize: '0.65rem',
                            height: 18,
                            fontFamily: FONT_MONO,
                            direction: 'ltr'
                          }}
                        />
                      )}
                      {assetClass && (
                        <Chip
                          label={assetClass.name}
                          size="small"
                          variant="outlined"
                          color="secondary"
                          sx={{ fontSize: '0.65rem', height: 18 }}
                        />
                      )}
                    </Box>
                    <EntryTimestampsMeta
                      createdAt={entry.createdAt}
                      updatedAt={entry.updatedAt}
                    />
                  </Box>

                  {/* Field fill count */}
                  <Typography
                    variant="caption"
                    sx={{
                      whiteSpace: 'nowrap',
                      minWidth: 52,
                      textAlign: 'center',
                      fontWeight: 600,
                      color: isFilled
                        ? 'success.main'
                        : isPartial
                        ? 'warning.main'
                        : 'text.disabled'
                    }}
                  >
                    {totalFields > 0 ? `${filledFields}/${totalFields}` : '—'}
                  </Typography>

                  {/* NFC fault report / manual-entry unlock */}
                  {canEdit &&
                    (hasFaultReportFor(entry.assetId) ? (
                      <Tooltip title={t.logSheet.manualEntryUnlockedHint}>
                        <Button
                          size="small"
                          variant="outlined"
                          color="warning"
                          onClick={e => {
                            e.stopPropagation()
                            handleOpenManualEntry(entry)
                          }}
                          startIcon={<EditIcon fontSize="small" />}
                          sx={{ flexShrink: 0, minWidth: 0, px: 1, fontSize: '0.7rem', height: 30 }}
                        >
                          {t.logSheet.manualEntryUnlocked}
                        </Button>
                      </Tooltip>
                    ) : (
                      canReportNfcFault && (
                        <Tooltip title={t.logSheet.reportNfcFault}>
                          <IconButton
                            size="small"
                            onClick={e => {
                              e.stopPropagation()
                              setFaultReportEntry(entry)
                            }}
                            sx={{ flexShrink: 0 }}
                          >
                            <ReportProblemOutlinedIcon fontSize="small" color="action" />
                          </IconButton>
                        </Tooltip>
                      )
                    ))}
                </Box>
              </CardContent>
            </Card>
          )
        })}
      </Stack>
      )}

      {/* Confirm final submit */}
      <Dialog open={confirmSubmitOpen} onClose={() => setConfirmSubmitOpen(false)} dir="rtl">
        <DialogTitle>ثبت نهایی لاگ شیت</DialogTitle>
        <DialogContent>
          <Typography variant="body2">
            آیا از ثبت نهایی و ارسال این لاگ شیت به سرور مطمئن هستید؟
          </Typography>
          {emptyNotice && (
            <Alert severity="warning" sx={{ mt: 2 }}>
              {emptyNotice}
              {excuseReasons.length > 0 &&
                ' اگر مانعی پیش آمده، «پایان ناتمام با دلیل» را بزنید تا سرپرست دلیل را بداند.'}
            </Alert>
          )}
          {effectivelyOffline && (
            <Alert severity="info" sx={{ mt: 2 }}>
              {t.logSheet.submitOfflineHint}
            </Alert>
          )}
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button type="button" onClick={() => setConfirmSubmitOpen(false)}>
            انصراف
          </Button>
          <Button
            type="button"
            variant="contained"
            color="success"
            disabled={saving}
            onClick={() => {
              setConfirmSubmitOpen(false)
              void handleSubmitLogSheet()
            }}
          >
            تأیید ثبت نهایی
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog open={questionProblems != null} onClose={() => setQuestionProblems(null)} dir="rtl" fullWidth maxWidth="xs">
        <DialogTitle>پرسش‌های این کار کامل نیست</DialogTitle>
        <DialogContent>
          {!!questionProblems?.missing.length && (
            <>
              <Typography variant="body2">برای ثبت نهایی به این پرسش‌ها پاسخ دهید:</Typography>
              <Box component="ul" sx={{ my: 1, pr: 3, pl: 0 }}>
                {questionProblems.missing.map(label => (
                  <Typography key={label} component="li" variant="body2" fontWeight={600}>{label}</Typography>
                ))}
              </Box>
            </>
          )}
          {!!questionProblems?.refused.length && (
            <Alert severity="warning">{questionProblems.refused.join(' ')}</Alert>
          )}
          <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
            چیزی از مقدارهای ثبت‌شده حذف نشده است.
          </Typography>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button
            type="button"
            variant="contained"
            autoFocus
            onClick={() => {
              setQuestionProblems(null)
              // After the dialog has given the page its scrolling back.
              setTimeout(() => questionsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 250)
            }}
          >
            رفتن به پرسش‌ها
          </Button>
        </DialogActions>
      </Dialog>

      <ExcuseReasonDialog
        kind={excuseDialog}
        reasons={excuseReasons}
        notice={excuseDialog === 'UNFINISHED' ? emptyNotice : null}
        offline={effectivelyOffline}
        busy={saving}
        onCancel={() => setExcuseDialog(null)}
        onConfirm={reason => {
          if (excuseDialog === 'NOT_DONE') {
            void handleNotDone(reason)
            return
          }
          setExcuseDialog(null)
          void handleSubmitLogSheet(reason)
        }}
      />

      <Dialog open={confirmRevertOpen} onClose={() => !saving && setConfirmRevertOpen(false)} dir="rtl">
        <DialogTitle>{t.logSheet.revertToDraft}</DialogTitle>
        <DialogContent>
          <Typography variant="body2">{t.logSheet.revertToDraftHint}</Typography>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button type="button" onClick={() => setConfirmRevertOpen(false)} disabled={saving}>
            انصراف
          </Button>
          <Button
            type="button"
            variant="contained"
            color="warning"
            disabled={saving}
            onClick={() => void handleRevertToDraft()}
          >
            تأیید بازگشت
          </Button>
        </DialogActions>
      </Dialog>

      {/* Asset fill dialog */}
      <AssetFillDialog
        entry={activeEntry}
        assetClass={activeEntry ? getAssetClass(activeEntry.classId) : undefined}
        logSheet={logSheet}
        open={dialogOpen}
        readOnly={isSubmitted || !dialogEditable}
        onClose={closeDialog}
        onSave={handleSaveEntry}
        draftCache={draftCache}
      />

      {/* NFC fault report dialog */}
      <NfcFaultReportDialog
        entry={faultReportEntry}
        open={!!faultReportEntry}
        submitting={faultReportSubmitting}
        onClose={() => setFaultReportEntry(null)}
        onSubmit={reason => void handleCreateFaultReport(reason)}
      />

      {/* Success toast */}
      <Snackbar
        open={!!savedMessage}
        autoHideDuration={3000}
        onClose={() => setSavedMessage(null)}
        message={savedMessage}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
      />
    </Box>
  )
}
