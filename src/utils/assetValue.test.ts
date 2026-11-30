import { describe, expect, it } from 'vitest'
import { assetDisplay, isAssetBlank } from '@/utils/assetValue'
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

  it('shows an awaiting answer as still needing identification', () => {
    expect(assetDisplay({
      label: 'پمپ',
      code: 'P-1',
      resolution: 'AWAITING_IDENTIFICATION'
    })).toContain('در انتظار شناسایی')
  })
})
