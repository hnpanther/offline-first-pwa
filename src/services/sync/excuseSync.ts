import {
  submitRoundExcuses,
  type RoundExcuseItem,
  type RoundExcuseResult
} from '@/services/api'
import { db } from '@/services/storage/db'
import { getAllLogSheets, updateLogSheetFrom } from '@/services/storage'
import { getSessionUserId } from '@/services/auth/sessionContext'
import { localWorkVersion } from '@/services/storage/localWorkVersion'
import { payloadBytes, submitInChunks } from '@/services/sync/submitChunks'
import { noteExcuseDelivered } from '@/services/sync/deliveryOrder'
import { roundNumber } from '@/utils/ids'
import { hasPendingExcuse, hasRefusedExcuse } from '@/utils/roundExcuse'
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

/** Where a reason is, without the round that carries it. */
interface ExcuseHolder {
  localId: string
  userId: string
}

/**
 * The rounds on this device that carry a reason not dealt with, whoever gave it, as of one value of
 * the local-work counter. Finding them means reading every round on the tablet (issue P-08), so it
 * is done once per change. It used to be remembered only when there was nothing at all, so one
 * colleague's waiting reason brought the full read back on every tick of a shared tablet (issue S-30).
 * The read itself is kept, not its result, so two callers at the same moment share one (issue S-52).
 */
let holdersAt: { version: number; holders: Promise<ExcuseHolder[]> } | null = null

const isUnsettled = (sheet: LogSheet) => hasPendingExcuse(sheet) || hasRefusedExcuse(sheet)

function excuseHolders(): Promise<ExcuseHolder[]> {
  // Read before the rounds: a write during the read moves it, and the next call looks again.
  const version = localWorkVersion()
  if (holdersAt?.version === version) return holdersAt.holders
  const holders = getAllLogSheets().then(sheets => sheets
    .filter(sheet => !!sheet.serverId && isUnsettled(sheet))
    .map(sheet => ({ localId: sheet.localId, userId: sheet.excuseRequest!.userId })))
  holdersAt = { version, holders }
  holders.catch(() => { if (holdersAt?.holders === holders) holdersAt = null })
  return holders
}

/** The signed-in operator's rounds with a reason in this state. A colleague's waits for them. */
async function ownExcuses(matches: (sheet: LogSheet) => boolean): Promise<LogSheet[]> {
  const userId = await getSessionUserId()
  if (!userId) return []
  const own = (await excuseHolders()).filter(holder => holder.userId === userId)
  if (own.length === 0) return []
  const rounds = await db.logSheets.where('localId').anyOf(own.map(holder => holder.localId)).toArray()
  return rounds.filter(sheet => !!sheet.serverId && matches(sheet) && sheet.excuseRequest?.userId === userId)
}

/** This user's rounds with a reason still to deliver. */
export function getOwnPendingExcuses(): Promise<LogSheet[]> {
  return ownExcuses(hasPendingExcuse)
}

/** This user's rounds whose reason the server refused. */
export function getOwnRefusedExcuses(): Promise<LogSheet[]> {
  return ownExcuses(hasRefusedExcuse)
}

function toItem(sheet: LogSheet): RoundExcuseItem {
  const request = sheet.excuseRequest!
  return {
    logSheetId: roundNumber(sheet.serverId),
    ...(sheet.roundKey ? { roundKey: sheet.roundKey } : {}),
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
