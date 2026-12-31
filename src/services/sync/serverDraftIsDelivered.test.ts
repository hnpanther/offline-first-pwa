import { describe, expect, it } from 'vitest'
import { mergeServerForm } from '@/services/forms/mergeServerForm'
import { holdsUndeliveredAnswers } from '@/services/sync/undelivered'
import type { FormSubmissionDto } from '@/services/api'

const dto = {
  id: 9, localId: 'k', formDefinitionId: 1, reporterUnitId: 1, subjectUnitId: 1, status: 'DRAFT', reportedByUserId: 2,
  formData: { note: 'x' }, fieldDefinitionsSnapshot: [], updatedAt: 5, createdAt: 5
} as unknown as FormSubmissionDto

/** Issue S-53: a draft filled on one tablet and read on another is not that other tablet's unsent work. */
describe('a draft that came from the server', () => {
  const pulled = mergeServerForm(dto, undefined)!

  it('is not unsent work', () => {
    expect(holdsUndeliveredAnswers(pulled)).toBe(false)
  })

  it('is not, either, in a row an older build stored', () => {
    expect(holdsUndeliveredAnswers({ ...pulled, draftSyncStatus: undefined })).toBe(false)
  })

  it('is once it is edited here, refused, or a refused filing under correction', () => {
    expect(holdsUndeliveredAnswers({ ...pulled, draftSyncStatus: 'pending', locallyEditedAt: 6 })).toBe(true)
    expect(holdsUndeliveredAnswers({ ...pulled, draftSyncStatus: undefined, locallyEditedAt: 6 })).toBe(true)
    expect(holdsUndeliveredAnswers({ ...pulled, draftSyncStatus: 'failed' })).toBe(true)
    expect(holdsUndeliveredAnswers({ ...pulled, draftSyncStatus: undefined, syncStatus: 'pending' })).toBe(true)
    expect(holdsUndeliveredAnswers({ ...pulled, serverId: undefined })).toBe(true)
  })
})
