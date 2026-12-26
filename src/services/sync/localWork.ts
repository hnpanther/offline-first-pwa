/**
 * Every kind of work that waits on this device for the server, and how the header counts it
 * (issue SA-01).
 *
 * A piece of the signed-in operator's work is in one of four states, and the header has to tell
 * them apart:
 *
 * - **waiting** — the next pass sends it;
 * - **refused** — the server said no and does not hold it, so the operator has to open it;
 * - **blocked** — it waits, but this account may no longer send its kind. No pass offers it, and it
 *   used to be counted nowhere: the header said «همگام‌سازی شد» over a filing nobody had received
 *   (issue S-25);
 * - **delivered** — nothing to say.
 *
 * `LocalWorkKind` is a closed list and {@link LOCAL_WORK} is a `Record` over it, so a new kind of
 * offline work does not compile until it says how it is counted. A new kind also answers the two
 * questions that protect it from deletion: `holdsUndeliveredWork` / `holdsUndeliveredAnswers` /
 * `holdsUndeliveredFile` in `undelivered.ts` (sign-out, wipe, both purges and the data-age ceiling
 * read those), and `collectItems` in `dataAgeCeiling.ts` when it has a store of its own.
 */

import { getOwnPendingAttachments } from '@/services/sync/attachmentSync'
import { getOwnPendingExcuses, getOwnRefusedExcuses } from '@/services/sync/excuseSync'
import { getOwnPendingRounds } from '@/services/sync/roundQueue'
import { isUndeliveredRound } from '@/services/sync/undelivered'
import { getLogSheetsByStatus } from '@/services/storage'
import { getPendingFormFinals, getRefusedForms } from '@/services/storage/formSubmissions'
import { getPendingNfcFaultReports } from '@/services/storage/nfcFaultReports'
import { serverNow } from '@/services/clock/serverClock'
import { resolveLocalWorkOwner } from '@/utils/logSheetLocalData'
import {
  hasPermission,
  PERM_FORMS_SUBMIT,
  PERM_NFC_FAULT_REPORT,
  PERM_ROUND_EXCUSE,
  type AuthSession
} from '@/types/auth'

export type LocalWorkKind = 'rounds' | 'files' | 'forms' | 'nfcFaults' | 'excuses'

interface LocalWork {
  /** The lane does not run for an account without it. Absent: the lane always runs. */
  permission?: string
  /** This operator's queue. */
  waiting: (userId: string) => Promise<number>
  /** This operator's work the server refused and does not hold. */
  refused: (userId: string) => Promise<number>
}

const none = async () => 0

export const LOCAL_WORK: Record<LocalWorkKind, LocalWork> = {
  rounds: {
    waiting: async userId => (await getOwnPendingRounds(userId)).length,
    refused: async userId => {
      const now = serverNow()
      return (await getLogSheetsByStatus('submitted'))
        .filter(sheet => resolveLocalWorkOwner(sheet) === userId && isUndeliveredRound(sheet, now)).length
    }
  },
  // A submitted round whose photos are still queued is not yet on the server. Only files that can
  // go now are counted: one whose round has not synced is represented by that round. A refused file
  // is said on its own field, and on its form when it holds one back.
  files: {
    waiting: async () => (await getOwnPendingAttachments()).length,
    refused: none
  },
  // Final submits only — a draft is saved like progress and stays out of the header. A refused final
  // is still offered on every pass (a permission may come back), but it is counted once, as refused.
  forms: {
    permission: PERM_FORMS_SUBMIT,
    waiting: async userId =>
      (await getPendingFormFinals(userId)).filter(row => row.syncStatus !== 'failed').length,
    refused: async userId => (await getRefusedForms(userId)).length
  },
  nfcFaults: {
    permission: PERM_NFC_FAULT_REPORT,
    waiting: async userId => (await getPendingNfcFaultReports(userId)).length,
    refused: none
  },
  excuses: {
    permission: PERM_ROUND_EXCUSE,
    waiting: async () => (await getOwnPendingExcuses()).length,
    refused: async () => (await getOwnRefusedExcuses()).length
  }
}

export interface OwnWorkCounts {
  waiting: number
  refused: number
  blocked: number
}

/** The signed-in operator's work by state. All zero when nobody is identified. */
export async function countOwnWork(
  session: AuthSession | null,
  userId: string | null
): Promise<OwnWorkCounts> {
  const counts: OwnWorkCounts = { waiting: 0, refused: 0, blocked: 0 }
  if (!userId) return counts
  await Promise.all(Object.values(LOCAL_WORK).map(async kind => {
    const [waiting, refused] = await Promise.all([kind.waiting(userId), kind.refused(userId)])
    counts.refused += refused
    // Without a session nobody's permissions are known, so nothing is claimed to be blocked.
    if (!kind.permission || (session && hasPermission(session, kind.permission))) counts.waiting += waiting
    else if (session) counts.blocked += waiting
  }))
  return counts
}
