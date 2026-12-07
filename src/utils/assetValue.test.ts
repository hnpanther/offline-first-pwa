import { describe, expect, it } from 'vitest'
import {
  PLANT_WIDE_MIN_LENGTH,
  assetDisplay,
  assetHitForAnswer,
  isAssetBlank,
  isPendingAsset,
  matchScannedAsset,
  offersPendingCode,
  pendingAssetAnswer,
  searchesWholePlant,
  termLength
} from '@/utils/assetValue'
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

describe('plant-wide asset fields (backend V56)', () => {
  const hits = [{ assetId: 4, code: 'P-104', label: 'pump', tag: 'NFC-104' }]

  it('reads the tick only from its one value', () => {
    expect(searchesWholePlant({ onlineAssetSearchScope: 'ALL_ACTIVE' })).toBe(true)
    expect(searchesWholePlant({})).toBe(false)
    expect(searchesWholePlant(undefined)).toBe(false)
    expect(searchesWholePlant({ onlineAssetSearchScope: 'PLANT' as 'ALL_ACTIVE' })).toBe(false)
  })

  it('counts a Persian letter as one character', () => {
    expect(termLength(' پ ')).toBe(1)
    expect(termLength('پم')).toBe(2)
    expect(PLANT_WIDE_MIN_LENGTH).toBe(2)
  })

  it('offers to keep a code only on a plant-wide offline field the server could not answer', () => {
    const base = { plantWide: true, onlineOnly: false, serverReachable: false, term: 'K-900', hits }
    expect(offersPendingCode(base)).toBe(true)
    expect(offersPendingCode({ ...base, plantWide: false })).toBe(false)
    expect(offersPendingCode({ ...base, onlineOnly: true })).toBe(false)
    expect(offersPendingCode({ ...base, serverReachable: true })).toBe(false)
    expect(offersPendingCode({ ...base, term: 'K' })).toBe(false)
  })

  it('does not offer a code the tablet already holds as a row', () => {
    const base = { plantWide: true, onlineOnly: false, serverReachable: false, hits }
    expect(offersPendingCode({ ...base, term: 'p-104' })).toBe(false)
    expect(offersPendingCode({ ...base, term: 'NFC 104' })).toBe(false)
    expect(offersPendingCode({ ...base, term: 'P-10' })).toBe(true)
  })

  it('keeps a typed value as a code and a scanned one as a tag, both waiting for the server', () => {
    expect(pendingAssetAnswer(' K-900 ', 'MANUAL')).toEqual({
      type: 'asset', rawCode: 'K-900', resolution: 'AWAITING_IDENTIFICATION', captureMethod: 'MANUAL'
    })
    expect(pendingAssetAnswer('NFC-77', 'SCAN')).toEqual({
      type: 'asset', rawTag: 'NFC-77', resolution: 'AWAITING_IDENTIFICATION', captureMethod: 'SCAN'
    })
    const kept = pendingAssetAnswer('K-900', 'MANUAL')
    expect(isPendingAsset(kept)).toBe(true)
    expect(isAssetBlank(kept)).toBe(false)
    expect(assetDisplay(kept)).toBe('K-900 · در انتظار شناسایی')
    expect(isPendingAsset({ type: 'asset', assetId: 4, code: 'P-104' })).toBe(false)
    expect(isPendingAsset(null)).toBe(false)
  })
})
