import { db } from '@/services/storage/db'
import {
  deliveredAfterRead, excuseDeliveredAfterRead, markBeforeServerRead, readingDeliveredAfterRead
} from '@/services/sync/deliveryOrder'
import { mapReferenceDocuments } from '@/utils/referenceDocuments'
import { v4 as uuidv4 } from 'uuid'
import { signatureBaselines } from '@/utils/signatureVerdict'
import {
  saveLogSheet,
  updateLogSheet,
  updateLogSheetFrom,
  getLogSheetByServerId,
  getAllLogSheets,
  resetLogSheetToOpenDraft
} from '@/services/storage'
import { getSessionUserId } from '@/services/auth/sessionContext'
import { peekAuthSession } from '@/services/auth'
import { archiveLocalWorkBeforeClear } from '@/services/storage/logSheetArchive'
import { setAsideAnotherRound } from '@/services/storage/otherRound'
import {
  fetchLogSheetBundle,
  type LogSheetBundleDto,
  type ServerLogSheet
} from '@/services/api'
import type { LogSheet } from '@/types'
import { roundNumber, toIdString } from '@/utils/ids'
import { isLogSheetExpiredForSync, isLogSheetExpired, SYNC_OUTCOME_MESSAGES, isInvalidLocalLogSheet, completedWithinDeadline } from '@/utils/logSheetStatus'
import {
  mergeBundleContextToDb,
  mergeEntriesPreservingFormData,
  normalizeFieldDefinitions,
  sameAnswers,
  bundleScopeDisplayLabel
} from '@/services/sync/mergeLogSheetBundle'
import {
  alignLocalWorkflowWithServer,
  isQueuedCompletion,
  shouldPreserveLocalFormData,
  shouldArchiveBeforeServerOverwrite,
  revivalUpdatesAfterReassign,
  resolveReopenedSheetUpdates
} from '@/utils/logSheetWorkflow'
import { serverNow } from '@/services/clock/serverClock'
import { classifyDeliveryFailure } from '@/services/sync/failureClassifier'
import { noteServerLife } from '@/services/sync/restoredServer'

export interface EnsureLocalLogSheetOptions {
  /** When online, fetch the latest bundle from the server before opening. */
  refreshBundleOnline?: boolean
}

/** Apply a server bundle: refresh context in IndexedDB (server wins) and upsert local sheet. */
/**
 * Display name for a sheet the server did not label.
 *
 * Only reached when `serverSheet.operatorName` is absent; the sheet is being
 * materialised for whoever is signed in on this device, so their own name is the
 * right label. This used to read a device-wide name typed into Settings, which on
 * a shared tablet attributed every operator's work to whatever the admin typed once.
 */
async function currentUserDisplayName(): Promise<string | undefined> {
  const session = await peekAuthSession()
  return session?.fullName || session?.username || undefined
}

/**
 * A bundle this build refuses to store, because its issued parameter dictionary is missing a
 * piece. Thrown before any write. The inbox skips that one round (issue P-11); opening it shows
 * the message.
 */
export class InvalidLogSheetBundleError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'InvalidLogSheetBundleError'
  }
}

/** A round another build can show and this one cannot (backend R-81). */
export const NEEDS_NEWER_APP = 'این لاگ‌شیت با نسخهٔ فعلی برنامه باز نمی‌شود. برنامهٔ تبلت را به‌روزرسانی کنید؛ لاگ‌شیت همچنان به نام شماست.'

export interface ApplyLogSheetBundleOptions {
  /**
   * `markBeforeServerRead()` taken before the request that produced this bundle. When this
   * page delivered the round after that, the bundle is older than the delivery and is not
   * merged (`deliveryOrder.ts`). Absent: merged as before.
   */
  readMark?: number
}

