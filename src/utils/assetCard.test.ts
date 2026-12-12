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
  historyGrid,
  historyStart,
  needsAttention,
  offersMoreHistory,
  historyEndNote,
  readHistoryCollapsed,
  writeHistoryCollapsed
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
  it('lists every reading parameter of the form in its order, answered or not', () => {
    const rounds = [round(2, 20, { mode: 'AUTO', temp: '40' }), round(1, 10, { temp: '30' })]
    const fields = [{ key: 'temp', label: 'دما' }, { key: 'mode', label: 'حالت' }, { key: 'unused', label: 'x' }]
    expect(cardColumns(rounds, fields)).toEqual([
      { key: 'temp', label: 'دما' },
      { key: 'mode', label: 'حالت' },
      { key: 'unused', label: 'x' }
    ])
  })

  it('leaves out media, location, signature and line fields, which have no value to show', () => {
    const fields = [
      { key: 'temp', label: 'دما', dataType: 'number' },
      { key: 'photo', label: 'عکس', dataType: 'image' },
      { key: 'voice', label: 'صدا', dataType: 'audio' },
      { key: 'where', label: 'محل', dataType: 'location' },
      { key: 'sign', label: 'امضا', dataType: 'signature' },
      { key: 'parts', label: 'قطعات', dataType: 'lines' },
      { key: 'state', label: 'وضعیت', dataType: 'select' }
    ]
    expect(cardColumns([round(1, 10, { state: 'Hot Standby' })], fields).map(column => column.key))
      .toEqual(['temp', 'state'])
  })

  it('keeps a reading whose field the form no longer names, under its own key', () => {
    expect(cardColumns([round(1, 10, { old_key: '5', temp: '1' })], [{ key: 'temp', label: 'دما' }]))
      .toEqual([{ key: 'temp', label: 'دما' }, { key: 'old_key', label: 'old_key' }])
  })

  it('is empty only when there is no round to show', () => {
    expect(cardColumns(undefined, [{ key: 'temp' }])).toEqual([])
    expect(cardColumns([], [{ key: 'temp' }])).toEqual([])
    expect(cardColumns([round(1, 10)], [{ key: 'temp' }])).toEqual([{ key: 'temp', label: 'temp' }])
  })
})

describe('historyGrid', () => {
  const fields = [{ key: 'pressure', label: 'فشار' }, { key: 'amp', label: 'جریان' }, { key: 'temp', label: 'دما' }]

  it('puts every answered parameter on its own row, with one cell per round newest first', () => {
    const rounds = [
      { ...round(2, 20, { pressure: '5', amp: '42' }), maxSeverity: 'DANGER' as const, breachedFields: ['amp'] },
      round(1, 10, { pressure: '4', amp: '30', temp: '60' })
    ]
    expect(historyGrid(rounds, fields, undefined)).toEqual([
      { key: 'pressure', label: 'فشار', alarm: undefined, cells: [{ value: '5', breached: false }, { value: '4', breached: false }] },
      { key: 'amp', label: 'جریان', alarm: undefined, cells: [{ value: '42', breached: true }, { value: '30', breached: false }] },
      { key: 'temp', label: 'دما', alarm: undefined, cells: [{ value: '', breached: false }, { value: '60', breached: false }] }
    ])
  })

  it('marks a row with the worst live alarm on its parameter', () => {
    const card: AssetCard = {
      alarmLevel: 'DANGER',
      alarms: [
        { fieldKey: 'amp', severity: 'WARNING', restricted: false },
        { fieldKey: 'amp', severity: 'DANGER', restricted: true }
      ]
    } as AssetCard
    const rows = historyGrid([round(1, 10, { pressure: '4', amp: '30' })], fields, card)
    expect(rows.map(row => [row.key, row.alarm])).toEqual([['pressure', undefined], ['amp', 'DANGER'], ['temp', undefined]])
  })

  it('gives an unanswered parameter a row of blanks, its alarm mark included', () => {
    // The case of the field report: three rounds answered only the status, and the table showed
    // that one row; every other parameter of the pump was missing from the card.
    const card = { alarmLevel: 'WARNING', alarms: [{ fieldKey: 'temp', severity: 'WARNING' }] } as AssetCard
    const rounds = [round(3, 30, { pressure: '4' }), round(2, 20), round(1, 10)]
    const temp = historyGrid(rounds, fields, card).find(row => row.key === 'temp')
    expect(temp).toEqual({
      key: 'temp', label: 'دما', alarm: 'WARNING',
      cells: [{ value: '', breached: false }, { value: '', breached: false }, { value: '', breached: false }]
    })
    expect(historyGrid([], fields, card)).toEqual([])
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

  it('is not offered when the ceiling is no higher than what the card holds (V66)', () => {
    const two = [round(2, 2), round(1, 1)]
    expect(offersMoreHistory({ alarmLevel: 'NORMAL', recentRounds: two, historyMaxRounds: 2 })).toBe(false)
    expect(offersMoreHistory({ alarmLevel: 'NORMAL', recentRounds: two, historyMaxRounds: 10 })).toBe(true)
    expect(offersMoreHistory({ alarmLevel: 'NORMAL', historyMaxRounds: 0 })).toBe(false)
    // An older server sends no ceiling and pages to the first round.
    expect(offersMoreHistory({ alarmLevel: 'NORMAL', recentRounds: two })).toBe(true)
  })

  it('tells a ceiling apart from an asset with nothing older', () => {
    expect(historyEndNote(false, 0, false, 10)).toBeNull()
    expect(historyEndNote(true, 0, false, 10)).toBe('دور قدیمی‌تری ثبت نشده است.')
    expect(historyEndNote(true, 4, false, 10)).toBeNull()
    expect(historyEndNote(true, 7, true, 10)).toContain('۱۰ دور اخیر')
    expect(historyEndNote(true, 0, true, undefined)).toBe('دورهای قدیمی‌تر در گزارش‌های پنل است.')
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

describe('folding the history away', () => {
  const memory = () => {
    const values = new Map<string, string>()
    return {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => void values.set(key, value),
      removeItem: (key: string) => void values.delete(key)
    }
  }

  it('remembers the choice on this device and starts open', () => {
    const storage = memory()
    expect(readHistoryCollapsed(storage)).toBe(false)
    writeHistoryCollapsed(true, storage)
    expect(readHistoryCollapsed(storage)).toBe(true)
    writeHistoryCollapsed(false, storage)
    expect(readHistoryCollapsed(storage)).toBe(false)
  })

  it('reads unreadable storage as open and never throws on a write', () => {
    const broken = {
      getItem: () => { throw new Error('denied') },
      setItem: () => { throw new Error('quota') },
      removeItem: () => { throw new Error('denied') }
    }
    expect(readHistoryCollapsed(broken)).toBe(false)
    expect(() => writeHistoryCollapsed(true, broken)).not.toThrow()
    expect(readHistoryCollapsed(undefined)).toBe(false)
  })
})
