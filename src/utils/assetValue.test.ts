import { describe, expect, it } from 'vitest'
import { assetDisplay, assetHitForAnswer, isAssetBlank } from '@/utils/assetValue'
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

  it('shows an awaiting answer as still needing identification', () => {
    expect(assetDisplay({
      label: 'پمپ',
      code: 'P-1',
      resolution: 'AWAITING_IDENTIFICATION'
    })).toContain('در انتظار شناسایی')
  })
})
