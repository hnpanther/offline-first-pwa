import { liveQuery } from 'dexie'
import { fetchFormSubmission, type FormSubmissionDto } from '@/services/api'
import { serverNow } from '@/services/clock/serverClock'
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  Autocomplete,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  TextField,
  Stack,
  Typography
} from '@mui/material'
import ArrowBackIcon from '@mui/icons-material/ArrowBack'
import SaveIcon from '@mui/icons-material/Save'
import SendIcon from '@mui/icons-material/Send'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useForm } from 'react-hook-form'
import { useUnsavedChangesGuard } from '@/hooks/useUnsavedChangesGuard'
import { t } from '@/i18n'
import { assetCardFieldKeys } from '@/utils/formAssetCard'
import { knownUnits } from '@/utils/unitValue'
import { FilingNeedResults } from '@/components/forms/FilingNeedResults'
import { DynamicClassForm } from '@/components/forms/DynamicClassForm'
import { DiscardDraftDialog } from '@/components/forms/DiscardDraftDialog'
import { FinalSubmitDialog } from '@/components/forms/FinalSubmitDialog'
import { lineParameterCatalogues } from '@/services/forms/formAssetDirectory'
import { getFormDefinition } from '@/services/storage/formDefinitions'
import { continueRemovedForm } from '@/services/storage/removedForms'
import {
  createLocalFormDraft,
  correctRejectedForm,
  saveReviewedFormDraft,
  getFormSubmission,
  FormSaveRefusedError,
  saveAndFinalizeForm,
  unusedCapturesOfForm,
  queueFormDraftDiscard,
  saveLocalFormDraft
} from '@/services/storage/formSubmissions'
import { getSettings } from '@/services/storage'
import { db } from '@/services/storage/db'
import { loadAccessibleUnitIds, loadPrimaryUnitId } from '@/services/forms/formLookups'
import { getSessionUserId } from '@/services/auth/sessionContext'
import { syncManager } from '@/services/sync'
import {
  describeFormSubmitBlockingIssues,
  findFormSubmitBlockingIssues,
  type LineParameterRule
} from '@/utils/formSubmissionValidation'
import { isFormSubmissionVisibleToSession } from '@/utils/formSubmissionVisibility'
import { FORM_OWNER } from '@/utils/signatureVerdict'
import { listKey } from '@/services/lookups/lookupStore'
import { formFilingUnits, defaultFilingUnit } from '@/utils/formFilingUnits'
import { offlineFormFillBlocked } from '@/utils/formFillGate'
import { persianFormTitle } from '@/utils/persianFormTitle'
import {
  formEditorBaseDigest,
  recoveryChangedBehindEditor,
  type FormEditorRecovery
} from '@/utils/formEditorRecovery'
import { useNFC } from '@/hooks/useNFC'
import { offerTagToField, releaseFieldTagClaim } from '@/services/scan/nfcFieldCapture'
import { useAppStore } from '@/store'
import { useTabletVisibility } from '@/hooks/useTabletVisibility'
import { canReachServer } from '@/utils/connectivity'
import { formFilingGate } from '@/utils/formVerification'
import { hasPlantWideScope } from '@/types/auth'
import type { AttachmentKind, CachedFormDefinition, LocalFormSubmission, OperationalUnit } from '@/types'
import { ReferenceDocumentList } from '@/components/common/ReferenceDocumentList'
import { RecordActionsPanel } from '@/components/common/RecordActionsPanel'
import { formActionsPath } from '@/services/api/recordActions'
import { PERM_FORM_ACTIONS } from '@/utils/recordActions'
import { formReadOnlyNotice, withDeliveryState } from '@/utils/formReadOnlyNotice'
import { errorMessageFa } from '@/utils/storageError'

type Mode = 'new' | 'edit'

