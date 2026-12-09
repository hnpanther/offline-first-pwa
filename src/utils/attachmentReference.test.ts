import { describe, expect, it } from 'vitest'
import { replaceAttachmentReference } from '@/utils/attachmentReference'
import { attachmentIdsOf } from '@/services/storage/attachments'

const OLD = 'old-id'
const NEW = 'new-id'

/** Issue R-25: a re-minted id replaces the old one in every answer shape, and nothing else moves. */
describe('replacing one attachment id in an answer', () => {
  it('keeps the other ids and properties of a reference object', () => {
    const value = { type: 'attachment', ids: ['a', OLD, 'b'] }
    const result = replaceAttachmentReference(value, OLD, NEW)
    expect(result).toEqual({ replaced: true, value: { type: 'attachment', ids: ['a', NEW, 'b'] } })
    expect(value.ids).toEqual(['a', OLD, 'b'])
  })

  it('keeps a signature’s signer, time and hashes', () => {
    const signature = {
      type: 'signature', ids: [OLD], signedByUserId: 7, signedAt: 1_700_000_000_000,
      answersHash: 'abc', hashAlgo: 'SHA-256'
    }
    const result = replaceAttachmentReference(signature, OLD, NEW)
    expect(result.value).toEqual({ ...signature, ids: [NEW] })
  })

  it('changes only the captured cell of the captured row in a repeating group', () => {
    const rows = [
      { rowId: 'r1', photo: { type: 'attachment', ids: ['keep', OLD] }, note: 'نشتی', parameterKey: 'p' },
      { rowId: 'r2', photo: { type: 'attachment', ids: [OLD] }, note: 'دیگر' },
      { rowId: 'r3', note: 'بدون فایل' }
    ]
    const result = replaceAttachmentReference(rows, OLD, NEW, { lineRowId: 'r1', lineColumnKey: 'photo' })
    expect(result.replaced).toBe(true)
    const next = result.value as typeof rows
    expect(next[0]).toEqual({ ...rows[0], photo: { type: 'attachment', ids: ['keep', NEW] } })
    expect(next[1]).toBe(rows[1])
    expect(next[2]).toBe(rows[2])
    expect(attachmentIdsOf(next)).toEqual(['keep', NEW, OLD])
  })

  it('searches every reference cell when the file carries no row locator', () => {
    const rows = [{ rowId: 'r1', audio: { ids: [OLD] }, parameterValue: OLD }]
    const result = replaceAttachmentReference(rows, OLD, NEW)
    expect(result.value).toEqual([{ rowId: 'r1', audio: { ids: [NEW] }, parameterValue: OLD }])
  })

  it('replaces an id stored on the parameter reading and leaves the row metadata', () => {
    const rows = [{
      rowId: 'r1',
      parameterKey: 'photo',
      parameterLabel: OLD,
      parameterValue: { type: 'attachment', ids: [OLD] }
    }]
    const result = replaceAttachmentReference(rows, OLD, NEW, {
      lineRowId: 'r1',
      lineColumnKey: 'parameterValue'
    })
    expect(result.replaced).toBe(true)
    expect(result.value).toEqual([{
      rowId: 'r1',
      parameterKey: 'photo',
      parameterLabel: OLD,
      parameterValue: { type: 'attachment', ids: [NEW] }
    }])
  })

  it('reports nothing replaced when the located row or column does not name the file', () => {
    const rows = [{ rowId: 'r1', photo: { ids: [OLD] } }]
    expect(replaceAttachmentReference(rows, OLD, NEW, { lineRowId: 'r9' })).toEqual({ value: rows, replaced: false })
    expect(replaceAttachmentReference(rows, OLD, NEW, { lineColumnKey: 'video' }).replaced).toBe(false)
  })

  it('handles the legacy list and scalar shapes, comparing trimmed ids', () => {
    expect(replaceAttachmentReference(['a', ` ${OLD} `], OLD, NEW).value).toEqual(['a', NEW])
    expect(replaceAttachmentReference(OLD, OLD, NEW).value).toBe(NEW)
    expect(replaceAttachmentReference({ ids: OLD }, OLD, NEW).value).toEqual({ ids: NEW })
  })

  it('returns the same value when nothing names the id', () => {
    const value = { type: 'attachment', ids: ['a'] }
    expect(replaceAttachmentReference(value, OLD, NEW)).toEqual({ value, replaced: false })
    expect(replaceAttachmentReference(null, OLD, NEW)).toEqual({ value: null, replaced: false })
    expect(replaceAttachmentReference(42, OLD, NEW)).toEqual({ value: 42, replaced: false })
  })
})