export async function applyLogSheetBundle(
  bundle: LogSheetBundleDto,
  options?: ApplyLogSheetBundleOptions
): Promise<LogSheet> {
  await setAsideAnotherRound(bundle.sheet)
  // The server named the round and sent nothing of it (backend R-81). What is held stays as it is.
  if (bundle.upgradeRequired) throw new InvalidLogSheetBundleError(NEEDS_NEWER_APP)
  const issued = bundle.sheet.entrySchema
  if (issued && (issued.version !== 1 || !Array.isArray(issued.definitions) || !issued.byAsset ||
      !Object.values(issued.byAsset).every(i => Number.isInteger(i) && Array.isArray(issued.definitions[i])) ||
      !(bundle.entries ?? []).every(entry => Object.prototype.hasOwnProperty.call(issued.byAsset, toIdString(entry.assetId))))) {
    throw new InvalidLogSheetBundleError('تعریف صادرشدهٔ پارامترهای این لاگ‌شیت ناقص است.')
  }
  await noteServerLife(bundle.databaseLife)
  const issuedPatch = issued ? { entrySchema: {
    ...issued,
    definitions: issued.definitions.map(fields => normalizeFieldDefinitions(fields.map(field => ({
      ...field, id: field.id ?? field.bindingId ?? field.key, order: field.order ?? Number.MAX_SAFE_INTEGER
    }))))
  } } : {}
  await mergeBundleContextToDb(bundle.context)

  const serverSheet = bundle.sheet
  const serverId = toIdString(serverSheet.id)
  const existing = await getLogSheetByServerId(serverId)

  // A still-unsynced completed submission must be resolved only by the batch-submit
  // outcome (server-authoritative: SUBMITTED/DUPLICATE, or SUPERSEDED with a server-side
  // void record on conflict). A bundle refresh has no way to inform the server this work
  // ever happened, so it must never overwrite this sheet's assignee, entries, or status —
  // doing so silently discards the operator's completed work with no error and no void
  // record, since the batch-submit endpoint never gets a chance to see it. Leave it exactly
  // as the operator left it; the outbound sync queue resolves it on its own.
  if (existing && isQueuedCompletion(existing)) {
    return existing
  }
  // Read from the server before this page delivered the round: it shows the round as it was
  // before the delivery — still open — and merging it would label a delivered round as reopened.
  if (existing && deliveredAfterRead(serverId, options?.readMark)) {
    return existing
  }

  const sessionUserId = await getSessionUserId()
  const workflow = existing ? alignLocalWorkflowWithServer(existing, serverSheet) : null
  const scopeDisplayLabel = bundleScopeDisplayLabel(bundle)
  // Freeze this bundle's schema onto the sheet. The shared per-class table cannot express
  // "sheet A's Pump schema differs from sheet B's", which it must, because the server sends
  // each sheet's own field_definitions_snapshot. An empty list means the bundle carried none
  // — keep whatever the sheet already had rather than blanking a working form.
  const bundleFieldDefinitions = normalizeFieldDefinitions(bundle.context?.fieldDefinitions ?? [])
  const fieldDefinitionsPatch = bundleFieldDefinitions.length > 0
    ? { fieldDefinitions: bundleFieldDefinitions }
    : {}
  // The per-asset delta travels on the sheet itself, beside those definitions, and is frozen
  // the same way. It was never copied onto the stored record — so the device resolved every
  // asset against its class's bands no matter what the panel said, which is the whole of the
  // feature going missing on the tablet while the server had it right.
  //
  // Patched only when the bundle actually carries entries, on the same reasoning as the
  // definitions above: an empty or absent key means "this payload says nothing", and blanking
  // a working delta because a refresh arrived thin is the expensive direction to be wrong in.
  // A sheet's snapshot is written once at generation and never cleared, so there is no case
  // where keeping what we already hold is the stale answer.
  const bundleFieldOverrides = serverSheet.fieldOverridesSnapshot
  const fieldOverridesPatch = bundleFieldOverrides && Object.keys(bundleFieldOverrides).length > 0
    ? { fieldOverridesSnapshot: bundleFieldOverrides }
    : {}
  // The round's own questions travel the same way and are frozen the same way: an empty or
  // absent list means "this payload says nothing about them", not "this round asks none".
  //
  // The context's resolved list first. The sheet's snapshot column is null on a CUSTOM sheet
  // until its first answer freezes it — the approver adds questions after creating the round —
  // so reading only the column showed an operator who had just picked the round up an empty
  // form, with no way to give the first answer. The column stays as the fallback for a server
  // that does not send the resolved list yet.
  const resolvedSheetFields = bundle.context?.sheetFieldDefinitions ?? []
  const bundleSheetFields = normalizeFieldDefinitions(
    resolvedSheetFields.length > 0
      ? resolvedSheetFields
      : (serverSheet.sheetFieldDefinitionsSnapshot ?? [])
  )
  const sheetFieldsPatch = bundleSheetFields.length > 0
    ? { sheetFieldDefinitions: bundleSheetFields }
    : {}
  // Which reference lists this round's lookup fields draw from (backend roadmap §31). Absent
  // from an older server's bundle, and then the round simply asks for nothing — its lookup
  // fields fall back to entering a code. Present and empty means «this round needs none», which
  // is also what a round that dropped its last lookup field must say, so it is written as is.
  const requiredLookupsPatch = Array.isArray(bundle.context?.requiredLookups)
    ? { requiredLookups: bundle.context!.requiredLookups!.map(l => ({ code: l.code, name: l.name, revision: l.revision })) }
    : {}
  // The round's reference documents (backend V60): the listing only, server-authoritative and
  // replaced whole. Absent (an older server, a metadata-only refresh) says nothing and keeps what
  // the device holds; present and empty means every document was withdrawn, and is written.
  const referenceDocumentsPatch = Array.isArray(bundle.referenceDocuments)
    ? { referenceDocuments: mapReferenceDocuments(bundle.referenceDocuments) }
    : {}
  // A full bundle says what texts this round carries. Absent means an older server or a
  // metadata-only refresh, and the copy already on the device stays.
  const layoutPatch = bundle.context != null || bundle.layout != null
    ? { layout: bundle.layout ?? undefined }
    : {}

  // Why the round was not done and what the supervisor answered (backend V79). Only a full bundle
  // speaks for its absence; a metadata-only refresh carries none and says nothing, and a bundle
  // read before the reason was delivered does not know of it. Asked at the moment of the write.
  const excusePatch = () => (bundle.context != null || bundle.excuse != null) &&
    !excuseDeliveredAfterRead(serverId, options?.readMark)
    ? { excuse: bundle.excuse ?? undefined }
    : {}

  // What this merge does to the values the operator may be editing — entries, round answers,
  // signature baselines — decided from a stored row. The branches that hand the sheet to the
  // server's version decide it from the row read above; the ordinary branch decides it again
  // from the row as it stands inside the write's transaction (see below).
  const valuesFrom = (row: LogSheet | undefined) =>
    mergeValuesFromRow(row, bundle, serverSheet, bundleSheetFields, sessionUserId, workflow, options?.readMark)

  if (existing) {
    if (workflow === 'reset-draft') {
      // Read, archived and cleared as one step, from the row as it stands now. Read earlier, a
      // save or a final submit landing in between was archived in its old state and then emptied
      // (issue S-24).
      const reset = await db.transaction('rw', db.logSheets, db.logSheetUserArchives, async () => {
        const current = await getLogSheetByServerId(serverId)
        if (!current || alignLocalWorkflowWithServer(current, serverSheet) !== 'reset-draft') return null
        await archiveLocalWorkBeforeClear(current)
        await resetLogSheetToOpenDraft(current.localId, { clearEntryFormData: true })
        const cleared = (await getLogSheetByServerId(serverId)) ?? current
        const { entries, sheetFormPatch, signaturePatch } = valuesFrom(current)
        await updateLogSheet(cleared.localId, {
          ...serverSheetMetadataPatch(serverSheet, cleared),
          entries,
          ...fieldDefinitionsPatch,
          ...fieldOverridesPatch,
          ...issuedPatch,
          ...sheetFieldsPatch,
          ...requiredLookupsPatch,
          ...referenceDocumentsPatch,
          ...layoutPatch,
          ...excusePatch(),
          ...sheetFormPatch,
          ...signaturePatch,
          // Somebody else's round now; what this device once delivered says nothing about it.
          sheetFormDeliveredAt: undefined,
          localOwnerUserId: undefined,
          ...(scopeDisplayLabel ? { scopeDisplayLabel } : {})
        })
        return (await getLogSheetByServerId(serverId)) ?? cleared
      })
      if (reset) return reset
      // The operator finished or saved the round meanwhile, so it is no longer one to clear.
      // Decided again from the start, on what the device holds now.
      return applyLogSheetBundle(bundle, options)
    } else if (workflow === 'mark-synced') {
      return db.transaction('rw', db.logSheets, db.logSheetUserArchives, async () => {
        const current = await getLogSheetByServerId(serverId)
        if (!current || isQueuedCompletion(current)) return current ?? existing
        const { entries, sheetFormPatch, signaturePatch } = valuesFrom(current)
        if (current?.evidenceOnly) return current
        if (current?.status === 'draft' && shouldPreserveLocalFormData(current, serverSheet, sessionUserId)
            && (current.sheetFormLocallyEditedAt != null || current.entries.some(entry => entry.locallyEditedAt != null))) {
          // Older sites cannot receive evidence without treating it as a completion.
          if (!bundle.evidenceOnlySupported) return current
          await updateLogSheetFrom(current.localId, latest => latest.status === 'draft' ? {
            status: 'submitted', syncStatus: 'pending', evidenceOnly: true, clientActionId: uuidv4(),
            completedAt: serverNow(), serverStatus: serverSheet.status ?? undefined
          } : {})
          return (await getLogSheetByServerId(serverId)) ?? current
        }
        // The server sheet is SUBMITTED. When that completion is *not* this local row's
        // work (`preserveLocal === false`), the operator's own readings are about to be
        // replaced by the server's values — keep a read-only copy first, exactly like the
        // reset-draft branch does. Without this an operator who filled a few assets but
        // never hit final submit loses everything the moment they reopen the sheet, and
        // the live row (now `synced`) is purged by cleanupLocalLogSheets a day later.
        const preserveLocal = shouldPreserveLocalFormData(current, serverSheet, sessionUserId)
        const discardsLocalWork = shouldArchiveBeforeServerOverwrite(current, preserveLocal)
        if (discardsLocalWork) {
          await archiveLocalWorkBeforeClear(current)
        }
        await updateLogSheet(existing.localId, {
          ...serverSheetMetadataPatch(serverSheet, current),
          ...fieldDefinitionsPatch,
          ...fieldOverridesPatch,
          ...issuedPatch,
          ...sheetFieldsPatch,
          ...requiredLookupsPatch,
          ...referenceDocumentsPatch,
          ...layoutPatch,
          ...excusePatch(),
          ...sheetFormPatch,
          ...signaturePatch,
          status: 'submitted',
          syncStatus: 'synced',
          // The server's own value, not a hard-coded 'SUBMITTED'. This branch fires for any
          // completed round, and since approval that can be APPROVED — writing 'SUBMITTED' over it
          // would make the device's copy disagree with the server about a status the reopen
          // detection and the history chip both read.
          serverStatus: serverSheet.status ?? 'SUBMITTED',
          syncError: undefined,
          syncedAt: current.syncedAt ?? Date.now(),
          entries,
          // This row now mirrors someone else's completion, so it is no longer this
          // user's local work. Releasing the claim (same as the reset-draft branch) also
          // stops loadLogSheetsForSessionUser from treating the snapshot above as a
          // stale duplicate of an "owned, synced" row and deleting it.
          ...(discardsLocalWork ? { localOwnerUserId: undefined } : {}),
          ...(scopeDisplayLabel ? { scopeDisplayLabel } : {})
        })
        const updated = await getLogSheetByServerId(serverId)
        if (updated) return updated
        return existing
      })
    }

    // The ordinary refresh of a round being walked — the merge that runs while the operator is
    // on the fill page. Everything above was read before several awaits, and an operator can
    // save an asset or the round's questions in between: a write built from that read would
    // put back the values the save just replaced and clear its marker, so the save would
    // vanish without ever being pushed. So the values are decided again from the row as it is
    // inside the write's own transaction — the save is either before it, and seen, or after
    // it, and untouched.
    await updateLogSheetFrom(existing.localId, current => {
      // Finished by the operator while this bundle was on its way.
      if (isQueuedCompletion(current)) return {}
      const values = valuesFrom(current)
      return {
        ...serverSheetMetadataPatch(serverSheet, current),
        entries: values.entries,
        ...fieldDefinitionsPatch,
        ...fieldOverridesPatch,
        ...issuedPatch,
        ...sheetFieldsPatch,
        ...requiredLookupsPatch,
        ...referenceDocumentsPatch,
        ...layoutPatch,
        ...excusePatch(),
        ...values.sheetFormPatch,
        ...values.signaturePatch,
        ...(scopeDisplayLabel ? { scopeDisplayLabel } : {})
      }
    })
    const updated = await getLogSheetByServerId(serverId)
    if (updated) return updated
    return existing
  }

  const { entries, sheetFormPatch, signaturePatch } = valuesFrom(undefined)
  const fallbackOperatorName = await currentUserDisplayName()
  const now = Date.now()
  const localId = serverSheet.localId ?? uuidv4()

  return saveLogSheet({
    localId,
    serverId,
    roundKey: serverSheet.roundKey ?? undefined,
    templateId: toIdString(serverSheet.templateId),
    templateName: serverSheet.templateName ?? '',
    scopeSummary: serverSheet.scopeSummary ?? '',
    scopeDisplayLabel,
    // Absent from an older server means NFC, which the fill page reads as the default anyway —
    // stored as undefined rather than invented, so the two cases stay distinguishable.
    scanMode: serverSheet.scanMode ?? undefined,
    requireRoundAnswers: serverSheet.requireRoundAnswers ?? undefined,
    operationalUnitId: toIdString(serverSheet.operationalUnitId) || undefined,
    operatorName: serverSheet.operatorName ?? fallbackOperatorName,
    assigneeUserId:
      serverSheet.assigneeUserId != null ? toIdString(serverSheet.assigneeUserId) : undefined,
    status: 'draft',
    serverStatus: serverSheet.status ?? undefined,
    assignmentType: serverSheet.assignmentType ?? undefined,
    dueAt: serverSheet.dueAt ?? undefined,
    entries,
    ...fieldDefinitionsPatch,
    ...fieldOverridesPatch,
    ...issuedPatch,
    ...sheetFieldsPatch,
    ...requiredLookupsPatch,
    ...referenceDocumentsPatch,
    ...layoutPatch,
    ...excusePatch(),
    ...sheetFormPatch,
    ...signaturePatch,
    createdAt: serverSheet.createdAt ?? now,
    updatedAt: serverSheet.updatedAt ?? now
  })
}

