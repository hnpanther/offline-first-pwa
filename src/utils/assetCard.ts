/**
 * Pure rules behind the asset card (backend V57): labels, the columns of the recent-rounds table,
 * where «more history» starts, and how a fetched page joins what is already shown.
 *
 * Kept out of the component so the parts that are easy to get wrong — a column order that follows
 * the form rather than a JSON object, a page that repeats the rounds already on screen, a button
 * that offers a server call to an offline tablet — are tested without a browser.
 */
import type {
  AssetAlarmLevel,
  AssetCard,
  AssetCardAlarm,
  AssetCardNeed,
  AssetCardRound,
  AssetConditionState
} from '@/types'

export const ALARM_LEVEL_LABELS: Record<AssetAlarmLevel, string> = {
  NORMAL: 'عادی',
  WARNING: 'هشدار',
  DANGER: 'خطر'
}

const CRITICALITY_LABELS: Record<NonNullable<AssetCard['criticality']>, string> = {
  CRITICAL: 'حیاتی',
  IMPORTANT: 'مهم',
  NORMAL: 'عادی'
}

/** Persian label of a criticality; empty for an unclassified asset or an unknown value. */
export function criticalityLabel(value: AssetCard['criticality'] | string | undefined): string {
  // Own keys only: `in` would also find toString and friends on the prototype.
  return value && Object.prototype.hasOwnProperty.call(CRITICALITY_LABELS, value)
    ? CRITICALITY_LABELS[value as keyof typeof CRITICALITY_LABELS]
    : ''
}

const CONDITION_LABELS: Record<AssetConditionState, string> = {
  NORMAL: 'نرمال',
  MONITORING: 'تحت پایش',
  WARNING: 'هشدار',
  DANGER: 'خطر',
  CRITICAL: 'بحرانی',
  UNKNOWN: 'نامشخص'
}

/**
 * The condition worth showing, or undefined: NORMAL, an absent value (a server before V58) and
 * anything unexpected all show nothing, because a «نرمال» mark on every asset would be noise.
 */
export function shownCondition(card: AssetCard | undefined | null): AssetConditionState | undefined {
  const condition = card?.condition
  if (!condition || condition === 'NORMAL') return undefined
  return Object.prototype.hasOwnProperty.call(CONDITION_LABELS, condition) ? condition : undefined
}

export function conditionLabel(condition: AssetConditionState): string {
  return CONDITION_LABELS[condition]
}

const PRIORITY_LABELS: Record<NonNullable<AssetCardNeed['priority']>, string> = {
  LOW: 'کم',
  MEDIUM: 'متوسط',
  HIGH: 'زیاد'
}

/** «روانکاری — اولویت زیاد — در حال انجام», or «… — ثبت‌شده در واحد دیگر» for a restricted need. */
export function needSummary(need: AssetCardNeed): string {
  const parts = [need.typeLabel]
  if (need.priority && Object.prototype.hasOwnProperty.call(PRIORITY_LABELS, need.priority)) {
    parts.push(`اولویت ${PRIORITY_LABELS[need.priority]}`)
  }
  if (need.restricted) parts.push('ثبت‌شده در واحد دیگر')
  else if (need.state === 'IN_PROGRESS') parts.push('در حال انجام')
  else if (need.state === 'OPEN') parts.push('باز')
  return parts.join(' — ')
}

/** The worst level the card reports, defaulting to NORMAL for a card from an unexpected server. */
export function alarmLevelOf(card: AssetCard | undefined | null): AssetAlarmLevel {
  const level = card?.alarmLevel
  return level === 'DANGER' || level === 'WARNING' ? level : 'NORMAL'
}

/** Whether the asset deserves a mark on the round's asset list. */
export function needsAttention(card: AssetCard | undefined | null): boolean {
  return alarmLevelOf(card) !== 'NORMAL'
}

/** «باز» or «در حال پیگیری»; empty for a restricted alarm, which carries no state. */
export function alarmStateLabel(alarm: AssetCardAlarm): string {
  if (alarm.restricted) return ''
  if (alarm.state === 'ACKNOWLEDGED') return 'در حال پیگیری'
  if (alarm.state === 'OPEN') return 'باز'
  return ''
}

