/**
 * What a failed delivery means, decided in one place (issue SA-04).
 *
 * Every push lane used to read `ApiError.status` for itself, with its own list. One of them had no
 * branch for 403, 404 and 409, and a form refused with any of them was retried every thirty seconds
 * without a word to the operator (issue S-25). Here a status has exactly one meaning; what a lane
 * does about that meaning is still the lane's own decision, and is written there.
 *
 * | Kind | Answer | What it says |
 * |---|---|---|
 * | `unreachable` | 0, 408, 425, 429, 502, 503, 504 | nothing about the work: no link, a gateway, a limit |
 * | `server-fault` | any other 5xx | the server failed; it may fail again for this payload |
 * | `session` | 401 | the sign-in ended, the work is untouched |
 * | `too-large` | 413 | this body is over a limit |
 * | `payload` | 400, 422 | the content was examined and refused |
 * | `upgrade` | 409 `CLIENT_UPGRADE_REQUIRED` | this build cannot carry this work |
 * | `forbidden` | 403 | not this user, not now |
 * | `missing` | 404, 410 | what it names is not there |
 * | `conflict` | any other 409 | the server's state does not allow it, and may later |
 * | `refused` | any other 4xx | refused, for a reason with no kind of its own |
 * | `unknown` | not an answer at all | an abort, a broken body, a fault on this device |
 */

import { ApiError, CLIENT_TIMEOUT } from '@/services/api/client'

export type DeliveryFailure =
  | 'unreachable'
  | 'server-fault'
  | 'session'
  | 'too-large'
  | 'payload'
  | 'upgrade'
  | 'forbidden'
  | 'missing'
  | 'conflict'
  | 'refused'
  | 'unknown'

/** The server's token for «this app is too old for this form or round» (backend V62). */
export const CLIENT_UPGRADE_REQUIRED = 'CLIENT_UPGRADE_REQUIRED'

const UNREACHABLE_STATUSES = new Set([0, 408, 425, 429, 502, 503, 504])

export function classifyDeliveryFailure(err: unknown): DeliveryFailure {
  if (!(err instanceof ApiError)) return 'unknown'
  const { status } = err
  if (UNREACHABLE_STATUSES.has(status)) return 'unreachable'
  if (status >= 500) return 'server-fault'
  switch (status) {
    case 401:
      return 'session'
    case 413:
      return 'too-large'
    case 400:
    case 422:
      return 'payload'
    case 403:
      return 'forbidden'
    case 404:
    case 410:
      return 'missing'
    case 409:
      return err.code === CLIENT_UPGRADE_REQUIRED ? 'upgrade' : 'conflict'
    default:
      return 'refused'
  }
}

/**
 * Whether the failure says nothing about this piece of work, so it stays queued as it was. Whether
 * the lane goes on to the next piece is `stopsThePass`.
 */
export function isRetriedUnchanged(err: unknown): boolean {
  const kind = classifyDeliveryFailure(err)
  return kind === 'unreachable' || kind === 'server-fault' || kind === 'session'
}

/**
 * Whether the next request would meet the same failure: no link, or no session. A 500 is not one of
 * them. It repeats for one filing the server cannot process, and stopping there kept every filing
 * behind it on the tablet for as long as that one existed (issue S-31).
 */
export function stopsThePass(err: unknown): boolean {
  const kind = classifyDeliveryFailure(err)
  return kind === 'unreachable' || kind === 'session'
}

/**
 * This tablet gave up waiting. Still `unreachable`, but it may be this one body that is too large for
 * the link, so a lane that treats a dead link as saying nothing about the item asks this first.
 */
export function isClientTimeout(err: unknown): boolean {
  return err instanceof ApiError && err.status === 0 && err.code === CLIENT_TIMEOUT
}

/** Whether the operator can put it right by changing what they entered or attached. */
export function isPayloadRefusal(err: unknown): err is ApiError {
  const kind = classifyDeliveryFailure(err)
  return kind === 'payload' || kind === 'too-large'
}
