import type { FieldDefinition } from '@/types/sync'
import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/services/storage/db'
import { MAX_DIRECTORY_PAGES, clearAssetDirectories, hasAssetDirectory, lineParameterCatalogues, parametersForAsset, pullAssetDirectories, searchAssetDirectory } from '@/services/forms/formAssetDirectory'

vi.mock('@/services/api', () => ({
  fetchAssetDirectoryPage: vi.fn(),
  fetchLineParameters: vi.fn()
}))

import { fetchAssetDirectoryPage, fetchLineParameters } from '@/services/api'

describe('asset directory cache', () => {
  beforeEach(async () => {
    await db.formAssetDirectory.clear()
    await db.formDefinitions.clear()
    vi.mocked(fetchAssetDirectoryPage).mockReset()
    vi.mocked(fetchLineParameters).mockReset()
  })

  it('downloads only an offline asset field and leaves lookup stores alone', async () => {
    await db.formDefinitions.put({
      id: '7',
      code: 'F',
      title: 'فرم',
      active: true,
      subjectUnitIds: [],
      fetchedAt: 1,
      requiredLookups: [],
      fields: [
        { id: '1', classId: '', key: 'who', label: 'who', dataType: 'lookup', order: 0, version: 1, required: false, deleted: false, synced: true, createdAt: 0, updatedAt: 0, validation: { capture: 'ONLINE', lookupList: 'people' } },
        { id: '2', classId: '', key: 'pump', label: 'pump', dataType: 'asset', order: 1, version: 1, required: false, deleted: false, synced: true, createdAt: 0, updatedAt: 0, validation: { capture: 'OFFLINE', assetCoverage: 'HIERARCHY' } },
        { id: '3', classId: '', key: 'online', label: 'online', dataType: 'asset', order: 2, version: 1, required: false, deleted: false, synced: true, createdAt: 0, updatedAt: 0, validation: { capture: 'ONLINE' } }
      ]
    })
    vi.mocked(fetchAssetDirectoryPage).mockResolvedValue({
      assets: [{ assetId: 9, code: 'P-1', label: 'پمپ', tag: '04:AA' }],
      definitions: {
        '9': [
          { key: 'pressure', label: 'فشار', dataType: 'number', unit: 'bar', warningMax: 10, dangerMax: 20 },
          { key: 'state', label: 'وضعیت', dataType: 'select', validation: { options: ['روشن', 'خاموش'], warningOptions: ['خاموش'] } }
        ]
      },
      nextAfterId: 9,
      hasMore: false
    })

    await pullAssetDirectories()

    expect(fetchAssetDirectoryPage).toHaveBeenCalledTimes(1)
    expect(fetchAssetDirectoryPage).toHaveBeenCalledWith('7', 'pump', 0, undefined)
    expect(await searchAssetDirectory('7', 'pump', 'پمپ')).toHaveLength(1)
    expect(await searchAssetDirectory('7', 'pump', '04:aa')).toHaveLength(1)
    expect(await parametersForAsset('7', 'pump', 9)).toEqual([
      expect.objectContaining({
        key: 'pressure',
        dataType: 'number',
        validation: { warning: { min: null, max: 10 }, danger: { min: null, max: 20 } }
      }),
      expect.objectContaining({
        key: 'state',
        dataType: 'select',
        validation: { options: ['روشن', 'خاموش'], warningOptions: ['خاموش'] }
      })
    ])
    expect(await db.lookupLists.count()).toBe(0)
  })

  it('publishes asset 3001, revalidates once, and retains the last complete revision on interruption', async () => {
    await db.formDefinitions.put({ id: '7', code: 'F', title: 'form', active: true, subjectUnitIds: [],
      requiredLookups: [], fetchedAt: 1, fields: [{ id: '2', classId: '', key: 'pump', label: 'pump',
        dataType: 'asset', order: 1, version: 1, required: false, deleted: false, synced: true,
        createdAt: 0, updatedAt: 0, validation: { capture: 'OFFLINE' } }] })
    expect(await hasAssetDirectory('7', 'pump')).toBe(false)
    const fetch = vi.mocked(fetchAssetDirectoryPage)
    fetch.mockImplementation(async (_id, _key, after) => {
      const end = Math.min(after + 100, 3001)
      return { revision: 'a', nextAfterId: end, hasMore: end < 3001,
        assets: Array.from({ length: end - after }, (_, index) => {
          const assetId = after + index + 1
          return { assetId, label: 'Pump ' + assetId, code: 'P' + assetId }
        }) }
    })
    await pullAssetDirectories()
    expect(await hasAssetDirectory('7', 'pump')).toBe(true)
    expect(fetch).toHaveBeenCalledTimes(31)
    expect(await searchAssetDirectory('7', 'pump', 'P3001')).toHaveLength(1)
    fetch.mockClear().mockResolvedValueOnce({ unchanged: true, revision: 'a', assets: [], hasMore: false, nextAfterId: 0 })
    await pullAssetDirectories()
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(fetch).toHaveBeenCalledWith('7', 'pump', 0, undefined, undefined, 'a')
    fetch.mockResolvedValueOnce({ revision: 'b', hasMore: true, nextAfterId: 1,
      assets: [{ assetId: 1, code: 'new', label: 'new' }] }).mockRejectedValueOnce(new Error('offline'))
    await pullAssetDirectories()
    expect(await searchAssetDirectory('7', 'pump', 'P3001')).toHaveLength(1)
    expect(await searchAssetDirectory('7', 'pump', 'new')).toHaveLength(0)
  })

  it('prefers the asset override over the class brief', async () => {
    await db.formAssetDirectory.put({
      id: '7:pump',
      formId: '7',
      fieldKey: 'pump',
      assets: [{ assetId: 2541, code: 'ASET-P-0101A', label: 'پمپ', classId: 4 }],
      definitions: {
        '4': [{ key: 'pressure', label: 'فشار', dataType: 'number', unit: 'bar', validation: { warning: { max: 10 } } }]
      },
      assetDefinitions: {
        '2541': [{ key: 'pressure', label: 'فشار', dataType: 'number', unit: 'bar', validation: { warning: { max: 27.7 } } }]
      },
      syncedAt: 1
    })
    const parameters = await parametersForAsset('7', 'pump', 2541)
    expect(parameters[0]?.validation).toEqual({ warning: { max: 27.7 } })
  })

  it('uses the live parameter list for the submit gate and keeps the directory when that list fails', async () => {
    await db.formAssetDirectory.put({
      id: '7:pump',
      formId: '7',
      fieldKey: 'pump',
      assets: [{ assetId: 2541, code: 'ASET-P-0101A', label: 'پمپ', classId: 4 }],
      definitions: {
        '4': [{ key: 'pressure', label: 'فشار', dataType: 'number', validation: { entryRange: { max: 10 } } }]
      },
      syncedAt: 1
    })
    const fields = [{
      key: 'readings',
      dataType: 'lines',
      validation: { lineKind: 'ASSET_PARAMETERS', assetFieldKey: 'pump' }
    }]
    const answers = { pump: { assetId: 2541 } }
    vi.mocked(fetchLineParameters).mockResolvedValueOnce([
      { key: 'pressure', label: 'فشار', dataType: 'number', validation: { entryRange: { max: 80 } } }
    ])
    const live = await lineParameterCatalogues('7', fields, answers)
    expect(live.readings?.pressure?.validation).toEqual({ entryRange: { max: 80 } })

    vi.mocked(fetchLineParameters).mockRejectedValueOnce(new Error('offline'))
    const stored = await lineParameterCatalogues('7', fields, answers)
    expect(stored.readings?.pressure?.validation).toEqual({ entryRange: { max: 10 } })
  })

  it('reads a class brief through the asset that belongs to that class', async () => {
    await db.formAssetDirectory.put({
      id: '7:pump',
      formId: '7',
      fieldKey: 'pump',
      assets: [{ assetId: 2541, code: 'ASET-P-0101A', label: 'پمپ', classId: 4 }],
      definitions: {
        '4': [{ key: 'pressure', label: 'فشار', dataType: 'number', unit: 'bar' }]
      },
      syncedAt: 1
    })
    expect(await parametersForAsset('7', 'pump', 2541)).toEqual([
      expect.objectContaining({ key: 'pressure', label: 'فشار' })
    ])
  })

  it('does not throw when the directory request fails', async () => {
    await db.formDefinitions.put({
      id: '7',
      code: 'F',
      title: 'فرم',
      active: true,
      subjectUnitIds: [],
      fetchedAt: 1,
      requiredLookups: [],
      fields: [
        { id: '2', classId: '', key: 'pump', label: 'pump', dataType: 'asset', order: 1, version: 1, required: false, deleted: false, synced: true, createdAt: 0, updatedAt: 0, validation: { capture: 'OFFLINE' } }
      ]
    })
    vi.mocked(fetchAssetDirectoryPage).mockRejectedValue(new Error('offline'))
    await expect(pullAssetDirectories()).resolves.toBeUndefined()
  })

  it('is cleared with the session cache', async () => {
    await db.formAssetDirectory.put({
      id: '7:pump', formId: '7', fieldKey: 'pump', assets: [], syncedAt: 1
    })
    await clearAssetDirectories()
    expect(await db.formAssetDirectory.count()).toBe(0)
  })
  function offlineAssetField(id: string, key: string): FieldDefinition {
    return { id, classId: '', key, label: key, dataType: 'asset', order: 1, version: 1, required: false, deleted: false, synced: true, createdAt: 0, updatedAt: 0, validation: { capture: 'OFFLINE' } }
  }

  it('folds Persian letters, joiners and digits the same way as every other search (issue P-13)', async () => {
    await db.formDefinitions.put({ id: '81', code: 'F', title: 'فرم', active: true, subjectUnitIds: [],
      fetchedAt: 1, requiredLookups: [], fields: [offlineAssetField('2', 'pump')] })
    vi.mocked(fetchAssetDirectoryPage).mockResolvedValue({
      revision: 'r1', nextAfterId: 2, hasMore: false,
      // Stored with an Arabic yeh and kaf, a ZWNJ and Persian digits, as an older system wrote them.
      assets: [
        { assetId: 1, code: 'P-۱۲', label: 'پمپ آب‌بندي كندانس', tag: '04:AA' },
        { assetId: 2, code: 'V-3', label: 'شیر', tag: null }
      ]
    })
    await pullAssetDirectories()

    expect((await searchAssetDirectory('81', 'pump', 'آببندی')).map(hit => hit.assetId)).toEqual([1])
    expect((await searchAssetDirectory('81', 'pump', 'کندانس')).map(hit => hit.assetId)).toEqual([1])
    expect((await searchAssetDirectory('81', 'pump', 'p-12')).map(hit => hit.assetId)).toEqual([1])
    expect(await searchAssetDirectory('81', 'pump', '')).toHaveLength(2)
    // A later download under a new revision replaces what the search sees.
    vi.mocked(fetchAssetDirectoryPage).mockResolvedValue({
      revision: 'r2', nextAfterId: 3, hasMore: false,
      assets: [{ assetId: 3, code: 'P-۱۲', label: 'جدید', tag: null }]
    })
    await pullAssetDirectories()
    expect((await searchAssetDirectory('81', 'pump', '12')).map(hit => hit.assetId)).toEqual([3])
  })

  it('keeps downloading the other fields when one field fails (issue P-13)', async () => {
    await db.formDefinitions.put({ id: '82', code: 'F', title: 'فرم', active: true, subjectUnitIds: [],
      fetchedAt: 1, requiredLookups: [], fields: [offlineAssetField('1', 'gone'), offlineAssetField('2', 'pump')] })
    await db.formAssetDirectory.put({ id: '82:gone', formId: '82', fieldKey: 'gone', assets: [{ assetId: 5, code: 'OLD', label: 'قدیمی' }], syncedAt: 1 })
    vi.mocked(fetchAssetDirectoryPage).mockImplementation(async (_form, key) => {
      if (key === 'gone') throw new Error('404')
      return { revision: 'r1', nextAfterId: 9, hasMore: false, assets: [{ assetId: 9, code: 'P-9', label: 'پمپ' }] }
    })

    await pullAssetDirectories()

    expect(await hasAssetDirectory('82', 'pump')).toBe(true)
    // The failing field keeps its last complete copy rather than being swept as stale.
    expect((await searchAssetDirectory('82', 'gone', '')).map(hit => hit.assetId)).toEqual([5])
  })

  it('stops a directory that never ends and keeps the previous copy (issue P-13)', async () => {
    await db.formDefinitions.put({ id: '83', code: 'F', title: 'فرم', active: true, subjectUnitIds: [],
      fetchedAt: 1, requiredLookups: [], fields: [offlineAssetField('2', 'pump')] })
    await db.formAssetDirectory.put({ id: '83:pump', formId: '83', fieldKey: 'pump', assets: [{ assetId: 1, code: 'P-1', label: 'پمپ' }], syncedAt: 1 })
    const fetch = vi.mocked(fetchAssetDirectoryPage)
    fetch.mockImplementation(async (_form, _key, after) => ({
      revision: 'endless', nextAfterId: after + 1, hasMore: true,
      assets: [{ assetId: after + 1, code: 'X' + after, label: 'x' }]
    }))

    await pullAssetDirectories()

    expect(fetch).toHaveBeenCalledTimes(MAX_DIRECTORY_PAGES)
    expect((await db.formAssetDirectory.get('83:pump'))?.assets.map(hit => hit.assetId)).toEqual([1])
  })
})