export interface CardColumn {
  key: string
  label: string
}

/**
 * Field types whose answer is not a value to glance at in a history table. The server never sends
 * them in a round's `values` (`ParameterSampleHistory.displayValues`), so a row for one would be
 * dashes forever.
 */
const NOT_A_READING = new Set(['image', 'audio', 'video', 'signature', 'location', 'lines'])

export interface CardField {
  key: string
  label?: string
  dataType?: string
}

/**
 * Every reading parameter of the form being filled, in its order and with its labels — answered
 * or not, so an unanswered parameter shows as a dash in each round instead of vanishing from the
 * table. Then any key a shown round answered that the form no longer names, under its own key:
 * a reading does not vanish from history because its field was renamed or retired.
 *
 * No round on the card means no table at all, so this is empty then.
 *
 * The order never comes from `values`: the server reads it from jsonb, which stores keys in its
 * own order, not the operator's.
 */
export function cardColumns(
  rounds: readonly AssetCardRound[] | undefined,
  fields: readonly CardField[]
): CardColumn[] {
  if (!rounds || rounds.length === 0) return []
  const answered = new Set<string>()
  for (const round of rounds) {
    for (const key of Object.keys(round.values ?? {})) answered.add(key)
  }
  const columns: CardColumn[] = []
  for (const field of fields) {
    const wasAnswered = answered.delete(field.key)
    if (wasAnswered || !NOT_A_READING.has(field.dataType ?? '')) {
      columns.push({ key: field.key, label: field.label || field.key })
    }
  }
  for (const key of answered) columns.push({ key, label: key })
  return columns
}

export interface HistoryCursor {
  beforeAt: number
  beforeSheetId: number
}

/**
 * Where «more history» starts: strictly older than the last round the card already shows, so the
 * first page never repeats them. No recent rounds on the card (the count was set to zero) starts
 * from the newest.
 */
export function historyStart(card: AssetCard | undefined | null): HistoryCursor | undefined {
  const rounds = card?.recentRounds
  if (!rounds || rounds.length === 0) return undefined
  const last = rounds[rounds.length - 1]
  return { beforeAt: last.acceptedAt, beforeSheetId: last.logSheetId }
}

/**
 * Whether to offer «more history» at all. An empty list means the server found no accepted round
 * before this one, so there is nothing older to fetch; an absent list means the administrator
 * turned the recent rounds off, and the history is still there to ask for.
 */
export function offersMoreHistory(card: AssetCard | undefined | null): boolean {
  if (!card) return false
  if (card.recentRounds !== undefined && card.recentRounds.length === 0) return false
  // V66: a ceiling no higher than what the card already holds leaves nothing to ask for.
  return card.historyMaxRounds === undefined || card.historyMaxRounds > (card.recentRounds?.length ?? 0)
}

/**
 * The sentence under the history once «more history» has nothing left to give: that nothing older
 * exists, or — when the server stopped at its ceiling — how far back the tablet may look and where
 * the rest is. `null` while there is more to fetch, or when older rounds were shown and the asset
 * simply has no more.
 */
export function historyEndNote(
  exhausted: boolean,
  olderShown: number,
  limitReached: boolean,
  maxRounds: number | undefined
): string | null {
  if (!exhausted) return null
  if (limitReached) {
    return maxRounds != null
      ? `سوابق تا ${maxRounds.toLocaleString('fa-IR')} دور اخیر نمایش داده می‌شود؛ دورهای قدیمی‌تر در گزارش‌های پنل است.`
      : 'دورهای قدیمی‌تر در گزارش‌های پنل است.'
  }
  return olderShown === 0 ? 'دور قدیمی‌تری ثبت نشده است.' : null
}

export type HistoryAvailability = 'ready' | 'offline' | 'unsynced'

/**
 * Whether the history call can be made now. `unsynced` is a round raised on this device that the
 * server has not yet given an id: there is no URL to ask.
 */
