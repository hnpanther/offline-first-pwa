import { describe, expect, it } from 'vitest'
import { formSchemaEvidence, mapFormFieldSnapshot } from '@/services/forms/mapFormFields'
import type { FieldDefinition } from '@/types/sync'

describe('field help text', () => {
  it('copies a hint and leaves it off a definition that has none', () => {
    const hinted = mapFormFieldSnapshot({
      key: 'pressure',
      label: 'فشار',
      dataType: 'number',
      helpText: 'روی گیج\nبعد از شیر'
    })
    expect(hinted.helpText).toBe('روی گیج\nبعد از شیر')

    const bare = mapFormFieldSnapshot({ key: 'note', label: 'یادداشت', dataType: 'text' })
    expect(bare.helpText).toBeUndefined()
  })

  it('omits an absent hint from legacy evidence and keeps one that was stored', () => {
    const bare: FieldDefinition = {
      id: '1', classId: '', key: 'note', label: 'یادداشت', dataType: 'text',
      required: false, order: 0, version: 1, deleted: false, synced: true, createdAt: 0, updatedAt: 0
    }
    const hinted: FieldDefinition = { ...bare, id: '2', key: 'pressure', helpText: '<b>متن</b>' }
    const without = formSchemaEvidence({ fieldDefinitionsSnapshot: [bare] })
    const withHint = formSchemaEvidence({ fieldDefinitionsSnapshot: [hinted] })
    expect(JSON.stringify(without)).not.toContain('helpText')
    expect(JSON.stringify(withHint)).toContain('<b>متن</b>')
  })
})
