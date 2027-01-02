import type { FilingNeed } from '@/types'
import { toIdString } from '@/utils/ids'

const STATES: Record<string, string> = {
  OPEN: 'ثبت شد، هنوز شروع نشده', IN_PROGRESS: 'در حال انجام', DONE: 'انجام شد', CANCELLED: 'لغو شد'
}

/** What the server says became of a filing; `undefined` when it raised nothing or the answer is unreadable. */
export function filingNeeds(raw: unknown): FilingNeed[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const needs = raw.flatMap((item): FilingNeed[] => {
    const need = item as Partial<Record<keyof FilingNeed, unknown>> | null
    if (!need || need.id == null || typeof need.typeLabel !== 'string' || typeof need.state !== 'string') return []
    return [{
      id: toIdString(need.id as string | number),
      typeLabel: need.typeLabel,
      state: need.state,
      ...(typeof need.stateLabel === 'string' ? { stateLabel: need.stateLabel } : {}),
      ...(typeof need.changedAt === 'number' ? { changedAt: need.changedAt } : {}),
      ...(typeof need.closeNote === 'string' && need.closeNote.trim() ? { closeNote: need.closeNote.trim() } : {})
    }]
  })
  return needs.length ? needs : undefined
}

/** «نشتی: انجام شد» — the closing note and the date are shown beside it, not in it. */
export function needStateFa(need: FilingNeed): string {
  return STATES[need.state] ?? need.stateLabel ?? need.state
}