/**
 * The half of a bundle merge that depends on what the device holds: the merged entries, the
 * round's answers, and the signature baselines taken from them.
 *
 * Pure, so the ordinary refresh can run it inside its write transaction against the row as it
 * stands at that moment (`updateLogSheetFrom`), rather than against a copy read before the
 * network and the context merge — which is the window an operator's save used to fall into.
 */
export function mergeValuesFromRow(
  row: LogSheet | undefined,
  bundle: LogSheetBundleDto,
  serverSheet: ServerLogSheet,
  bundleSheetFields: LogSheet['sheetFieldDefinitions'],
  sessionUserId: string | null,
  workflow: ReturnType<typeof alignLocalWorkflowWithServer> | null,
  readMark?: number
): {
  entries: LogSheet['entries']
  sheetFormPatch: Partial<LogSheet>
  signaturePatch: Pick<LogSheet, 'signatureStates' | 'signatureBaselines'>
} {
  const preserveLocal =
    workflow !== 'reset-draft' && shouldPreserveLocalFormData(row, serverSheet, sessionUserId)
  // Whether this device's own edits still stand for something.
  //
  // Once the row is `submitted` + `synced` the work has been delivered and reconciled: what the
  // device holds came from the server, so a `locallyEditedAt` marker still sitting on an entry
  // describes an opinion that no longer exists. Honouring it would hand the device that entry on
  // every future merge — and this is exactly the state a sheet is in when a supervisor reopens
  // it, edits it and hands it back, so the cost would be the supervisor's readings going
  // invisible all over again.
  //
  // Markers are also cleared outright when a submission is accepted; this gate is the second
  // lock on the same door, because the failure it prevents is silent.
  const localEditsPending = !(row?.status === 'submitted' && row?.syncStatus === 'synced')
  const entries = mergeEntriesPreservingFormData(bundle.entries ?? [], row?.entries, {
    preserveLocal,
    localEditsPending,
    restoredMarker: row?.restoredMarker,
    deliveredSince: assetId => readingDeliveredAfterRead(toIdString(serverSheet.id), assetId, readMark)
  })

  // The ANSWERS to the round's questions are values, not schema, so the device may legitimately
  // hold a newer one than the server. Same single condition the entries use — the marker the
  // save itself recorded — for the same reason: no question asked of the data can tell a value
  // this device entered from one it was sent. See `mapServerEntryToLocal`.
  const sheetFormLocalWins =
    preserveLocal && localEditsPending && row?.sheetFormLocallyEditedAt != null &&
    // Marked again only because the server was restored: what it holds now wins when it is newer.
    !(row.sheetFormLocallyEditedAt === row.restoredMarker && ((serverSheet.sheetFormUpdatedAt ?? 0) >
      Math.max(row.sheetFormDeliveredAt ?? 0, row.sheetFormServerAt ?? 0) ||
      sameAnswers(row.sheetFormData, serverSheet.sheetFormData)))
  // …and one more case where the device's answers stand: the bundle is OLDER than the answers
  // this device has already delivered. A bundle fetched a moment before a progress push landed
  // and merged a moment after it carries the server's previous answers, and the accepted push
  // has already cleared the marker — so without this the device would quietly go back to them,
  // and the operator's next save would send them back to the server. Both times are the
  // server's own clock (`savedAt` of the accepted push; `sheet_form_updated_at`), so no device
  // clock is trusted. A supervisor's later correction in the panel is newer, and wins.
  const serverAnswersStale =
    preserveLocal &&
    localEditsPending &&
    row?.sheetFormDeliveredAt != null &&
    (serverSheet.sheetFormUpdatedAt ?? 0) < row.sheetFormDeliveredAt
  const keepLocalAnswers = sheetFormLocalWins || serverAnswersStale
  const sheetFormPatch: Partial<LogSheet> = keepLocalAnswers
    ? {}
    : {
        sheetFormData: serverSheet.sheetFormData ?? undefined,
        sheetFormServerAt: serverSheet.sheetFormUpdatedAt ?? undefined,
        // Dropped with the values it belonged to. A marker left standing after the server
        // won would hand this device every future merge of these answers — which is the
        // failure `localEditsPending` exists to stop at entry level.
        sheetFormLocallyEditedAt: undefined
      }

  // The server's verdict on every signature, and the device's baseline for the VALID ones —
  // taken from the answers this merge actually delivered (see `signatureBaselines`).
  const mergedSheetFormData = keepLocalAnswers
    ? row?.sheetFormData
    : (serverSheet.sheetFormData ?? undefined)
  const signaturePatch = {
    signatureStates: bundle.signatureStates ?? {},
    signatureBaselines: signatureBaselines({
      states: bundle.signatureStates,
      sheetFormData: mergedSheetFormData,
      sheetFields: bundleSheetFields && bundleSheetFields.length > 0
        ? bundleSheetFields
        : row?.sheetFieldDefinitions,
      sheetFormFromServer: !keepLocalAnswers,
      entries
    })
  }
  return { entries, sheetFormPatch, signaturePatch }
}

