import { describe, expect, it } from 'vitest'
import { toBatchPayload, shouldMarkDraftRevokedForMissingInbox } from '@/services/sync/logSheetSync'
import type { LogSheet } from '@/types'
import { SYNC_OUTCOME_MESSAGES } from '@/utils/logSheetStatus'

describe('toBatchPayload', () => {
  it('includes entry createdAt and updatedAt in batch payload', () => {
    const sheet: LogSheet = {
      id: 'local-1',
      localId: 'local-1',
      serverId: '99',
      templateId: '5',
      templateName: 'Daily',
      scopeSummary: 'loc:1',
      status: 'submitted',
      syncStatus: 'pending',
      clientActionId: 'action-1',
      completedAt: 1_700_000_200_000,
      createdAt: 1_700_000_000_000,
      updatedAt: 1_700_000_200_000,
      entries: [
        {
          assetId: '42',
          assetName: 'Pump',
          subFunctionCode: 'SF',
          subFunctionTag: 'T',
          classId: '7',
          formData: { temp: 22 },
          createdAt: 1_700_000_000_000,
          updatedAt: 1_700_000_100_000
        }
      ]
    }

    const payload = toBatchPayload(sheet)

    expect(payload.entries).toHaveLength(1)
    expect(payload.entries?.[0].createdAt).toBe(1_700_000_000_000)
    expect(payload.entries?.[0].updatedAt).toBe(1_700_000_100_000)
  })

  it('does not upload the previous reading the server sent for display', () => {
    const sheet: LogSheet = {
      id: 'local-prev',
      localId: 'local-prev',
      serverId: '99',
      templateId: '5',
      templateName: 'Daily',
      scopeSummary: 'loc:1',
      status: 'submitted',
      syncStatus: 'pending',
      clientActionId: 'action-prev',
      completedAt: 1_700_000_200_000,
      createdAt: 1_700_000_000_000,
      updatedAt: 1_700_000_200_000,
      entries: [
        {
          assetId: '42',
          assetName: 'Pump',
          subFunctionCode: 'SF',
          subFunctionTag: 'T',
          classId: '7',
          formData: { temp: 22 },
          previousReadings: { temp: '18 · 1404/09/01 07:00' },
          assetCard: { alarmLevel: 'DANGER', recentRounds: [] }
        }
      ]
    }

    const payload = toBatchPayload(sheet)
    expect(payload.entries?.[0]).not.toHaveProperty('previousReadings')
    expect(payload.entries?.[0]).not.toHaveProperty('assetCard')
  })

  it('omits entry timestamps when not set locally', () => {
    const sheet: LogSheet = {
      id: 'local-2',
      localId: 'local-2',
      serverId: '100',
      templateId: '5',
      templateName: 'Daily',
      scopeSummary: 'loc:1',
      status: 'submitted',
      syncStatus: 'pending',
      clientActionId: 'action-2',
      completedAt: 1_700_000_200_000,
      createdAt: 1_700_000_000_000,
      updatedAt: 1_700_000_200_000,
      entries: [
        {
          assetId: '42',
          assetName: 'Pump',
          subFunctionCode: 'SF',
          subFunctionTag: 'T',
          classId: '7',
          formData: {}
        }
      ]
    }

    const payload = toBatchPayload(sheet)

    expect(payload.entries?.[0].createdAt).toBeUndefined()
    expect(payload.entries?.[0].updatedAt).toBeUndefined()
  })

  it('maps filledVia="manual" to manualEntry=true', () => {
    const sheet: LogSheet = {
      id: 'local-3',
      localId: 'local-3',
      serverId: '101',
      templateId: '5',
      templateName: 'Daily',
      scopeSummary: 'loc:1',
      status: 'submitted',
      syncStatus: 'pending',
      clientActionId: 'action-3',
      completedAt: 1_700_000_200_000,
      createdAt: 1_700_000_000_000,
      updatedAt: 1_700_000_200_000,
      entries: [
        {
          assetId: '42',
          assetName: 'Pump',
          subFunctionCode: 'SF',
          subFunctionTag: 'T',
          classId: '7',
          formData: { temp: 22 },
          filledVia: 'manual'
        }
      ]
    }

    const payload = toBatchPayload(sheet)

    expect(payload.entries?.[0].manualEntry).toBe(true)
  })

  it('maps filledVia="nfc" to manualEntry=false', () => {
    const sheet: LogSheet = {
      id: 'local-4',
      localId: 'local-4',
      serverId: '102',
      templateId: '5',
      templateName: 'Daily',
      scopeSummary: 'loc:1',
      status: 'submitted',
      syncStatus: 'pending',
      clientActionId: 'action-4',
      completedAt: 1_700_000_200_000,
      createdAt: 1_700_000_000_000,
      updatedAt: 1_700_000_200_000,
      entries: [
        {
          assetId: '42',
          assetName: 'Pump',
          subFunctionCode: 'SF',
          subFunctionTag: 'T',
          classId: '7',
          formData: { temp: 22 },
          filledVia: 'nfc'
        }
      ]
    }

    const payload = toBatchPayload(sheet)

    expect(payload.entries?.[0].manualEntry).toBe(false)
  })

  it('omits manualEntry when filledVia was never set (legacy/untouched entries)', () => {
    const sheet: LogSheet = {
      id: 'local-5',
      localId: 'local-5',
      serverId: '103',
      templateId: '5',
      templateName: 'Daily',
      scopeSummary: 'loc:1',
      status: 'submitted',
      syncStatus: 'pending',
      clientActionId: 'action-5',
      completedAt: 1_700_000_200_000,
      createdAt: 1_700_000_000_000,
      updatedAt: 1_700_000_200_000,
      entries: [
        {
          assetId: '42',
          assetName: 'Pump',
          subFunctionCode: 'SF',
          subFunctionTag: 'T',
          classId: '7',
          formData: { temp: 22 }
        }
      ]
    }

    const payload = toBatchPayload(sheet)

    expect(payload.entries?.[0].manualEntry).toBeUndefined()
  })
})