export function FormFillPage() {
  const navigate = useNavigate()
  const { formId, localId } = useParams<{ formId?: string; localId?: string }>()
  const mode: Mode = localId ? 'edit' : 'new'
  const authSession = useAppStore(s => s.authSession)
  const shows = useTabletVisibility()
  const sessionUserId = useAppStore(s => s.sessionUserId)
  const saverName = authSession?.fullName?.trim() || authSession?.username
  const plantWide = hasPlantWideScope(authSession)

  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [discardOpen, setDiscardOpen] = useState(false)
  const [continueOpen, setContinueOpen] = useState(false)
  const [finalConfirmOpen, setFinalConfirmOpen] = useState(false)
  const [unusedCaptures, setUnusedCaptures] = useState<AttachmentKind[]>([])
  const [error, setError] = useState<string | null>(null)
  const [validationAttempt, setValidationAttempt] = useState<{ recordedAt: number; final: boolean } | null>(null)
  const [lineCatalogues, setLineCatalogues] = useState<Record<string, Record<string, LineParameterRule>> | undefined>()
  const [info, setInfo] = useState<string | null>(null)
  const [definition, setDefinition] = useState<CachedFormDefinition | null>(null)
  const [submission, setSubmission] = useState<LocalFormSubmission | null>(null)
  const [remote, setRemote] = useState<FormSubmissionDto | null>(null)
  const [units, setUnits] = useState<OperationalUnit[]>([])
  const [reporterUnitId, setReporterUnitId] = useState('')
  const [lookupsReady, setLookupsReady] = useState(true)
  const [fillBlocked, setFillBlocked] = useState(false)

  /** The stored draft when it is not the one this editor was showing: nothing was written over it. */
  const [stored, setStored] = useState<LocalFormSubmission | null>(null)

  const readOnly = submission?.status === 'submitted' || !!submission?.pendingDiscard || fillBlocked
  const isOnline = useAppStore(s => s.isOnline)
  const serverReachable = useAppStore(s => s.serverReachable)
  const filingGate = formFilingGate(definition, canReachServer(isOnline, serverReachable))
  const readOnlyNotice = formReadOnlyNotice(submission)
  // A form has no round asset list. The field claims the next tag, but nothing else on this
  // page was watching the reader, so the button spun after a successful read. The round page
  // already hands the tag to the claim; this is that same hand-off.
  const { lastTag, isScanning } = useNFC()
  const setLastScannedTag = useAppStore(s => s.setLastScannedTag)
  useEffect(() => {
    if (!lastTag || !isScanning) return
    if (offerTagToField(lastTag)) setLastScannedTag(null)
  }, [lastTag, isScanning, setLastScannedTag])
  useEffect(() => () => releaseFieldTagClaim(), [])

  const form = useForm<Record<string, unknown>>({
    defaultValues: {},
    mode: 'onChange'
  })

  const fields = useMemo(
    () => submission?.fieldDefinitionsSnapshot ?? definition?.fields ?? [],
    [submission, definition]
  )
  // Read from the form as it is now, not from the draft's frozen copy: it changes what is shown, never what is stored.
  const assetCardFields = useMemo(() => assetCardFieldKeys(definition?.fields), [definition])
  const unitChoices = useMemo(() => knownUnits(definition?.units, submission?.unitChoices), [definition, submission?.unitChoices])
  const layout = submission ? submission.layoutSnapshot : definition?.layout

  const issues = validationAttempt
    ? findFormSubmitBlockingIssues(
      fields, form.watch(), validationAttempt.recordedAt, validationAttempt.final, lineCatalogues)
    : []
  const fieldErrors = {
    ...form.formState.errors,
    ...Object.fromEntries(issues.map(issue => [issue.fieldKey, {
      type: 'manual', message: issue.problem ?? 'این فیلد الزامی است'
    }]))
  }

  const recoveryKey = useRef('')
  const generation = useRef(0)
  const unitRef = useRef('')
  const recoveryBase = useRef<number | undefined>(undefined)
  const recoveryDigest = useRef<string>(formEditorBaseDigest(null))
  const remember = (values: Record<string, unknown>, unit: string) => {
    const key = recoveryKey.current
    const record: FormEditorRecovery = {
      values: structuredClone(values),
      unit,
      base: recoveryBase.current,
      baseDigest: recoveryDigest.current,
      savedAt: Date.now()
    }
    if (key) void db.syncMeta.put({ key, value: record })
      .catch(() => setError('ذخیرهٔ خودکار ممکن نشد. پیش‌نویس را ذخیره کنید.'))
  }
  /** The editor now stands on this saved row: later input is compared with it. */
  function rebaseRecovery(saved: LocalFormSubmission) {
    recoveryBase.current = saved.serverUpdatedAt
    recoveryDigest.current = formEditorBaseDigest(saved)
  }
  // Input typed since the last save — the same moments the recovery row is written and cleared.
  // `isDirty` would not do: a save does not reset the form, so it would stay true after saving.
  const [unsaved, setUnsaved] = useState(false)
  useUnsavedChangesGuard(unsaved && !readOnly)
  useEffect(() => {
    const watch = form.watch((values, change) => {
      if (change.name) {
        remember(values, unitRef.current)
        setUnsaved(true)
      }
    })
    return () => watch.unsubscribe()
  }, [form])
  /** Where this filing's unsaved input is kept; `''` when the person may not edit it. */
  async function recoveryKeyFor(editorMode: Mode, id: string, schema: string | undefined): Promise<string> {
    const [owner, settings] = await Promise.all([getSessionUserId(), getSettings()])
    return owner ? 'form-editor:' + JSON.stringify([settings.serverUrl, owner, editorMode, id, schema]) : ''
  }
  /** Shows a refused save. What was typed stays on the screen and in its recovery row. */
  function showRefusedSave(refused: FormSaveRefusedError, values: Record<string, unknown>) {
    remember(values, unitRef.current)
    if (refused.refusal === 'changed') setStored(refused.stored ?? null)
    if (refused.refusal === 'finalized' && refused.stored) setSubmission(refused.stored)
    setError(refused.message)
  }
  async function clearRecovery() {
    setUnsaved(false)
    if (recoveryKey.current) await db.syncMeta.delete(recoveryKey.current)
  }

  const load = useCallback(async () => {
    const version = ++generation.current
    recoveryKey.current = ''
    async function restore(id: string, schema: string | undefined, unit: string, values: Record<string, unknown>,
      choices: OperationalUnit[], editable: boolean, base?: number, row?: LocalFormSubmission) {
      const key = editable ? await recoveryKeyFor(mode, id, schema) : ''
      const typed = key ? (await db.syncMeta.get(key))?.value as FormEditorRecovery | undefined : undefined
      if (version !== generation.current) return
      const restoredUnit = typed && choices.some(choice => choice.id === typed.unit) ? typed.unit : unit
      form.reset(typed?.values ?? values)
      setUnsaved(!!typed)
      setReporterUnitId(restoredUnit)
      unitRef.current = restoredUnit
      recoveryKey.current = key
      recoveryBase.current = typed ? typed.base : base
      recoveryDigest.current = typed?.baseDigest ?? formEditorBaseDigest(row ?? null)
      // The stored row is on this device, whoever wrote it, so the two are compared here and offline.
      // A row already in conflict with the server has its own comparison, which needs the server.
      if (row && !row.syncConflict && recoveryChangedBehindEditor(typed, row, base)) setStored(row)
      if (typed) setInfo('ورودی ذخیره‌نشدهٔ شما بازیابی شد.')
    }
    setRemote(null)
    setStored(null)
    setLoading(true)
    setValidationAttempt(null)
    setLineCatalogues(undefined)
    setError(null)
    try {
      const [allUnits, primary, accessible] = await Promise.all([
        db.operationalUnits.toArray(),
        loadPrimaryUnitId(),
        loadAccessibleUnitIds()
      ])
      if (mode === 'edit' && localId) {
        const row = await getFormSubmission(localId)
        const sessionUserId = await getSessionUserId()
        if (version !== generation.current) return
        if (
          !row ||
          !isFormSubmissionVisibleToSession(row, {
            userId: sessionUserId,
            accessibleUnitIds: accessible,
            plantWide
          })
        ) {
          setError('پیش‌نویس یافت نشد.')
          return
        }
        setSubmission(row)
        const def = await getFormDefinition(row.formDefinitionId)
        if (version !== generation.current) return
        setDefinition(def ?? null)
        const choices = formFilingUnits(allUnits, def?.subjectUnitIds ?? [], accessible, plantWide)
        setUnits(choices)
        await restore(row.localId, row.schemaVersionId, row.reporterUnitId, row.formData ?? {}, choices,
          row.status === 'draft' && !row.pendingDiscard && row.createdByUserId === sessionUserId, row.serverUpdatedAt, row)
        await noteLookupGate(def?.requiredLookups)
      } else if (formId) {
        const def = await getFormDefinition(formId)
        if (version !== generation.current) return
        if (!def) {
          setError(t.forms.emptyCatalog)
          return
        }
        // Where this form is filed (backend V76): a panel-only form starts no filing here, and a
        // lookup form starts only while the server can be reached. Judged once, at opening, so a
        // connection dropping mid-fill never locks what is being typed.
        const store = useAppStore.getState()
        const gate = formFilingGate(def, canReachServer(store.isOnline, store.serverReachable))
        if (!gate.mayStart) {
          setError(gate.reason)
          return
        }
        // Said before a page of answers is typed, not when they cannot be saved (issue S-45).
        if (!await getSessionUserId()) {
          setError(t.forms.authorUnknown)
          return
        }
        setDefinition(def)
        setSubmission(null)
        const choices = formFilingUnits(allUnits, def.subjectUnitIds, accessible, plantWide)
        setUnits(choices)
        await restore(formId, def.schemaVersionId, defaultFilingUnit(choices, primary), {}, choices, true)
        await noteLookupGate(def.requiredLookups)
      }
    } catch (err) {
      setError(errorMessageFa(err, 'خطا در بارگذاری فرم'))
    } finally {
      if (version === generation.current) setLoading(false)
    }
    // The signed-in user is not read inside, but a different user must reload the page: the
    // recovery key and the visibility check both belong to the session. The id may arrive after the
    // name, when the first bootstrap failed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form, formId, localId, mode, plantWide, authSession?.username, sessionUserId])

  /** This form's own lists, not every leased catalog. Offline fill waits until they are here. */
  async function noteLookupGate(
    required: Array<{ code: string }> | undefined
  ): Promise<boolean> {
    const codes = required ?? []
    const metas = codes.length
      ? await Promise.all(codes.map(r => db.lookupLists.get(listKey(r.code))))
      : []
    const completeCodes = codes
      .filter((_, i) => metas[i] != null && metas[i]!.complete)
      .map(r => r.code)
    const ready = codes.length === 0 || completeCodes.length === codes.length
    const blocked = offlineFormFillBlocked({
      requiredLookups: codes,
      completeCodes,
      offline: typeof navigator !== 'undefined' && navigator.onLine === false
    })
    setLookupsReady(ready)
    setFillBlocked(blocked)
    return blocked
  }

  useEffect(() => {
    void load()
    // Not a DOM ref: bumping the counter is what invalidates a load still in flight, so the
    // cleanup must change the current value rather than a copy.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    return () => { generation.current++; recoveryKey.current = '' }
  }, [load])

  // This page scrolls the window. The log-sheet asset form scrolls inside a dialog, so the same
  // fields do not move the page there. Here, anything inserted above the action row (a lookup
  // hint, the signature pad, a validation alert) is above whatever the browser anchored at the
  // bottom, and anchoring yanks the scroll position. Opt out for the life of this page only.
  useEffect(() => {
    const root = document.documentElement
    const previous = root.style.overflowAnchor
    root.style.overflowAnchor = 'none'
    return () => {
      root.style.overflowAnchor = previous
    }
  }, [])

  // Watches the filing on screen — the route's, or the one a new form just created — so a delivery
  // that lands while the page is open shows at once (see `withDeliveryState`).
  const watchedLocalId = submission?.localId ?? localId
  useEffect(() => {
    if (!watchedLocalId) return
    const subscription = liveQuery(() => getFormSubmission(watchedLocalId)).subscribe(row => {
      setSubmission(current => withDeliveryState(current, row))
    })
    return () => subscription.unsubscribe()
  }, [watchedLocalId])

  /** The save dropped an answer nobody is asked for: the screen must not offer it again as if it were kept. */
  const forgetUnasked = (typed: Record<string, unknown>, saved: LocalFormSubmission) => {
    if (Object.keys(typed).some(key => !(key in saved.formData))) form.reset(saved.formData)
  }

  /** Writes what is on the screen; `finalize` also queues it, in the same transaction (issue S-46). */
  const saveAnswers = async (
    values: Record<string, unknown>, recordedAt: number, finalize = false
  ): Promise<LocalFormSubmission | null> => {
    if (!units.some(unit => unit.id === reporterUnitId)) {
      setError('واحد ثبت‌کنندهٔ مجاز را انتخاب کنید.')
      return null
    }
    // Two copies are on the screen: saving now would choose one without being asked.
    if (stored) {
      setError(t.forms.saveRefused.changed)
      return null
    }
    if (submission) {
      try {
        const saved = finalize
          ? await saveAndFinalizeForm(submission.localId, values, reporterUnitId, recordedAt, saverName, submission)
          : await saveLocalFormDraft(submission.localId, values, reporterUnitId, recordedAt, saverName, submission)
        await clearRecovery()
        rebaseRecovery(saved)
        setSubmission(saved)
        forgetUnasked(values, saved)
        return saved
      } catch (err) {
        if (!(err instanceof FormSaveRefusedError)) throw err
        showRefusedSave(err, values)
        return null
      }
    }
    if (!definition) return null
    const created = await createLocalFormDraft({
      recordedAt,
      lastSavedByName: saverName,
      formDefinitionId: definition.id,
      schemaVersionId: definition.schemaVersionId,
      formCode: definition.code,
      formTitle: definition.title,
      reporterUnitId,
      subjectUnitId: reporterUnitId,
      fieldDefinitionsSnapshot: definition.fields,
      layoutSnapshot: definition.layout,
      unitChoices: definition.units,
      formData: values
    })
    const saved = finalize
      ? await saveAndFinalizeForm(created.localId, values, reporterUnitId, recordedAt, saverName, created)
      : created
    await clearRecovery()
    setSubmission(saved)
    forgetUnasked(values, saved)
    // Route to stable edit URL so refresh keeps the draft.
    navigate(`/forms/${created.localId}`, { replace: true })
    return saved
  }

  /** «اصلاح پاسخ‌ها»: from here the typed answers have a recovery row, as in any other draft. */
  const startCorrection = async (refused: LocalFormSubmission) => {
    const corrected = await correctRejectedForm(refused.localId)
    if (!corrected) return
    recoveryKey.current = await recoveryKeyFor('edit', corrected.localId, corrected.schemaVersionId)
    rebaseRecovery(corrected)
    unitRef.current = corrected.reporterUnitId
    setReporterUnitId(corrected.reporterUnitId)
    form.reset(corrected.formData)
    setSubmission(corrected)
  }

  /** The server lost this filing, or another tablet discarded it; the author files the answers again. */
  const continueRemoved = async (gone: LocalFormSubmission) => {
    setBusy(true)
    setError(null)
    try {
      const values = readOnly ? gone.formData : form.getValues()
      const { draft, missingFiles } = await continueRemovedForm(
        gone.localId, values, reporterUnitId || gone.reporterUnitId, gone.deviceTimeAt ?? serverNow(), saverName)
      await clearRecovery()
      recoveryKey.current = await recoveryKeyFor('edit', draft.localId, draft.schemaVersionId)
      rebaseRecovery(draft)
      form.reset(draft.formData)
      setSubmission(draft)
      setInfo(missingFiles > 0 ? t.forms.removedFilesMissing : t.forms.removedContinued)
      navigate(`/forms/${draft.localId}`, { replace: true })
      void syncManager.pushFormDraftsNow()
    } catch (err) {
      setError(errorMessageFa(err, 'ذخیره ممکن نشد.'))
    } finally {
      setBusy(false)
      setContinueOpen(false)
    }
  }

  /** The operator compared the two copies on this device and chose one. */
  const settleStored = async (keep: 'mine' | 'stored', row: LocalFormSubmission) => {
    setError(null)
    if (keep === 'stored') {
      await clearRecovery()
      form.reset(row.formData)
      setSubmission(row)
      setReporterUnitId(row.reporterUnitId)
      unitRef.current = row.reporterUnitId
    } else {
      const values = form.getValues()
      try {
        const saved = await saveLocalFormDraft(row.localId, values, reporterUnitId, serverNow(), saverName, row)
        await clearRecovery()
        rebaseRecovery(saved)
        setSubmission(saved)
        setInfo(t.forms.draftSaved)
        void syncManager.pushFormDraftsNow()
      } catch (err) {
        if (!(err instanceof FormSaveRefusedError)) throw err
        setStored(null)
        showRefusedSave(err, values)
        return
      }
    }
    if (keep === 'stored') rebaseRecovery(row)
    setStored(null)
  }

  const handleSaveDraft = async () => {
    setBusy(true)
    setError(null)
    setInfo(null)
    try {
      const values = form.getValues()
      const recordedAt = serverNow()
      const catalogues = definition
        ? await lineParameterCatalogues(definition.id, fields, values)
        : undefined
      setLineCatalogues(catalogues)
      const invalid = findFormSubmitBlockingIssues(fields, values, recordedAt, false, catalogues)
      setValidationAttempt(invalid.length ? { recordedAt, final: false } : null)
      if (invalid.length) return
      const row = await saveAnswers(values, recordedAt)
      if (!row) return
      setInfo(t.forms.draftSaved)
      void syncManager.pushFormDraftsNow()
    } catch (err) {
      setError(errorMessageFa(err, 'خطا در ذخیره پیش‌نویس'))
    } finally {
      setBusy(false)
    }
  }

  const handleDiscard = () => {
    if (!submission || submission.status !== 'draft') return
    setDiscardOpen(true)
  }

  const confirmDiscard = async () => {
    if (!submission || submission.status !== 'draft') return
    setBusy(true)
    setError(null)
    setInfo(null)
    try {
      const outcome = await queueFormDraftDiscard(submission.localId)
      if (outcome === 'busy') {
        setError(t.forms.discardWhileSending)
        return
      }
      await clearRecovery()
      if (outcome === 'queued') void syncManager.pushFormDraftsNow()
      // Replaced, so «Back» does not reopen the draft that was just cancelled (issue S-43).
      navigate('/forms', { replace: true })
    } catch (err) {
      setError(errorMessageFa(err, 'خطا در لغو پیش‌نویس'))
    } finally {
      setBusy(false)
      setDiscardOpen(false)
    }
  }

  /**
   * The button: checks the filing first, so a missing answer is shown at once rather than after
   * a confirmation, and only a filing that would be accepted is asked «are you sure?».
   */
  const requestFinalSubmit = async () => {
    setBusy(true)
    setError(null)
    setInfo(null)
    try {
      const { blocked, values } = await checkFinalSubmit()
      if (blocked) return
      setUnusedCaptures(submission ? (await unusedCapturesOfForm(submission, values)).map(file => file.kind) : [])
      setFinalConfirmOpen(true)
    } catch (err) {
      setError(errorMessageFa(err, 'خطا در ارسال نهایی'))
    } finally {
      setBusy(false)
    }
  }

  /** Validates the answers as they stand now; `blocked` when something must be fixed first. */
  const checkFinalSubmit = async () => {
    const values = form.getValues()
    const recordedAt = serverNow()
    const catalogues = definition
      ? await lineParameterCatalogues(definition.id, fields, values)
      : undefined
    setLineCatalogues(catalogues)
    const issues = findFormSubmitBlockingIssues(fields, values, recordedAt, true, catalogues)
    setValidationAttempt(issues.length ? { recordedAt, final: true } : null)
    return { blocked: issues.length > 0, values, recordedAt }
  }

  /** The dialog's confirm. Validates again: the time-bound rules are judged at this moment. */
  const handleFinalSubmit = async () => {
    setFinalConfirmOpen(false)
    if (!filingGate.mayFinalSubmit) {
      // The connection dropped while the dialog was open: nothing is queued, the draft stays.
      setError(filingGate.reason)
      return
    }
    setBusy(true)
    setError(null)
    setInfo(null)
    try {
      const { blocked, values, recordedAt } = await checkFinalSubmit()
      if (blocked) return
      const row = await saveAnswers(values, recordedAt, true)
      // «ثبت شد» is said about a queued final and nothing else.
      if (row?.status !== 'submitted') return
      setInfo(t.forms.submittedLocal)
      void syncManager.sync()
    } catch (err) {
      setError(errorMessageFa(err, 'خطا در ارسال نهایی'))
    } finally {
      setBusy(false)
    }
  }

  if (loading) {
    return (
      <Box sx={{ display: 'flex', justifyContent: 'center', py: 8 }}>
        <CircularProgress />
      </Box>
    )
  }

  const title =
    persianFormTitle(submission?.formTitle ?? definition?.title) || t.forms.title

  return (
    <Box
      sx={theme => ({
        p: 2,
        maxWidth: 720,
        mx: 'auto',
        // The app bar is fixed. Focusing the last control scrolls it to the top of the layout
        // viewport, which is under that bar, and the browser then corrects — a jump. The margin
        // is what scroll-into-view already honours.
        '& .MuiInputBase-root, & .MuiButton-root, & .MuiSelect-select': {
          scrollMarginTop: `calc(${Number(theme.mixins.toolbar.minHeight) || 56}px + 12px)`,
          scrollMarginBottom: 24
        }
      })}
    >
      <Button
        startIcon={<ArrowBackIcon />}
        onClick={() => navigate('/forms')}
        sx={{ mb: 1 }}
      >
        {t.forms.backToList}
      </Button>

      <Typography
        variant="h5"
        fontWeight={700}
        sx={{ mb: 2, whiteSpace: 'normal', overflowWrap: 'anywhere' }}
      >
        {title}
      </Typography>

      {submission?.serverId && (
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
          {t.forms.serverId}: <bdi>{submission.serverId}</bdi>
        </Typography>
      )}
      {submission?.lastSavedByName && (
        <Typography variant="body2" sx={{ mb: 2 }}>آخرین ذخیره‌کنندهٔ پاسخ‌ها: {submission.lastSavedByName}</Typography>
      )}
      {submission?.needs && (
        <Box sx={{ mb: 2 }}>
          <Typography variant="subtitle2">نتیجهٔ پیگیری</Typography>
          <FilingNeedResults needs={submission.needs} />
        </Box>
      )}
      {/* The form's guides (backend V60), listed with the catalogue; opened online only. */}
      <ReferenceDocumentList
        documents={shows.documents ? definition?.referenceDocuments ?? [] : []}
        source={definition ? { kind: 'form', formId: definition.id } : null}
        heading="مستندات فرم"
      />
      {!readOnly && filingGate.reason && (
        <Alert severity="warning" sx={{ mb: 2 }} data-testid="form-filing-gate">
          {filingGate.reason}
        </Alert>
      )}
      {!readOnly && definition?.approvalPolicy === 'REQUIRED' && (
        <Alert severity="info" sx={{ mb: 2 }}>
          {t.forms.approvalRequiredNotice}
        </Alert>
      )}
      {!lookupsReady && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          {t.forms.offlineNotReady}
        </Alert>
      )}
      {lookupsReady && definition?.requiredLookups && definition.requiredLookups.length > 0 && (
        <Alert severity="success" sx={{ mb: 2 }}>
          {t.forms.offlineReady}
        </Alert>
      )}
      {submission?.serverRemoved && (
        <Alert severity="warning" sx={{ mb: 2 }} data-testid="form-server-removed">
          {t.forms.serverRemoved}
          <Button disabled={busy} onClick={() => setContinueOpen(true)}>{t.forms.continueRemoved}</Button>
        </Alert>
      )}
      <Dialog open={continueOpen} onClose={busy ? undefined : () => setContinueOpen(false)}>
        <DialogContent>
          <DialogContentText>{t.forms.continueRemovedConfirm}</DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button disabled={busy} onClick={() => setContinueOpen(false)}>انصراف</Button>
          <Button variant="contained" disabled={busy} onClick={() => submission && void continueRemoved(submission)}>
            {t.forms.continueRemoved}
          </Button>
        </DialogActions>
      </Dialog>
      {submission?.syncConflict && !submission.serverRemoved && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          پاسخ‌های دستگاه محفوظ است. نسخهٔ سرور تغییر کرده است.
          <Button disabled={busy || !submission.serverId} onClick={async () => {
            setBusy(true)
            try { setRemote(await fetchFormSubmission(submission.serverId!)) }
            catch { setError('دریافت نسخهٔ سرور ممکن نشد. اتصال را بررسی کنید.') }
            finally { setBusy(false) }
          }}>مشاهدهٔ پاسخ‌های سرور</Button>
          {remote && String(remote.id) === submission.serverId && (
            <>
              <DynamicClassForm
                fields={fields}
                formDefinitionId={definition?.id}
                control={form.control}
                readOnly
                readOnlyValues={remote.formData ?? {}}
                layout={layout}
                attachmentContext={{
                  formSubmissionLocalId: submission.localId,
                  formSubmissionId: submission.serverId
                }}
              />
              {remote.status === 'DRAFT' && <Button disabled={busy} onClick={async () => {
                setBusy(true)
                try {
                  const values = form.getValues()
                  const recordedAt = form.formState.isDirty ? serverNow() : submission.deviceTimeAt ?? serverNow()
                  const catalogues = definition
                    ? await lineParameterCatalogues(definition.id, fields, values)
                    : undefined
                  setLineCatalogues(catalogues)
                  const problems = findFormSubmitBlockingIssues(fields, values, recordedAt, false, catalogues)
                  if (problems.length) {
                    setValidationAttempt({ recordedAt, final: false })
                    return
                  }
                  const saved = await saveReviewedFormDraft(submission.localId, remote, values, reporterUnitId, recordedAt, saverName)
                  rebaseRecovery(saved)
                  await clearRecovery()
                  setSubmission(saved)
                  setRemote(null)
                  setInfo(t.forms.draftSaved)
                  void syncManager.pushFormDraftsNow()
                } catch (err) { setError(errorMessageFa(err, 'ذخیره ممکن نشد.')) }
                finally { setBusy(false) }
              }}>ذخیرهٔ پاسخ‌های دستگاه به‌جای این نسخهٔ سرور</Button>}
            </>
          )}
        </Alert>
      )}
      {submission?.pendingDiscard && (
        <Alert severity="warning" sx={{ mb: 2 }} data-testid="form-discarded">{t.forms.saveRefused.discarded}</Alert>
      )}
      {submission?.underCorrection && (
        <Alert severity="warning" sx={{ mb: 2 }} data-testid="form-under-correction">
          {t.forms.underCorrection}
          {submission.underCorrection.reason && <Box component="span" sx={{ display: 'block' }}>{submission.underCorrection.reason}</Box>}
        </Alert>
      )}
      {stored && (
        <Alert severity="warning" sx={{ mb: 2 }} data-testid="form-stored-version">
          {t.forms.compareStored}
          <DynamicClassForm
            fields={fields}
            formDefinitionId={definition?.id}
            control={form.control}
            readOnly
            readOnlyValues={stored.formData}
            layout={layout}
            attachmentContext={{ formSubmissionLocalId: stored.localId, formSubmissionId: stored.serverId }}
          />
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
            {(['mine', 'stored'] as const).map(keep => (
              <Button key={keep} variant="outlined" disabled={busy} onClick={async () => {
                setBusy(true)
                try { await settleStored(keep, stored) }
                catch (err) { setError(errorMessageFa(err, 'ذخیره ممکن نشد.')) }
                finally { setBusy(false) }
              }}>{keep === 'mine' ? t.forms.keepMine : t.forms.useStored}</Button>
            ))}
          </Stack>
        </Alert>
      )}
      {submission?.draftSyncError && <Alert severity="warning">{submission.draftSyncError}</Alert>}
      {submission && !submission.schemaVersionId && definition && (submission.draftSyncError || submission.syncError) && (
        <Button onClick={() => navigate(`/forms/new/${definition.id}`)}>شروع فرم جدید برای بازبینی پاسخ‌ها</Button>
      )}
      {error && (readOnly || (!definition && !submission)) && (
        <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError(null)}>
          {error}
        </Alert>
      )}
      {submission?.syncStatus === 'failed' && submission.lastSubmitOutcome === 'VALIDATION_ERROR' && (
        <Alert severity="error" sx={{ mb: 2 }} action={
          <Button disabled={busy} onClick={async () => {
            setBusy(true)
            try {
              await startCorrection(submission)
            } catch (err) {
              setError(errorMessageFa(err, 'خطا در بازکردن فرم برای اصلاح'))
            } finally { setBusy(false) }
          }}>اصلاح پاسخ‌ها</Button>
        }>{submission.syncError || 'ارسال فرم نیاز به اصلاح دارد.'}</Alert>
      )}

      {/* Issue S-05: «sent» only once the server holds it; a final still on the device says so. */}
      {readOnlyNotice && (
        <Alert severity={submission?.syncStatus === 'synced' ? 'info' : 'warning'} sx={{ mb: 2 }} data-form-readonly-notice>
          {readOnlyNotice}
        </Alert>
      )}

      {!readOnly && (
        <Box sx={{ mb: 2 }}>
          <Autocomplete
            options={units}
            value={units.find(unit => unit.id === reporterUnitId) ?? null}
            onChange={(_, unit) => {
              unitRef.current = unit?.id ?? ''
              setReporterUnitId(unitRef.current)
              remember(form.getValues(), unitRef.current)
            }}
            getOptionLabel={unit => `${unit.name} · ${unit.code}`}
            isOptionEqualToValue={(a, b) => a.id === b.id}
            noOptionsText="واحد مجازی برای ثبت این فرم در دسترس نیست."
            disabled={busy || !!submission}
            renderInput={params => <TextField {...params} label={t.forms.reporterUnit} size="small" />}
          />
        </Box>
      )}

      {(submission || reporterUnitId) && (fields.length === 0 ? (
        <Alert severity="warning">فیلدی برای این فرم تعریف نشده است.</Alert>
      ) : (
        <DynamicClassForm
          fields={fields}
          formDefinitionId={definition?.id}
          assetCardFields={assetCardFields}
          units={unitChoices}
          layout={layout}
          control={form.control}
          errors={fieldErrors}
          readOnly={readOnly}
          readOnlyValues={readOnly ? (submission?.formData ?? {}) : undefined}
          attachmentContext={
            submission
              ? {
                  formSubmissionLocalId: submission.localId,
                  formSubmissionId: submission.serverId
                }
              : undefined
          }
          // Same soft stale path as log sheets: SignatureFieldWithVerdict needs an owner
          // key so it can compare localFingerprint / baselines to live answers. Never blocks
          // draft or final submit.
          signatureContext={{ owner: FORM_OWNER }}
        />
      ))}

      <RecordActionsPanel
        permission={PERM_FORM_ACTIONS}
        path={submission?.status === 'submitted' && submission.syncStatus === 'synced' && submission.serverId
          ? formActionsPath(submission.serverId) : undefined}
      />

      {!readOnly && !!reporterUnitId && (
        <Stack direction="row" spacing={1} sx={{ mt: 3 }} justifyContent="flex-end" flexWrap="wrap">
          {submission?.status === 'draft' && (
            <Button
              variant="outlined"
              color="error"
              disabled={busy}
              onClick={() => void handleDiscard()}
            >
              {t.forms.discardDraft}
            </Button>
          )}
          <Button
            variant="outlined"
            startIcon={<SaveIcon />}
            disabled={busy || fillBlocked}
            onClick={() => void handleSaveDraft()}
          >
            {busy ? t.forms.saving : t.forms.saveDraft}
          </Button>
          <Button
            variant="contained"
            startIcon={<SendIcon />}
            disabled={busy || fillBlocked || !filingGate.mayFinalSubmit}
            onClick={() => void requestFinalSubmit()}
          >
            {busy ? t.forms.submitting : t.forms.submitFinal}
          </Button>
        </Stack>
      )}
      {!readOnly && !!reporterUnitId && (info || error || issues.length > 0) && (
        <Alert
          severity={error || issues.length > 0 ? 'error' : 'success'}
          sx={{ mt: 2 }}
          onClose={error ? () => setError(null) : info ? () => setInfo(null) : undefined}
        >
          {error || (issues.length > 0 ? describeFormSubmitBlockingIssues(issues) : info)}
        </Alert>
      )}
      <FinalSubmitDialog
        open={finalConfirmOpen}
        busy={busy}
        unusedCaptures={unusedCaptures}
        onCancel={() => setFinalConfirmOpen(false)}
        onConfirm={() => void handleFinalSubmit()}
      />
      <DiscardDraftDialog
        open={discardOpen}
        busy={busy}
        onCancel={() => setDiscardOpen(false)}
        onConfirm={() => void confirmDiscard()}
      />
    </Box>
  )
}
