import { describe, expect, it } from 'vitest'
import { excuseChip, excuseView, maySayNotDone, normalizeExcuseReasons } from './roundExcuse'
import type { LogSheet, RoundExcuse, RoundExcuseRequest } from '@/types'

const request = (overrides: Partial<RoundExcuseRequest> = {}): RoundExcuseRequest => ({
  userId: '7', reasonCode: 'WEATHER', reasonLabel: 'شرایط جوی', saidAt: 1, clientActionId: 'a', state: 'pending', ...overrides
})
const excuse = (state: RoundExcuse['state']): RoundExcuse =>
  ({ kind: 'NOT_DONE', state, reasonCode: 'WEATHER', reasonLabel: 'شرایط جوی' })
const sheet = (parts: Partial<LogSheet>) => parts as LogSheet

describe('normalizeExcuseReasons', () => {
  it('keeps what can be shown and drops the rest', () => {
    expect(normalizeExcuseReasons([
      { code: 'WEATHER', label: 'شرایط جوی' }, { code: 'OTHER', label: 'سایر', needsComment: true },
      { code: '', label: 'x' }, { code: 'X' }, null, 'text'
    ])).toEqual([
      { code: 'WEATHER', label: 'شرایط جوی', needsComment: false },
      { code: 'OTHER', label: 'سایر', needsComment: true }
    ])
  })

  it('says nothing for an older server or an unusable list', () => {
    expect(normalizeExcuseReasons(undefined)).toBeUndefined()
    expect(normalizeExcuseReasons([])).toBeUndefined()
    expect(normalizeExcuseReasons({})).toBeUndefined()
  })
})

describe('what is shown about a reason', () => {
  it('shows the one being sent ahead of the one the server holds', () => {
    expect(excuseView(sheet({ excuseRequest: request(), excuse: excuse('REQUESTED') }), '7')?.stage).toBe('waiting')
    expect(excuseView(sheet({ excuseRequest: request({ state: 'refused', error: 'x' }) }), '7'))
      .toEqual({ stage: 'refused', reasonLabel: 'شرایط جوی', error: 'x' })
  })

  it("does not show a colleague's unsent reason on a shared tablet", () => {
    expect(excuseView(sheet({ excuseRequest: request() }), '8')).toBeNull()
    expect(excuseChip(sheet({ excuseRequest: request() }), null)).toBeNull()
  })

  it('names the verdict', () => {
    expect(excuseChip(sheet({ excuse: excuse('APPROVED') }), '7')).toEqual({ label: 'عذر موجه', color: 'success' })
    expect(excuseChip(sheet({ excuse: excuse('REJECTED') }), '7')?.label).toBe('عذر ناموجه')
    expect(excuseChip(sheet({}), '7')).toBeNull()
  })

  it('leaves a decided reason to the supervisor', () => {
    expect(maySayNotDone(sheet({}))).toBe(true)
    expect(maySayNotDone(sheet({ excuse: excuse('REQUESTED') }))).toBe(true)
    expect(maySayNotDone(sheet({ excuse: excuse('APPROVED') }))).toBe(false)
    expect(maySayNotDone(sheet({ excuse: excuse('REJECTED') }))).toBe(false)
  })
})