describe('shouldMarkDraftRevokedForMissingInbox', () => {
  const assigned = new Set(['10'])

  it('does not revoke submitted pending sheets missing from inbox', () => {
    expect(
      shouldMarkDraftRevokedForMissingInbox(
        {
          serverId: '20',
          status: 'submitted',
          syncStatus: 'pending',
          serverStatus: 'IN_PROGRESS'
        },
        assigned
      )
    ).toBe(false)
  })

  it('revokes open drafts missing from inbox', () => {
    expect(
      shouldMarkDraftRevokedForMissingInbox(
        {
          serverId: '20',
          status: 'draft',
          syncStatus: 'pending',
          serverStatus: 'IN_PROGRESS'
        },
        assigned
      )
    ).toBe(true)
  })

  it('keeps drafts that are still assigned', () => {
    expect(
      shouldMarkDraftRevokedForMissingInbox(
        {
          serverId: '10',
          status: 'draft',
          syncStatus: 'pending',
          serverStatus: 'ASSIGNED'
        },
        assigned
      )
    ).toBe(false)
  })

  it('ignores expired drafts', () => {
    expect(
      shouldMarkDraftRevokedForMissingInbox(
        {
          serverId: '20',
          status: 'draft',
          syncStatus: 'failed',
          serverStatus: 'EXPIRED',
          syncError: SYNC_OUTCOME_MESSAGES.EXPIRED
        },
        assigned
      )
    ).toBe(false)
  })

  it('does not overwrite a draft the client already knows was cancelled with a REVOKED flag', () => {
    // Once serverStatus is already CANCELLED (learned via a direct bundle fetch or a
    // batch-submit outcome), this must never fire and clobber it with the wrong reason.
    expect(
      shouldMarkDraftRevokedForMissingInbox(
        {
          serverId: '20',
          status: 'draft',
          syncStatus: 'failed',
          serverStatus: 'CANCELLED',
          syncError: SYNC_OUTCOME_MESSAGES.CANCELLED
        },
        assigned
      )
    ).toBe(false)
  })
})
