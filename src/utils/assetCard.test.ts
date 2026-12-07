import { describe, expect, it } from 'vitest'
import {
  conditionLabel,
  needSummary,
  shownCondition,
  alarmedFields,
  alarmLevelOf,
  alarmStateLabel,
  appendHistory,
  breached,
  cardColumns,
  criticalityLabel,
  historyAvailability,
  historyStart,
  needsAttention,
  offersMoreHistory
} from '@/utils/assetCard'
import type { AssetCard, AssetCardRound } from '@/types'

const round = (logSheetId: number, acceptedAt: number, values?: Record<string, string>): AssetCardRound =>
  ({ logSheetId, acceptedAt, values })

describe('alarm level', () => {
  it('reads the worst level and treats anything unexpected as normal', () => {
    expect(alarmLevelOf({ alarmLevel: 'DANGER' })).toBe('DANGER')
    expect(alarmLevelOf({ alarmLevel: 'WARNING' })).toBe('WARNING')
    expect(alarmLevelOf(undefined)).toBe('NORMAL')
    expect(alarmLevelOf({ alarmLevel: 'SOMETHING' } as unknown as AssetCard)).toBe('NORMAL')
    expect(needsAttention({ alarmLevel: 'NORMAL' })).toBe(false)
    expect(needsAttention({ alarmLevel: 'WARNING' })).toBe(true)
  })

  it('labels criticality and an alarm state, and gives a restricted alarm no state', () => {
    expect(criticalityLabel('CRITICAL')).toBe('حیاتی')
    expect(criticalityLabel(undefined)).toBe('')
    expect(criticalityLabel('toString')).toBe('')
    expect(alarmStateLabel({ fieldKey: 't', restricted: false, state: 'ACKNOWLEDGED' })).toBe('در حال پیگیری')
    expect(alarmStateLabel({ fieldKey: 't', restricted: false, state: 'OPEN' })).toBe('باز')
    expect(alarmStateLabel({ fieldKey: 't', restricted: true, state: 'OPEN' })).toBe('')
  })
})

describe('condition and needs', () => {
  it('shows a condition only when it says something', () => {
    expect(shownCondition({ alarmLevel: 'NORMAL', condition: 'MONITORING' })).toBe('MONITORING')
    expect(shownCondition({ alarmLevel: 'NORMAL', condition: 'NORMAL' })).toBeUndefined()
    expect(shownCondition({ alarmLevel: 'NORMAL' })).toBeUndefined()
    expect(shownCondition({ alarmLevel: 'NORMAL', condition: 'toString' } as unknown as AssetCard)).toBeUndefined()
    expect(conditionLabel('CRITICAL')).toBe('بحرانی')
  })

  it('summarises a need, and a restricted one without its state', () => {
    expect(needSummary({ typeLabel: 'روانکاری', priority: 'HIGH', restricted: false, state: 'IN_PROGRESS' }))
      .toBe('روانکاری — اولویت زیاد — در حال انجام')
    expect(needSummary({ typeLabel: 'تعویض بیرینگ', priority: 'LOW', restricted: true, state: 'OPEN' }))
      .toBe('تعویض بیرینگ — اولویت کم — ثبت‌شده در واحد دیگر')
    expect(needSummary({ typeLabel: 'هم‌راستایی', restricted: false })).toBe('هم‌راستایی')
  })
})

describe('cardColumns', () => {
  it('follows the form, not the order the server read the answers in', () => {
    const rounds = [round(2, 20, { mode: 'AUTO', temp: '40' }), round(1, 10, { temp: '30' })]
    const fields = [{ key: 'temp', label: 'دما' }, { key: 'mode', label: 'حالت' }, { key: 'unused', label: 'x' }]
    expect(cardColumns(rounds, fields)).toEqual([
      { key: 'temp', label: 'دما' },
      { key: 'mode', label: 'حالت' }
    ])
  })

  it('keeps a reading whose field the form no longer names, under its own key', () => {
    expect(cardColumns([round(1, 10, { old_key: '5', temp: '1' })], [{ key: 'temp', label: 'دما' }]))
      .toEqual([{ key: 'temp', label: 'دما' }, { key: 'old_key', label: 'old_key' }])
  })

  it('is empty when nothing was answered', () => {
    expect(cardColumns(undefined, [{ key: 'temp' }])).toEqual([])
    expect(cardColumns([round(1, 10)], [{ key: 'temp' }])).toEqual([])
  })
})

describe('more history', () => {
  it('starts strictly older than the last round the card shows', () => {
    const card: AssetCard = { alarmLevel: 'NORMAL', recentRounds: [round(9, 300), round(4, 200)] }
    expect(historyStart(card)).toEqual({ beforeAt: 200, beforeSheetId: 4 })
    expect(historyStart({ alarmLevel: 'NORMAL' })).toBeUndefined()
    expect(historyStart(undefined)).toBeUndefined()
  })

  it('is offered when rounds are shown or turned off, never when the asset has none', () => {
    expect(offersMoreHistory({ alarmLevel: 'NORMAL', recentRounds: [round(1, 1)] })).toBe(true)
    expect(offersMoreHistory({ alarmLevel: 'NORMAL' })).toBe(true)
    expect(offersMoreHistory({ alarmLevel: 'NORMAL', recentRounds: [] })).toBe(false)
    expect(offersMoreHistory(undefined)).toBe(false)
  })

  it('says why it cannot ask instead of asking', () => {
    expect(historyAvailability(12, true)).toBe('ready')
    expect(historyAvailability(12, false)).toBe('offline')
    expect(historyAvailability(undefined, true)).toBe('unsynced')
    expect(historyAvailability('', true)).toBe('unsynced')
  })

  it('joins a page newest first, one row per round, the first copy winning', () => {
    const shown = [round(9, 300, { t: 'shown' }), round(4, 200)]
    const page = [round(4, 200, { t: 'again' }), round(2, 100), round(3, 100)]
    const joined = appendHistory(shown, page)
    expect(joined.map(r => r.logSheetId)).toEqual([9, 4, 3, 2])
    expect(joined[1].values).toBeUndefined()
    expect(shown).toHaveLength(2)
  })

  it('marks each alarmed parameter with its worst severity, restricted ones included', () => {
    expect(alarmedFields({
      alarmLevel: 'DANGER',
      alarms: [
        { fieldKey: 'temp', severity: 'WARNING', restricted: false },
        { fieldKey: 'temp', severity: 'DANGER', restricted: true },
        { fieldKey: 'amp', severity: 'WARNING', restricted: false },
        { fieldKey: '', severity: 'DANGER', restricted: false }
      ]
    })).toEqual({ temp: 'DANGER', amp: 'WARNING' })
    expect(alarmedFields(undefined)).toEqual({})
  })

  it('marks a breached reading only', () => {
    const r: AssetCardRound = { logSheetId: 1, acceptedAt: 1, breachedFields: ['temp'] }
    expect(breached(r, 'temp')).toBe(true)
    expect(breached(r, 'mode')).toBe(false)
    expect(breached(round(1, 1), 'temp')).toBe(false)
  })
})