async function fetchAndApplyBundle(serverId: number | string): Promise<LogSheet> {
  const readMark = markBeforeServerRead()
  const bundle = await fetchLogSheetBundle(serverId)
  return applyLogSheetBundle(bundle, { readMark })
}

function serverSheetMetadataPatch(
  serverSheet: ServerLogSheet,
  existing: LogSheet,
  extra?: Partial<LogSheet>
): Partial<LogSheet> {
  return {
    roundKey: serverSheet.roundKey ?? existing.roundKey,
    serverStatus: serverSheet.status ?? existing.serverStatus,
    assignmentType: serverSheet.assignmentType ?? existing.assignmentType,
    dueAt: serverSheet.dueAt ?? existing.dueAt,
    scopeSummary: serverSheet.scopeSummary ?? existing.scopeSummary,
    // Server-authoritative and frozen on the sheet, so this follows the server the way `dueAt`
    // does. `?? existing` rather than `?? 'NFC'`: a payload from an older server carries no such
    // field, and overwriting a mode this device was already told with the default would turn a
    // QR round back into an NFC one on the next refresh.
    scanMode: serverSheet.scanMode ?? existing.scanMode,
    requireRoundAnswers: serverSheet.requireRoundAnswers ?? existing.requireRoundAnswers,
    templateName: serverSheet.templateName ?? existing.templateName,
    operationalUnitId: toIdString(serverSheet.operationalUnitId) || existing.operationalUnitId,
    templateId: toIdString(serverSheet.templateId) || existing.templateId,
    operatorName: serverSheet.operatorName ?? existing.operatorName,
    assigneeUserId:
      serverSheet.assigneeUserId != null
        ? toIdString(serverSheet.assigneeUserId)
        : existing.assigneeUserId,
    ...(revivalUpdatesAfterReassign(existing, serverSheet, () => uuidv4()) ?? {}),
    ...extra
  }
}

