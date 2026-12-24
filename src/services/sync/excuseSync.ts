import {
  submitRoundExcuses,
  type RoundExcuseItem,
  type RoundExcuseResult
} from '@/services/api'
import { getAllLogSheets, updateLogSheetFrom } from '@/services/storage'
import { getSessionUserId } from '@/services/auth/sessionContext'
import { localWorkVersion } from '@/services/storage/localWorkVersion'
import { payloadBytes, submitInChunks } from '@/services/sync/submitChunks'
import { noteExcuseDelivered } from '@/services/sync/deliveryOrder'
import { hasPendingExcuse } from '@/utils/roundExcuse'
import type { LogSheet } from '@/types'

/**
 * Delivering «نتوانستم انجام دهم» (backend V79).
 *
 * Its own lane, like progress: a reason that will not go through must never hold back finished
 * work, nor mark a round as failed. It runs after progress, so the readings taken before the
 * operator gave up are on the server when the reason arrives and the supervisor sees both.
 *
 * Every attempt carries the same `clientActionId`; the server answers a repeat with DUPLICATE.
 */

/**
 * The local-work counter at the last look that found nothing to send. Until something is written
 * the answer is the same, and looking means reading every round on the tablet (issue P-08).
 */
let emptyAtVersion: number | null = null

/** This user's rounds with a reason still to deliver. A colleague's waits for them to sign in. */
export async function getOwnPendingExcuses(): Promise<LogSheet[]> {
  const version = localWorkVersion()
  if (emptyAtVersion === version) return []
  const pending = (await getAllLogSheets()).filter(hasPendingExcuse)
  emptyAtVersion = pending.length === 0 ? version : null
  if (pending.length === 0) return []
  const userId = await getSessionUserId()
  return pending.filter(sheet => !!sheet.serverId && !!userId && sheet.excuseRequest?.userId === userId)
}

function toItem(sheet: LogSheet): RoundExcuseItem {
  const request = sheet.excuseRequest!
  return {
    logSheetId: Number(sheet.serverId),
    reasonCode: request.reasonCode,
    comment: request.comment,
    deviceAt: request.saidAt,
    clientActionId: request.clientActionId
  }
}

async function applyResult(sheet: LogSheet, result: RoundExcuseResult): Promise<void> {
  if (result.outcome === 'RETRY_LATER') return
  await updateLogSheetFrom(sheet.localId, current => {
    const request = current.excuseRequest
    // Changed or withdrawn on the device while the request was on its way: that one is still to go.
    if (!request || request.clientActionId !== result.clientActionId) return {}
    if (result.outcome !== 'RECORDED' && result.outcome !== 'DUPLICATE') {
      return { excuseRequest: { ...request, state: 'refused', error: result.error ?? undefined } }
    }
    noteExcuseDelivered(String(current.serverId))
    return {
      excuseRequest: undefined,
      // What the server now holds, until the round's next bundle says more.
      excuse: current.excuse?.state === 'APPROVED' ? current.excuse : {
        kind: 'NOT_DONE',
        state: 'REQUESTED',
        reasonCode: request.reasonCode,
        reasonLabel: request.reasonLabel,
        comment: request.comment,
        requestedAt: request.saidAt
      }
    }
  })
}

export async function pushPendingExcuses(signal?: AbortSignal): Promise<void> {
  const sheets = await getOwnPendingExcuses()
  if (sheets.length === 0) return
  const byAction = new Map(sheets.map(sheet => [sheet.excuseRequest!.clientActionId, sheet]))
  await submitInChunks(sheets, {
    send: chunk => submitRoundExcuses(chunk.map(toItem), signal),
    sizeOf: sheet => payloadBytes(toItem(sheet)),
    onResults: async results => {
      for (const result of results) {
        const sheet = byAction.get(result.clientActionId)
        if (sheet) await applyResult(sheet, result)
      }
    },
    // A reason is at most a thousand characters; a request holding one is never too large.
    onOversized: async () => {}
  })
}