export function historyAvailability(
  serverId: number | string | undefined | null,
  serverReachable: boolean
): HistoryAvailability {
  if (serverId == null || serverId === '') return 'unsynced'
  return serverReachable ? 'ready' : 'offline'
}

/**
 * Joins a fetched page onto what is shown: newest first, one row per round. A repeated round
 * (a double tap, a retried request) keeps its first copy.
 */
export function appendHistory(
  shown: readonly AssetCardRound[],
  page: readonly AssetCardRound[]
): AssetCardRound[] {
  const seen = new Set(shown.map(round => round.logSheetId))
  const joined = [...shown]
  for (const round of page) {
    if (seen.has(round.logSheetId)) continue
    seen.add(round.logSheetId)
    joined.push(round)
  }
  return joined.sort((a, b) => b.acceptedAt - a.acceptedAt || b.logSheetId - a.logSheetId)
}

/**
 * The worst live alarm of each parameter, for a mark beside the field it concerns. A restricted
 * alarm counts too: the operator may not see another unit's details, but should still read that
 * parameter with care.
 */
export function alarmedFields(card: AssetCard | undefined | null): Record<string, 'WARNING' | 'DANGER'> {
  const marks: Record<string, 'WARNING' | 'DANGER'> = {}
  for (const alarm of card?.alarms ?? []) {
    if (!alarm.fieldKey) continue
    const severity = alarm.severity === 'DANGER' ? 'DANGER' : 'WARNING'
    if (marks[alarm.fieldKey] !== 'DANGER') marks[alarm.fieldKey] = severity
  }
  return marks
}

const HISTORY_COLLAPSED_KEY = 'assetCard.historyCollapsed'

/**
 * Whether the operator folded the history table away. One choice for every asset on this device:
 * someone who finds the table crowded on one pump finds it crowded on the next. Unreadable storage
 * (private mode, a quota error) means open, the default.
 */
export function readHistoryCollapsed(storage: Pick<Storage, 'getItem'> | undefined = globalThis.localStorage): boolean {
  try {
    return storage?.getItem(HISTORY_COLLAPSED_KEY) === '1'
  } catch {
    return false
  }
}

export function writeHistoryCollapsed(
  collapsed: boolean,
  storage: Pick<Storage, 'setItem' | 'removeItem'> | undefined = globalThis.localStorage
): void {
  try {
    if (collapsed) storage?.setItem(HISTORY_COLLAPSED_KEY, '1')
    else storage?.removeItem(HISTORY_COLLAPSED_KEY)
  } catch {
    // A preference that cannot be stored lasts until the card is closed; nothing else depends on it.
  }
}

/** Whether a reading of this round breached its band, for the table's emphasis. */
export function breached(round: AssetCardRound, key: string): boolean {
  return round.breachedFields?.includes(key) ?? false
}

export interface HistoryGridCell {
  value: string
  breached: boolean
}

export interface HistoryGridRow extends CardColumn {
  /** The worst live alarm on this parameter, if any, so the row carries the mark. */
  alarm?: 'WARNING' | 'DANGER'
  /** One cell per round, in the order of the rounds given (newest first). */
  cells: HistoryGridCell[]
}

/**
 * The history as one row per parameter and one column per round. The other way round — a row per
 * round, a column per parameter — showed only the first parameter on a handheld: the rest sat off
 * screen, and a red row looked empty because its breached reading was one of them. A form has
 * more parameters than a card has rounds, so parameters go down the page and rounds across it.
 *
 * Rows follow {@link cardColumns}: every reading parameter of the form, each round's blank shown
 * as a dash by the table.
 */
export function historyGrid(
  rounds: readonly AssetCardRound[],
  fields: readonly CardField[],
  card: AssetCard | undefined | null
): HistoryGridRow[] {
  const marks = alarmedFields(card)
  return cardColumns(rounds, fields).map(column => ({
    ...column,
    alarm: marks[column.key],
    cells: rounds.map(round => ({
      value: round.values?.[column.key] ?? '',
      breached: breached(round, column.key)
    }))
  }))
}