export async function ensureLocalLogSheet(
  serverSheet: ServerLogSheet,
  options?: EnsureLocalLogSheetOptions
): Promise<LogSheet> {
  const serverId = toIdString(serverSheet.id)

  if (options?.refreshBundleOnline) {
    try {
      return await fetchAndApplyBundle(serverId)
    } catch (err) {
      // Fall through to the local copy, if there is one, when the server is unreachable. A round this
      // build cannot show is said so: opened empty, it would be filled without its conditions.
      if (classifyDeliveryFailure(err) === 'upgrade' && !(await getLogSheetByServerId(serverId))) {
        throw new InvalidLogSheetBundleError(NEEDS_NEWER_APP)
      }
    }
  }

  await setAsideAnotherRound(serverSheet)
  const existing = await getLogSheetByServerId(serverId)
  if (!existing && (serverSheet.entrySchema?.version as number | undefined) === 0) throw new InvalidLogSheetBundleError(NEEDS_NEWER_APP)
  if (existing) {
    await updateLogSheetFrom(existing.localId, current =>
      isQueuedCompletion(current) ? {} : serverSheetMetadataPatch(serverSheet, current))
    const updated = await getLogSheetByServerId(serverId)
    if (updated) return updated
    return existing
  }

  if (options?.refreshBundleOnline === false) {
    const fallbackOperatorName = await currentUserDisplayName()
    const now = Date.now()
    const localId = serverSheet.localId ?? uuidv4()
    return saveLogSheet({
      localId,
      serverId,
      roundKey: serverSheet.roundKey ?? undefined,
      templateId: toIdString(serverSheet.templateId),
      templateName: serverSheet.templateName ?? '',
      scopeSummary: serverSheet.scopeSummary ?? '',
      scanMode: serverSheet.scanMode ?? undefined,
      requireRoundAnswers: serverSheet.requireRoundAnswers ?? undefined,
      operationalUnitId: toIdString(serverSheet.operationalUnitId) || undefined,
      operatorName: serverSheet.operatorName ?? fallbackOperatorName,
      assigneeUserId:
        serverSheet.assigneeUserId != null ? toIdString(serverSheet.assigneeUserId) : undefined,
      status: 'draft',
      serverStatus: serverSheet.status ?? undefined,
      assignmentType: serverSheet.assignmentType ?? undefined,
      dueAt: serverSheet.dueAt ?? undefined,
      entries: [],
      createdAt: serverSheet.createdAt ?? now,
      updatedAt: serverSheet.updatedAt ?? now
    })
  }

  return fetchAndApplyBundle(serverId)
}

