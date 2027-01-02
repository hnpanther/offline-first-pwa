import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AssetCardPanel, type AssetCardInForm } from '@/components/logsheet/AssetCardPanel'
import { FormAssetCardSlot } from '@/components/forms/FormAssetCardSlot'
import { fetchFormAssetCard, fetchFormAssetHistory } from '@/services/api'
import { apiClient } from '@/services/api/client'
import { assetCardFieldKeys, cardAssetId, cardFailure } from './formAssetCard'
import type { AssetCard } from '@/types'
import type { FieldDefinition } from '@/types/sync'

const field = (key: string, dataType: string, validation: Record<string, unknown> = {}) =>
  ({ key, label: key, dataType, validation }) as unknown as FieldDefinition

const card: AssetCard = {
  alarmLevel: 'NORMAL',
  recentRounds: [{ logSheetId: 4, acceptedAt: 1_700_000_000_000, values: { p: '5.2' } }]
}

const panel = (form: Partial<AssetCardInForm>, given: AssetCard = card) => renderToStaticMarkup(createElement(AssetCardPanel, {
  card: given, fields: [{ key: 'p', label: 'فشار' }], assetId: '5',
  form: { showsState: true, showsHistory: true, loadHistory: () => Promise.reject(new Error('unused')), ...form }
}))

afterEach(() => vi.restoreAllMocks())

describe('the card under a form equipment field', () => {
  it('belongs to equipment fields whose author asked for it', () => {
    expect([...assetCardFieldKeys([
      field('a', 'asset', { showAssetState: true }), field('b', 'asset', { showAssetHistory: true }),
      field('c', 'asset'), field('d', 'text', { showAssetState: true })
    ])]).toEqual(['a', 'b'])
    expect(assetCardFieldKeys(undefined).size).toBe(0)
  })

  it('is asked for by the identified equipment only', () => {
    expect(cardAssetId({ type: 'asset', assetId: 5, code: 'P-1' })).toBe('5')
    expect(cardAssetId({ type: 'asset', rawCode: 'X', resolution: 'AWAITING_IDENTIFICATION' })).toBeNull()
    expect(cardAssetId(null)).toBeNull()
  })

  it('says nothing when the server does not show it, and offers a second try otherwise', () => {
    expect(cardFailure(403)).toBe('hidden')
    expect(cardFailure(404)).toBe('hidden')
    expect(cardFailure(503)).toBe('failed')
    expect(cardFailure(undefined)).toBe('failed')
  })

  it('shows the history without claiming there is no open alarm when the state is not shown', () => {
    const html = panel({ showsState: false })
    expect(html).toContain('5.2')
    expect(html).not.toContain('بدون هشدار باز')
  })

  it('shows the state without any word about history when the history is not shown', () => {
    const html = panel({ showsHistory: false }, { alarmLevel: 'DANGER' })
    expect(html).toContain('هشدار باز')
    expect(html).not.toContain('سوابق')
  })

  it('never speaks of a round there is none of', () => {
    expect(panel({}, { alarmLevel: 'NORMAL', recentRounds: [] })).not.toContain('این لاگ‌شیت')
  })

  it('draws nothing before equipment is chosen', () => {
    expect(renderToStaticMarkup(createElement(FormAssetCardSlot, { formId: '7', fieldKey: 'pump', value: null }))).toBe('')
  })

  it('asks the form field for the card and its older records', async () => {
    const get = vi.spyOn(apiClient, 'get').mockResolvedValue({} as never)
    await fetchFormAssetCard('7', 'pump', '5')
    await fetchFormAssetHistory('7', 'pump', '5', { beforeAt: 9, beforeFilingId: 3 }, 'ALL')
    expect(get.mock.calls.map(call => call[0])).toEqual([
      '/api/forms/7/fields/pump/assets/5/card',
      '/api/forms/7/fields/pump/assets/5/history?beforeAt=9&beforeFilingId=3&source=ALL'
    ])
  })
})
