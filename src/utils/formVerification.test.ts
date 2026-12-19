import { describe, expect, it } from 'vitest'
import {
  initialStageDraft,
  missingStageFields,
  stageValuesPayload,
  RESULT_FRESH_MS,
  approvalPolicyOf,
  canRecordUse,
  isAwaitingApproval,
  isStale,
  newClientActionId,
  scanSourcesOf,
  unionOfMethods,
  verdictText
} from './formVerification'

describe('form verification on the tablet (backend V74)', () => {
  const base = { verdict: 'VALID', submissionId: 42, useActions: ['شروع کار'], receivedAt: 1_000_000, now: 1_000_000, online: true }

  it('offers «ثبت» only for a fresh VALID answer the server tied to a filing, while online', () => {
    expect(canRecordUse(base)).toBe(true)
    expect(canRecordUse({ ...base, now: base.receivedAt + RESULT_FRESH_MS })).toBe(true)
    expect(canRecordUse({ ...base, now: base.receivedAt + RESULT_FRESH_MS + 1 })).toBe(false)
    expect(canRecordUse({ ...base, online: false })).toBe(false)
    expect(canRecordUse({ ...base, submissionId: undefined })).toBe(false)
    expect(canRecordUse({ ...base, useActions: [] })).toBe(false)
    for (const verdict of ['NOT_YET_VALID', 'EXPIRED', 'PENDING_APPROVAL', 'UNDER_REVISION', 'REVOKED', 'NOT_FOUND', 'AMBIGUOUS']) {
      expect(canRecordUse({ ...base, verdict })).toBe(false)
    }
  })

  it('treats a device clock that went backwards as a stale answer', () => {
    expect(isStale(1_000, 999)).toBe(true)
    expect(canRecordUse({ ...base, now: base.receivedAt - 1 })).toBe(false)
    expect(isStale(1_000, 1_000 + RESULT_FRESH_MS)).toBe(false)
  })

  it('labels every verdict, and an unknown one as «یافت نشد»', () => {
    expect(verdictText('VALID')).toMatchObject({ label: 'معتبر', tone: 'success' })
    expect(verdictText('EXPIRED')).toMatchObject({ label: 'منقضی شده', tone: 'error' })
    expect(verdictText('PENDING_APPROVAL').label).toBe('در انتظار تأیید')
    expect(verdictText('OUT_OF_SCOPE').label).toBe('یافت نشد')
    expect(verdictText(undefined).label).toBe('یافت نشد')
  })

  it('reads the approval policy and the awaiting-approval state as the server does', () => {
    expect(approvalPolicyOf('REQUIRED')).toBe('REQUIRED')
    expect(approvalPolicyOf('required')).toBeUndefined()
    expect(approvalPolicyOf(null)).toBeUndefined()
    expect(isAwaitingApproval({ serverStatus: 'SUBMITTED', approvalPolicy: 'REQUIRED' })).toBe(true)
    expect(isAwaitingApproval({ serverStatus: 'SUBMITTED', approvalPolicy: 'OPTIONAL' })).toBe(false)
    expect(isAwaitingApproval({ serverStatus: 'SUBMITTED' })).toBe(false)
    expect(isAwaitingApproval({ serverStatus: 'APPROVED', approvalPolicy: 'REQUIRED' })).toBe(false)
  })

  it('turns a profile\'s methods into scan readers and a typing switch', () => {
    expect(scanSourcesOf(['TYPED', 'QR', 'NFC', 'QR'])).toEqual({ sources: ['QR', 'NFC'], typed: true })
    expect(scanSourcesOf(['BARCODE'])).toEqual({ sources: ['BARCODE'], typed: false })
    expect(unionOfMethods([{ methods: ['TYPED'] }, { methods: ['QR', 'TYPED'] }])).toEqual(['TYPED', 'QR'])
  })

  it('mints a different idempotency key per press', () => {
    const a = newClientActionId()
    expect(a).toMatch(/^verify-use-/)
    expect(newClientActionId()).not.toBe(a)
    expect(a.length).toBeLessThanOrEqual(100)
  })
})

describe('stages recorded after a lookup (backend V75)', () => {
  const start = {
    label: 'شروع کار',
    available: true,
    once: true,
    closes: false,
    fields: [
      { key: 'f1', label: 'زمان شروع', type: 'datetime' as const, required: true },
      { key: 'f2', label: 'عکس محل', type: 'image' as const, required: true },
      { key: 'f3', label: 'وضعیت', type: 'select' as const, required: false, options: ['عادی'] },
      { key: 'f4', label: 'گاز', type: 'checkbox' as const, required: true }
    ]
  }

  it('starts a time at now and a photo field empty', () => {
    expect(initialStageDraft(start, 1000)).toEqual({ f1: { type: 'datetime', epochMs: 1000 }, f2: [] })
    expect(initialStageDraft(undefined, 1000)).toEqual({})
  })

  it('names required fields still empty, with an unticked yes/no counting as empty', () => {
    expect(missingStageFields(start, initialStageDraft(start, 1))).toEqual(['عکس محل', 'گاز'])
    expect(missingStageFields(start, { f1: { type: 'datetime', epochMs: 1 }, f2: [{ id: 'a', previewUrl: '' }], f4: false })).toEqual([])
  })

  it('sends photo ids, trimmed text, and leaves empty fields out', () => {
    const payload = stageValuesPayload(start, {
      f1: { type: 'datetime', epochMs: 5 },
      f2: [{ id: 'p1', previewUrl: 'blob:x' }],
      f3: '  ',
      f4: true
    })
    expect(payload).toEqual({ f1: { type: 'datetime', epochMs: 5 }, f2: ['p1'], f4: true })
  })

  it('words a closed filing', () => {
    expect(verdictText('CLOSED').label).toBe('بسته شده')
  })
})