export interface MergeInboxOptions {
  /** Ignored — assigned bundles always include fresh server context. */
  refreshEntriesOnline?: boolean
  /**
   * Runs each unit of local writes: one bundle, then the revocation pass. The inbox pull
   * passes a session-checked transaction (`commitPull`), so a session change still stops the
   * merge, while one bundle no longer holds every table for the whole inbox (issue P-11).
   */
  commit?: <T>(work: () => Promise<T>) => Promise<T>
  /** `markBeforeServerRead()` taken before the inbox request; see `ApplyLogSheetBundleOptions`. */
  readMark?: number
}

/** Provision local copies from inbox assigned bundles (always refresh server context). */
export async function mergeInboxIntoLocalSheets(
  assigned: LogSheetBundleDto[],
  options?: MergeInboxOptions
): Promise<{ skipped: string[] }> {
  // Server time: every comparison below is against the server's own `dueAt` (PWA roadmap §7).
  const now = serverNow()
  const commit = options?.commit ?? (<T>(work: () => Promise<T>) => work())
  const assignedSheets: ServerLogSheet[] = []
  const skipped: string[] = []

  for (const bundle of assigned) {
    // Listed whether or not the bundle can be applied: a round whose bundle is refused is
    // still assigned, and must not read as revoked below.
    assignedSheets.push(bundle.sheet)
    try {
      await commit(() => mergeAssignedBundle(bundle, now, options?.readMark))
    } catch (err) {
      // One round the server described incompletely leaves its local copy as it was. Every
      // other round, the form catalogue and the lookup lease still refresh (issue P-11).
      if (!(err instanceof InvalidLogSheetBundleError)) throw err
      skipped.push(toIdString(bundle.sheet.id))
      console.warn('Inbox bundle skipped', toIdString(bundle.sheet.id), err.message)
    }
  }

  await commit(async () => {
    await reconcileInboxRevocations(assignedSheets)
    await expireStaleLocalDrafts(now)
  })
  return { skipped }
}

