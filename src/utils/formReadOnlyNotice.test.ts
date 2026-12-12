import { describe, expect, it } from 'vitest'
import { formReadOnlyNotice } from './formReadOnlyNotice'

describe('formReadOnlyNotice — never «sent» before the server has it (issue S-05)', () => {
  it('says sent only once the server holds the filing', () => {
    expect(formReadOnlyNotice({ status: 'submitted', syncStatus: 'synced' })).toContain('ارسال شده')
  })

  it('says waiting to be sent for a final submit still on the device', () => {
    for (const syncStatus of ['pending', 'syncing'] as const) {
      const text = formReadOnlyNotice({ status: 'submitted', syncStatus })
      expect(text).toContain('در انتظار ارسال')
      expect(text).not.toContain('ارسال شده')
    }
  })

  it('a failed delivery says the answers are kept; a refused one leaves it to its own alert', () => {
    expect(formReadOnlyNotice({ status: 'submitted', syncStatus: 'failed' })).toContain('نگه داشته')
    expect(formReadOnlyNotice({ status: 'submitted', syncStatus: 'failed', lastSubmitOutcome: 'VALIDATION_ERROR' }))
      .toBeNull()
  })

  it('says nothing over a draft', () => {
    expect(formReadOnlyNotice({ status: 'draft', syncStatus: 'pending' })).toBeNull()
    expect(formReadOnlyNotice(null)).toBeNull()
  })
})
