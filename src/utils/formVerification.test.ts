import { describe, expect, it } from 'vitest'
import {
  formFilingGate,
  initialStageDraft,
  missingStageFields,
  refusedStageNumbers,
  stageNumberHint,
  stageValuesPayload,
  RESULT_FRESH_MS,
  approvalPolicyOf,
  canRecordUse,
  isAwaitingApproval,
  isStale,
  newClientActionId,
  scanSourcesOf,
  stageAssetHint,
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

  it('refuses an impossible number, marks a dangerous one and never blocks it', () => {
    const validation = { entryRange: { min: 0, max: 100 }, warning: { max: 5 }, danger: { max: 10 } }
    const gas = {
      label: 'تست گاز', available: true, once: false, closes: false,
      fields: [{ key: 'f1', label: 'LEL', type: 'number' as const, required: true, validation }]
    }
    expect(stageNumberHint({ validation }, '')).toMatchObject({ tone: 'hint', text: expect.stringContaining('0–100') })
    expect(stageNumberHint({ validation }, '')?.text).toContain('خطر')
    expect(stageNumberHint({ validation }, '۲')?.tone).toBe('hint')
    expect(stageNumberHint({ validation }, '۷')?.tone).toBe('warning')
    expect(stageNumberHint({ validation }, '25')?.text).toContain('خارج از حد مجاز')
    expect(refusedStageNumbers(gas, { f1: '25' })).toEqual([])
    expect(refusedStageNumbers(gas, { f1: '101' })).toEqual(['LEL'])
    expect(refusedStageNumbers(gas, { f1: '' })).toEqual([])
    expect(stageValuesPayload(gas, { f1: ' ۷٫۵ ' })).toEqual({ f1: '7.5' })
    expect(stageNumberHint({}, '101')).toBeNull()
  })

  it('words a closed filing', () => {
    expect(verdictText('CLOSED').label).toBe('بسته شده')
  })
})

describe('where a form is filed (backend V76)', () => {
  it('a panel-only form starts nothing here, whatever the connection', () => {
    expect(formFilingGate({ tabletFiling: false }, true)).toMatchObject({ panelOnly: true, mayStart: false, mayFinalSubmit: true })
    expect(formFilingGate({ tabletFiling: false }, false)).toMatchObject({ mayStart: false, mayFinalSubmit: false })
  })

  it('a lookup form starts and submits only online, and says why', () => {
    expect(formFilingGate({ onlineOnly: true }, true)).toMatchObject({ mayStart: true, mayFinalSubmit: true, reason: null })
    const offline = formFilingGate({ onlineOnly: true }, false)
    expect(offline).toMatchObject({ mayStart: false, mayFinalSubmit: false })
    expect(offline.reason).toContain('پیش‌نویس روی دستگاه ذخیره می‌ماند')
  })

  it('an ordinary form, or a catalogue from an older server, is unchanged', () => {
    expect(formFilingGate({}, false)).toMatchObject({ mayStart: true, mayFinalSubmit: true, reason: null })
    expect(formFilingGate(null, false).mayStart).toBe(true)
  })
})

describe('stage fields of the form\'s own types (2026-12-20)', () => {
  const stage = {
    label: 'شروع کار', available: true, once: true, closes: false,
    fields: [
      { key: 'f1', label: 'پرسنل', type: 'lookupmulti' as const, required: true, list: 'crew' },
      { key: 'f2', label: 'تجهیز', type: 'asset' as const, required: false },
      { key: 'f3', label: 'امضا', type: 'signature' as const, required: true },
      { key: 'f4', label: 'فیلم', type: 'video' as const, required: false }
    ]
  }

  it('starts empty and names what is missing', () => {
    const draft = initialStageDraft(stage, 0)
    expect(missingStageFields(stage, draft)).toEqual(['پرسنل', 'امضا'])
  })

  it('sends codes and ids, never a label', () => {
    const draft = {
      f1: [{ code: 'P-1', label: 'علی' }, { code: 'P-2', label: 'سارا' }],
      f2: { assetId: 42, code: 'PMP-1', label: 'پمپ' },
      f3: [{ id: 'sig-1', previewUrl: 'blob:x' }],
      f4: []
    }
    expect(missingStageFields(stage, draft)).toEqual([])
    expect(stageValuesPayload(stage, draft)).toEqual({ f1: ['P-1', 'P-2'], f2: { assetId: 42 }, f3: ['sig-1'] })
  })
})

describe('stageAssetHint', () => {
  it('names the whole plant unless the field is limited to the issuing unit', () => {
    expect(stageAssetHint({})).toContain('کل کارخانه')
    expect(stageAssetHint({ unitAssetsOnly: true })).toContain('واحد صادرکنندهٔ فرم')
  })
})
