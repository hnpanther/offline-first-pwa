import { describe, expect, it } from 'vitest'
import type { LocalFormSubmission } from '@/types'
import { formReadOnlyNotice, withDeliveryState } from './formReadOnlyNotice'

describe('formReadOnlyNotice — never «sent» before the server has it (issue S-05)', () => {
  it('says sent only once the server holds the filing', () => {
    expect(formReadOnlyNotice({ status: 'submitted', syncStatus: 'synced' })).toContain('ارسال شده')
  })

  it('says waiting to be sent for a final submit still on the device', () => {
    for (const syncStatus of ['pending', 'syncing'] as const) {
      const text = formReadOnlyNotice({ status: 'submitted', syncStatus })
      expect(text).toContain('در انتظار ارسال')
      expect(text).not.toContain('ارسال شده')
    }
  })

  it('a failed delivery says the answers are kept; a refused one leaves it to its own alert', () => {
    expect(formReadOnlyNotice({ status: 'submitted', syncStatus: 'failed' })).toContain('نگه داشته')
    expect(formReadOnlyNotice({ status: 'submitted', syncStatus: 'failed', lastSubmitOutcome: 'VALIDATION_ERROR' }))
      .toBeNull()
  })

  it('says nothing over a draft', () => {
    expect(formReadOnlyNotice({ status: 'draft', syncStatus: 'pending' })).toBeNull()
    expect(formReadOnlyNotice(null)).toBeNull()
  })
})

type Row = Pick<LocalFormSubmission, 'localId' | 'status' | 'syncStatus' | 'formData'> & Partial<LocalFormSubmission>

describe('withDeliveryState — a delivery that lands while the form page is open (2026-12-13)', () => {
  const pendingFinal: Row = {
    localId: 'f1', status: 'submitted', syncStatus: 'pending', formData: { note: 'x' }
  }

  it('turns «waiting to be sent» into «sent» once the stored row is synced', () => {
    const next = withDeliveryState(pendingFinal, {
      localId: 'f1', status: 'submitted', syncStatus: 'synced', serverId: '77', serverStatus: 'SUBMITTED'
    })
    expect(next?.syncStatus).toBe('synced')
    expect(next?.serverId).toBe('77')
    expect(formReadOnlyNotice(next)).toContain('ارسال شده')
    expect(next?.formData).toEqual({ note: 'x' })
  })

  it('shows a refusal that arrives while the page is open', () => {
    const next = withDeliveryState(pendingFinal, {
      localId: 'f1', status: 'submitted', syncStatus: 'failed', lastSubmitOutcome: 'VALIDATION_ERROR', syncError: 'اصلاح لازم است'
    })
    expect(next?.lastSubmitOutcome).toBe('VALIDATION_ERROR')
    expect(next?.syncError).toBe('اصلاح لازم است')
  })

  it('keeps the same object when nothing about delivery changed', () => {
    expect(withDeliveryState(pendingFinal, { localId: 'f1', status: 'submitted', syncStatus: 'pending' })).toBe(pendingFinal)
  })

  it('never touches a draft being edited, except to flag a conflict', () => {
    const draft: Row = { localId: 'f1', status: 'draft', syncStatus: 'pending', formData: { note: 'typing' } }
    expect(withDeliveryState(draft, { localId: 'f1', status: 'draft', syncStatus: 'synced', serverId: '9' })).toBe(draft)
    expect(withDeliveryState(draft, { localId: 'f1', status: 'draft', syncStatus: 'pending', syncConflict: true })?.syncConflict).toBe(true)
  })

  it('ignores another filing and an absent row', () => {
    expect(withDeliveryState(pendingFinal, { localId: 'other', status: 'submitted', syncStatus: 'synced' })).toBe(pendingFinal)
    expect(withDeliveryState(pendingFinal, undefined)).toBe(pendingFinal)
    expect(withDeliveryState(null, { localId: 'f1', status: 'submitted', syncStatus: 'synced' })).toBeNull()
  })
})
