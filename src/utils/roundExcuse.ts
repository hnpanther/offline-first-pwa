import type { ExcuseReasonOption, LogSheet, RoundExcuse } from '@/types'

/**
 * Why a round was not done, or was finished with work left (backend V79, roadmap §47).
 *
 * Two things an operator can say, and they travel differently:
 *
 * - **«نتوانستم انجام دهم»** — the round was not done. Kept on the round as `excuseRequest` and
 *   delivered by its own lane (`services/sync/excuseSync.ts`), because no submission will ever
 *   carry it.
 * - **«پایان ناتمام با دلیل»** — the round is finished with work left. A submission like any other;
 *   the reason goes inside it (`unfinishedReason`), so the two can never arrive apart.
 *
 * Neither changes a reading. The supervisor's answer comes back in the round's bundle.
 */

/** What the server takes; a longer text would be cut there without a word. */
export const MAX_EXCUSE_COMMENT = 1000

/** The reasons as bootstrap sends them. `undefined` when the server sent no usable list. */
export function normalizeExcuseReasons(raw: unknown): ExcuseReasonOption[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const options = raw.flatMap((item): ExcuseReasonOption[] => {
    const { code, label, needsComment } = (item ?? {}) as Record<string, unknown>
    return typeof code === 'string' && code && typeof label === 'string' && label
      ? [{ code, label, needsComment: needsComment === true }]
      : []
  })
  return options.length > 0 ? options : undefined
}

/** Whether this round carries a reason the server has not answered. Work, like an unsent reading. */
export function hasPendingExcuse(sheet: Pick<LogSheet, 'excuseRequest'>): boolean {
  return sheet.excuseRequest?.state === 'pending'
}

/**
 * Whether the server refused this round's reason and the operator has not dealt with it: they say
 * it again, or say they have seen it. Counted and kept until then, because the supervisor holds
 * nothing of it (issue S-28). A round that has since been completed needs no reason any more.
 */
export function hasRefusedExcuse(sheet: Pick<LogSheet, 'excuseRequest' | 'status'>): boolean {
  return sheet.status === 'draft' && sheet.excuseRequest?.state === 'refused'
}

/** What to show about the round's reason, to the person signed in. */
export type ExcuseView =
  | { stage: 'waiting'; reasonLabel: string; comment?: string }
  | { stage: 'refused'; reasonLabel: string; error?: string }
  | { stage: 'known'; excuse: RoundExcuse }

export function excuseView(
  sheet: Pick<LogSheet, 'excuseRequest' | 'excuse'>,
  sessionUserId: string | null
): ExcuseView | null {
  // On a shared tablet the request is its author's: another operator neither sees nor sends it.
  const request = sheet.excuseRequest?.userId === sessionUserId ? sheet.excuseRequest : undefined
  if (request?.state === 'pending') {
    return { stage: 'waiting', reasonLabel: request.reasonLabel, comment: request.comment }
  }
  if (request?.state === 'refused') {
    return { stage: 'refused', reasonLabel: request.reasonLabel, error: request.error }
  }
  return sheet.excuse ? { stage: 'known', excuse: sheet.excuse } : null
}

export interface ExcuseChip {
  label: string
  color: 'default' | 'warning' | 'success' | 'error'
}

/** The same in two words, for a card in the list. */
export function excuseChip(
  sheet: Pick<LogSheet, 'excuseRequest' | 'excuse'>,
  sessionUserId: string | null
): ExcuseChip | null {
  const view = excuseView(sheet, sessionUserId)
  if (!view) return null
  if (view.stage === 'waiting') return { label: 'دلیل ثبت شد — در انتظار ارسال', color: 'warning' }
  if (view.stage === 'refused') return { label: 'دلیل پذیرفته نشد', color: 'error' }
  switch (view.excuse.state) {
    case 'APPROVED':
      return { label: 'عذر موجه', color: 'success' }
    case 'REJECTED':
      return { label: 'عذر ناموجه', color: 'error' }
    default:
      return { label: 'عذر در انتظار تصمیم سرپرست', color: 'default' }
  }
}

/** Whether «نتوانستم انجام دهم» can still be said: a decided reason is the supervisor's to change. */
export function maySayNotDone(sheet: Pick<LogSheet, 'excuse'>): boolean {
  return sheet.excuse?.state !== 'APPROVED' && sheet.excuse?.state !== 'REJECTED'
}
