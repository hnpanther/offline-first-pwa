import { describe, expect, it } from 'vitest'
import { assetDisplay, assetHitForAnswer, isAssetBlank, matchScannedAsset } from '@/utils/assetValue'
import { isFieldValueBlank } from '@/utils/formDataValidation'

describe('asset answers', () => {
  it('treats a missing identity as blank and an unreadable shape as not blank', () => {
    expect(isAssetBlank(null)).toBe(true)
    expect(isAssetBlank({})).toBe(true)
    expect(isAssetBlank({ code: 'P-1' })).toBe(false)
    expect(isAssetBlank(true)).toBe(false)
    expect(isFieldValueBlank(true, 'asset')).toBe(false)
    expect(isFieldValueBlank(null, 'asset')).toBe(true)
  })

  it('keeps the chosen asset after the search list has gone', () => {
    const answer = { type: 'asset' as const, assetId: 2541, code: 'ASET-P-0101A', label: 'پمپ' }
    const kept = assetHitForAnswer(answer, [])
    expect(kept).toMatchObject({ assetId: 2541, code: 'ASET-P-0101A', label: 'پمپ' })
    expect(assetDisplay(kept)).toBe('پمپ · ASET-P-0101A')
    const listed = { assetId: 2541, code: 'ASET-P-0101A', label: 'پمپ از فهرست' }
    expect(assetHitForAnswer(answer, [listed])).toBe(listed)
    expect(assetHitForAnswer({ code: 'P-1' }, [])).toBeNull()
  })

  it('commits the equipment a tag or code names, and does not guess among several', () => {
    const pump = { assetId: 1, code: 'P-1', label: 'پمپ', tag: '04:AA:10' }
    const other = { assetId: 2, code: 'P-2', label: 'دیگر', tag: '04:BB:10' }
    expect(matchScannedAsset('04-aa-10', [pump, other])).toBe(pump)
    expect(matchScannedAsset('p-2', [pump, other])).toBe(other)
    expect(matchScannedAsset('04', [pump, other])).toBeNull()
    expect(matchScannedAsset('anything', [pump])).toBe(pump)
  })

  it('shows an awaiting answer as still needing identification', () => {
    expect(assetDisplay({
      label: 'پمپ',
      code: 'P-1',
      resolution: 'AWAITING_IDENTIFICATION'
    })).toContain('در انتظار شناسایی')
  })
})