async function mergeAssignedBundle(bundle: LogSheetBundleDto, now: number, readMark?: number): Promise<void> {
  const serverId = toIdString(bundle.sheet.id)
  await setAsideAnotherRound(bundle.sheet)
  // Both halves below write the bundle's status and deadline, so the older-than-delivery check
  // has to stop the second half too, not only the bundle merge.
  if (deliveredAfterRead(serverId, readMark)) return
  if (bundle.upgradeRequired) {
    // Still this operator's round, with its present deadline; a copy held from before stays usable.
    const held = await getLogSheetByServerId(serverId)
    if (held?.status === 'draft') {
      await updateLogSheetFrom(held.localId, current =>
        current.status === 'draft' ? serverSheetMetadataPatch(bundle.sheet, current) : {})
    }
  }
  await applyLogSheetBundle(bundle, { readMark })

  const local = await getLogSheetByServerId(serverId)
  // The merge above left a queued completion as it was; so does this half (issue S-24).
  if (!local || isQueuedCompletion(local)) return

  const dueAt = bundle.sheet.dueAt ?? local.dueAt
  const serverStatus = bundle.sheet.status ?? local.serverStatus
  const extended =
    dueAt != null &&
    dueAt > now &&
    serverStatus !== 'EXPIRED'

  const updates: Partial<LogSheet> = {
    dueAt,
    serverStatus,
    templateName: bundle.sheet.templateName ?? local.templateName,
    scopeSummary: bundle.sheet.scopeSummary ?? local.scopeSummary,
    assignmentType: bundle.sheet.assignmentType ?? local.assignmentType,
    operatorName: bundle.sheet.operatorName ?? local.operatorName,
    assigneeUserId:
      bundle.sheet.assigneeUserId != null
        ? toIdString(bundle.sheet.assigneeUserId)
        : local.assigneeUserId,
    ...revivalUpdatesAfterReassign(local, bundle.sheet, () => uuidv4())
  }

  if (extended) {
    // The sheet reaching this point at all means it's currently in this operator's own
    // "assigned" inbox bucket with a future dueAt — genuinely reopened. See
    // resolveReopenedSheetUpdates for exactly which stale flags this clears and why.
    Object.assign(updates, resolveReopenedSheetUpdates(local, () => uuidv4()))
    // The round is open again, so readings the server only KEPT after the deadline (issue
    // P-01) can now be delivered as ordinary progress and applied: forget that they were sent
    // late, and the progress lane sends them again on its next pass. Their edit markers were
    // never cleared, which is what keeps them winning this very merge over the server's values.
    if (local.lateProgressSentMarker != null) {
      updates.lateProgressSentMarker = undefined
    }
  } else if (
    local.status === 'submitted' &&
    local.syncStatus === 'failed' &&
    // serverStatus is the reliable signal — syncError may instead hold the backend's own
    // translated message rather than this client's SYNC_OUTCOME_MESSAGES.EXPIRED text.
    (local.serverStatus === 'EXPIRED' || local.syncError === SYNC_OUTCOME_MESSAGES.EXPIRED) &&
    completedWithinDeadline(local)
  ) {
    updates.syncError = undefined
    updates.syncStatus = 'pending'
    updates.clientActionId = uuidv4()
  } else if (
    isLogSheetExpiredForSync({ ...local, dueAt, serverStatus }, now) &&
    local.status === 'submitted' &&
    // Only a row the server has already answered (issue P-02). A completion still waiting in
    // the queue must reach the server, which keeps late work (backend V25); marking it failed
    // here took it out of the queue before it was ever sent — the same stand-in for the
    // server's answer that `markExpiredSheets` was, by a second route.
    local.syncStatus === 'failed'
  ) {
    updates.serverStatus = 'EXPIRED'
    updates.syncStatus = 'failed'
    updates.syncError = SYNC_OUTCOME_MESSAGES.EXPIRED
  }

  await updateLogSheet(local.localId, updates)
}

export async function expireStaleLocalDrafts(now = serverNow()): Promise<void> {
  const all = await getAllLogSheets()
  for (const local of all) {
    if (local.status !== 'draft' || !local.serverId) continue
    if (isInvalidLocalLogSheet(local)) continue
    if (!isLogSheetExpired(local, now)) continue
    if (local.serverStatus === 'EXPIRED' && local.syncError === SYNC_OUTCOME_MESSAGES.EXPIRED) {
      continue
    }

    await updateLogSheet(local.localId, {
      serverStatus: 'EXPIRED',
      syncError: SYNC_OUTCOME_MESSAGES.EXPIRED
    })
  }
}

export async function reconcileInboxRevocations(assigned: ServerLogSheet[]): Promise<void> {
  const assignedIds = new Set(assigned.map(s => toIdString(s.id)))
  const all = await getAllLogSheets()

  for (const local of all) {
    if (!shouldMarkDraftRevokedForMissingInbox(local, assignedIds)) continue

    await updateLogSheet(local.localId, {
      syncStatus: 'failed',
      syncError: SYNC_OUTCOME_MESSAGES.REVOKED
    })
  }
}

/**
 * Only open drafts that disappeared from the assigned inbox are treated as revoked.
 * Submitted+pending sheets must NOT be revoked here: after a successful server submit they
 * also leave the inbox, and marking them REVOKED races with outbound sync (false
 * "واگذار شده به اپراتور دیگر" until the user opens the sheet and refreshes from bundle).
 * Real ownership loss for submitted work is handled by batch submit outcomes instead.
 *
 * Known ambiguity: a sheet can disappear from the inbox because it was released/reassigned
 * OR because it was cancelled — the inbox response gives no reason, only absence, so this
 * still (correctly, safely) blocks further edits either way but may show the REVOKED wording
 * even when the true cause was a cancel. The precise CANCELLED state/message only becomes
 * known once the client learns it directly: opening the sheet online (see
 * alignLocalWorkflowWithServer) or via a batch-submit CANCELLED outcome. Once the local
 * cache already reflects `serverStatus === 'CANCELLED'` this function no longer fires for
 * it at all (guarded by the status allow-list below), so it never overwrites a sheet the
 * client already correctly knows is cancelled.
 */
export function shouldMarkDraftRevokedForMissingInbox(
  local: Pick<LogSheet, 'serverId' | 'status' | 'syncStatus' | 'serverStatus' | 'syncError'>,
  assignedIds: ReadonlySet<string>
): boolean {
  if (!local.serverId) return false
  if (local.status !== 'draft') return false
  if (local.syncStatus === 'synced') return false
  if (isInvalidLocalLogSheet(local)) return false
  if (isLogSheetExpired(local) || local.syncError === SYNC_OUTCOME_MESSAGES.EXPIRED) return false

  const serverId = toIdString(local.serverId)
  if (assignedIds.has(serverId)) return false

  return (
    local.serverStatus === 'ASSIGNED' ||
    local.serverStatus === 'IN_PROGRESS' ||
    local.serverStatus === 'PENDING'
  )
}

/**
 * The server's name for each way a reading can be captured on a device.
 *
 * One map rather than a conditional at the call site, because the submit payload and the
 * progress payload both need it and a second copy is where one of them would quietly stop
 * reporting QR.
 */
export const ENTRY_SOURCE_BY_FILLED_VIA: Record<'nfc' | 'qr' | 'manual', string> = {
  nfc: 'PWA_NFC',
  qr: 'PWA_QR',
  manual: 'PWA_MANUAL'
}

export function toBatchPayload(sheet: LogSheet): import('@/services/api').LogSheetBatchItem {
  const serverId = sheet.serverId
  if (!serverId) {
    throw new Error('Log sheet server id was not provided.')
  }
  const clientActionId = sheet.clientActionId ?? uuidv4()
  const completedAt = sheet.completedAt ?? sheet.submittedAt ?? serverNow()

  return {
    id: roundNumber(serverId),
    serverId: roundNumber(serverId),
    ...(sheet.roundKey ? { roundKey: sheet.roundKey } : {}),
    localId: sheet.localId,
    templateId: sheet.templateId ? Number(sheet.templateId) : undefined,
    templateName: sheet.templateName,
    evidenceOnly: sheet.evidenceOnly,
    ...(sheet.redeliveryOf != null && sheet.redeliveryOf === clientActionId ? { redelivery: true } : {}),
    scopeSummary: sheet.scopeSummary,
    operatorName: sheet.operatorName,
    status: 'SUBMITTED',
    syncStatus: sheet.syncStatus,
    entries: sheet.entries.map(e => ({
      assetId: Number(e.assetId),
      assetName: e.assetName,
      subFunctionCode: e.subFunctionCode,
      subFunctionTag: e.subFunctionTag,
      nfcTagId: e.nfcTagId,
      nfcSerial: e.nfcSerial,
      classId: Number(e.classId),
      formData: e.formData,
      ...(e.createdAt != null ? { createdAt: e.createdAt } : {}),
      ...(e.updatedAt != null ? { updatedAt: e.updatedAt } : {}),
      // Both, on purpose. `manualEntry` is the field every server since the beginning reads,
      // and dropping it would make an older server label a QR reading as a scan it cannot
      // describe. `entrySource` is the one a current server prefers, and it is the only one
      // that can say WHICH kind of scan — a boolean cannot.
      ...(e.filledVia != null
        ? {
            manualEntry: e.filledVia === 'manual',
            entrySource: ENTRY_SOURCE_BY_FILLED_VIA[e.filledVia]
          }
        : {})
    })),
    submittedAt: sheet.submittedAt,
    createdAt: sheet.createdAt,
    updatedAt: sheet.updatedAt,
    operationalUnitId: sheet.operationalUnitId
      ? Number(sheet.operationalUnitId)
      : undefined,
    completedAt,
    clientActionId,
    // Backend V28 (issue B-17): what this device corrected its clock by, kept beside the round.
    // Omitted when unknown — a round completed before this build recorded none.
    ...(sheet.completionClockOffsetMs != null ? { clientClockOffsetMs: sheet.completionClockOffsetMs } : {}),
    ...(sheet.completionClockBehindMs != null ? { clientClockBehindMs: sheet.completionClockBehindMs } : {}),
    ...(sheet.unfinishedReason ? { excuse: sheet.unfinishedReason } : {}),
    // Omitted entirely when the round asks nothing, so a sheet with no round-level form sends
    // exactly the payload it sent before this feature existed. The server reads an absent key
    // as "not carried" rather than "cleared".
    ...(sheet.sheetFormData != null ? { sheetFormData: sheet.sheetFormData } : {})
  }
}
