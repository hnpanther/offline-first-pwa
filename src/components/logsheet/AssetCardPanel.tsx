import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  ToggleButton,
  ToggleButtonGroup,
  Typography
} from '@mui/material'
import WarningAmberIcon from '@mui/icons-material/WarningAmber'
import CheckCircleOutlineIcon from '@mui/icons-material/CheckCircleOutline'
import ShieldOutlinedIcon from '@mui/icons-material/ShieldOutlined'
import HistoryIcon from '@mui/icons-material/History'
import MonitorHeartOutlinedIcon from '@mui/icons-material/MonitorHeartOutlined'
import BuildOutlinedIcon from '@mui/icons-material/BuildOutlined'
import ExpandLessIcon from '@mui/icons-material/ExpandLess'
import ExpandMoreIcon from '@mui/icons-material/ExpandMore'
import { useAppStore } from '@/store'
import { fetchAssetHistory, type AssetHistoryPage } from '@/services/api'
import { ApiError } from '@/services/api/client'
import { canReachServer } from '@/utils/connectivity'
import { formatJalaliDate, formatJalaliDateTime, formatTimeOfDay } from '@/utils/formatDate'
import {
  ALARM_LEVEL_LABELS,
  HISTORY_SOURCE_LABELS,
  alarmLevelOf,
  alarmStateLabel,
  appendOccasions,
  cardOccasions,
  conditionLabel,
  criticalityLabel,
  historyAvailability,
  historyEndNote,
  historyGrid,
  historyStart,
  needSummary,
  occasionKey,
  occasionsOf,
  offersMoreHistory,
  readHistoryCollapsed,
  readHistorySource,
  shownCondition,
  writeHistoryCollapsed,
  writeHistorySource,
  type CardField,
  type HistoryCursor,
  type HistoryOccasion,
  type HistorySource
} from '@/utils/assetCard'
import type { AssetCard } from '@/types'

const CHIP_SX = { fontSize: '0.65rem', height: 18 } as const

const SEVERITY_DOT: Record<string, string> = { DANGER: 'error.main', WARNING: 'warning.main' }

/**
 * The parameter column stays in view while older rounds scroll past it. Its width is capped and
 * a long name wraps: a sticky column as wide as the box (a nowrap «DE- Mechanical
 * Seal-TEMPERETURE» on a phone) covers every value that scrolls under it, so the history looked
 * like a list of names that would not scroll.
 */
const STICKY_CELL_SX = {
  position: 'sticky',
  insetInlineStart: 0,
  zIndex: 1,
  bgcolor: 'background.paper',
  borderInlineEnd: 1,
  borderInlineEndColor: 'divider',
  minWidth: 88,
  maxWidth: 136,
  whiteSpace: 'normal',
  overflowWrap: 'anywhere',
  fontSize: '0.75rem',
  lineHeight: 1.35,
  fontWeight: 600
} as const

/** Sideways scroll inside a dialog on a touch screen: bounded, and the gesture stays here. */
const HISTORY_SCROLL_SX = {
  overflowX: 'auto',
  maxWidth: '100%',
  minWidth: 0,
  touchAction: 'pan-x pan-y',
  overscrollBehaviorX: 'contain',
  WebkitOverflowScrolling: 'touch'
} as const

/**
 * The worst live alarm on an asset, as a small chip for the round's asset list. Nothing for an
 * asset with no open alarm or a bundle from a server older than V57: a green mark on every row
 * would only teach the eye to skip the column.
 */
export function AssetAlarmChip({ card }: { card?: AssetCard }) {
  const level = alarmLevelOf(card)
  const condition = shownCondition(card)
  return (
    <>
      {level !== 'NORMAL' && (
        <Chip
          data-alarm-level={level}
          icon={<WarningAmberIcon sx={{ fontSize: 12 }} />}
          label={ALARM_LEVEL_LABELS[level]}
          size="small"
          color={level === 'DANGER' ? 'error' : 'warning'}
          sx={CHIP_SX}
        />
      )}
      {condition && (
        <Chip
          data-condition={condition}
          icon={<MonitorHeartOutlinedIcon sx={{ fontSize: 12 }} />}
          label={conditionLabel(condition)}
          size="small"
          variant="outlined"
          color={condition === 'DANGER' || condition === 'CRITICAL' ? 'error' : condition === 'WARNING' ? 'warning' : 'info'}
          sx={CHIP_SX}
        />
      )}
    </>
  )
}

interface AssetCardPanelProps {
  card?: AssetCard
  /** The round's fields, to order and label the history rows as the form does. */
  fields: readonly CardField[]
  /** Absent for a round raised on this device and not yet synced. */
  logSheetServerId?: number | string
  assetId: string
  /** Set under a form's equipment field (backend V92), where there is no round to ask about. */
  form?: AssetCardInForm
}

export interface AssetCardInForm {
  /** The field shows the equipment's present state; false leaves the history alone. */
  showsState: boolean
  /** Earlier records are shown to this person for this equipment. */
  showsHistory: boolean
  loadHistory: (cursor: HistoryCursor | undefined, source: HistorySource, signal: AbortSignal) => Promise<AssetHistoryPage>
}

/**
 * What an operator should know about an asset before writing its next reading (backend V57):
 * criticality, the status it was last set to, live alarms, and the last accepted rounds and — since
 * backend V67 — form filings that read it, all from the bundle, so they show offline. The operator
 * chooses rounds, forms or both (kept on the device); a filing's column is marked «فرم». «سوابق
 * بیشتر» asks the server for older records of that choice and says so plainly when it cannot be
 * reached rather than showing an empty list.
 *
 * Render it with `key={assetId}`: the fetched history belongs to one asset. It is deliberately
 * not reset when the card object changes, because the round's live query hands a new entry
 * object on every save of any asset, and the operator would lose the page they had just fetched.
 * A refreshed card still joins correctly: pages are merged by round, never appended blindly.
 */
export function AssetCardPanel({ card, fields, logSheetServerId, assetId, form }: AssetCardPanelProps) {
  const isOnline = useAppStore(s => s.isOnline)
  const serverReachable = useAppStore(s => s.serverReachable)
  const [source, setSource] = useState<HistorySource>(readHistorySource)
  const [older, setOlder] = useState<HistoryOccasion[]>([])
  const [cursor, setCursor] = useState<HistoryCursor | undefined>(() => historyStart(card, source))
  const [exhausted, setExhausted] = useState(false)
  // Whether the server stopped at its ceiling (V66) rather than at the asset's first round.
  const [limit, setLimit] = useState<{ reached: boolean; maxRounds?: number }>({ reached: false })
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [collapsed, setCollapsed] = useState(readHistoryCollapsed)
  const request = useRef<AbortController | null>(null)

  useEffect(() => () => request.current?.abort(), [])

  const rounds = useMemo(
    () => appendOccasions(cardOccasions(card, source), older),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the two lists, not every new card object
    [card?.recentRounds, card?.recentFilings, source, older]
  )
  const filingCount = useMemo(() => rounds.filter(column => column.kind === 'filing').length, [rounds])
  const grid = useMemo(() => historyGrid(rounds, fields, card), [rounds, fields, card])

  if (!card) return null

  const level = alarmLevelOf(card)
  const condition = shownCondition(card)
  const criticality = criticalityLabel(card.criticality)
  const showsState = form?.showsState ?? true
  const offersHistory = form?.showsHistory ?? true
  const availability = historyAvailability(form ? 'form' : logSheetServerId, canReachServer(isOnline, serverReachable))

  const toggleHistory = () => {
    setCollapsed(previous => {
      writeHistoryCollapsed(!previous)
      return !previous
    })
  }
  const offersMore = offersHistory && offersMoreHistory(card, source)
  const showsHistory = rounds.length > 0 || (offersMore && !exhausted)
  const endNote = historyEndNote(exhausted, older.length, limit.reached, limit.maxRounds, source)
  const roundCount = rounds.length - filingCount
  const historyTitle = rounds.length === 0
    ? 'سوابق قبلی'
    : filingCount === 0
      ? `سوابق ${roundCount} دور اخیر`
      : roundCount === 0
        ? `سوابق ${filingCount} فرم اخیر`
        : `سوابق ${roundCount} دور و ${filingCount} فرم اخیر`

  // A new choice starts its own history: what was fetched for the other one does not belong to it.
  const chooseSource = (next: HistorySource | null) => {
    if (!next || next === source) return
    request.current?.abort()
    writeHistorySource(next)
    setSource(next)
    setOlder([])
    setCursor(historyStart(card, next))
    setExhausted(false)
    setLimit({ reached: false })
    setError(null)
    setLoading(false)
  }

  const loadMore = async () => {
    if (availability !== 'ready' || (!form && logSheetServerId == null)) return
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    setLoading(true)
    setError(null)
    try {
      const page = form
        ? await form.loadHistory(cursor, source, controller.signal)
        : await fetchAssetHistory(logSheetServerId!, assetId, cursor, undefined, controller.signal, source)
      if (controller.signal.aborted) return
      setOlder(previous => appendOccasions(previous, occasionsOf(page.rounds, page.filings, source)))
      setCursor(page.next ?? cursor)
      setExhausted(!page.next)
      setLimit({ reached: page.limitReached === true, maxRounds: page.maxRounds ?? card?.historyMaxRounds })
    } catch (err) {
      if (controller.signal.aborted) return
      setError(err instanceof ApiError && err.status === 403
        ? (form ? 'دسترسی به سوابق این تجهیز وجود ندارد.' : 'دسترسی به سوابق این تجهیز در این لاگ‌شیت وجود ندارد.')
        : 'دریافت سوابق ممکن نشد؛ دوباره تلاش کنید.')
    } finally {
      if (!controller.signal.aborted) setLoading(false)
    }
  }

  return (
    <Box
      component="section"
      aria-label="کارت تجهیز"
      sx={{ border: 1, borderColor: 'divider', borderRadius: 1, p: 1.25, mb: 2, minWidth: 0, maxWidth: '100%' }}
    >
      <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 0.75, mb: 1 }}>
        {showsState && (
          <Chip
            data-alarm-level={level}
            icon={level === 'NORMAL'
              ? <CheckCircleOutlineIcon sx={{ fontSize: 14 }} />
              : <WarningAmberIcon sx={{ fontSize: 14 }} />}
            label={level === 'NORMAL' ? 'بدون هشدار باز' : `هشدار باز: ${ALARM_LEVEL_LABELS[level]}`}
            size="small"
            color={level === 'DANGER' ? 'error' : level === 'WARNING' ? 'warning' : 'default'}
            variant={level === 'NORMAL' ? 'outlined' : 'filled'}
          />
        )}
        {condition && (
          <Chip
            data-condition={condition}
            icon={<MonitorHeartOutlinedIcon sx={{ fontSize: 14 }} />}
            label={`وضعیت سلامت: ${conditionLabel(condition)}${card.conditionReviewed ? ' (بازبینی مهندسی)' : ''}`}
            size="small"
            color={condition === 'DANGER' || condition === 'CRITICAL' ? 'error' : condition === 'WARNING' ? 'warning' : 'info'}
            variant="outlined"
          />
        )}
        {criticality && (
          <Chip
            icon={<ShieldOutlinedIcon sx={{ fontSize: 14 }} />}
            label={`اهمیت: ${criticality}`}
            size="small"
            variant={card.criticality === 'CRITICAL' ? 'filled' : 'outlined'}
          />
        )}
        {card.asOf != null && (
          // The card is the server's picture at the last sync; offline it can be hours old.
          <Typography variant="caption" color="text.secondary">
            به‌روز تا {formatJalaliDateTime(card.asOf)}
          </Typography>
        )}
        {card.operationalStatus && (
          <Typography variant="caption" color="text.secondary">
            وضعیت عملیاتی: <strong>{card.operationalStatus}</strong>
          </Typography>
        )}
      </Box>

      {card.alarms && card.alarms.length > 0 && (
        <Box component="ul" sx={{ listStyle: 'none', p: 0, m: 0, mb: 1 }}>
          {card.alarms.map(alarm => (
            <Box
              component="li"
              key={`${alarm.fieldKey}-${alarm.alarmId ?? 'r'}`}
              sx={{ mb: 0.5 }}
              data-alarm-field={alarm.fieldKey}
            >
              <Typography variant="caption" component="div">
                <Chip
                  label={ALARM_LEVEL_LABELS[alarm.severity === 'DANGER' ? 'DANGER' : 'WARNING']}
                  size="small"
                  color={alarm.severity === 'DANGER' ? 'error' : 'warning'}
                  sx={{ ...CHIP_SX, mr: 0.5 }}
                />
                <strong>{alarm.fieldLabel || alarm.fieldKey}</strong>
                {alarm.restricted ? (
                  <span> — هشدار واحد دیگری روی همین تجهیز</span>
                ) : (
                  <>
                    {alarmStateLabel(alarm) && <span> — {alarmStateLabel(alarm)}</span>}
                    {alarm.since != null && <span> از {formatJalaliDateTime(alarm.since)}</span>}
                    {alarm.lastValue && (
                      <span> · آخرین مقدار: <bdi dir="ltr">{alarm.lastValue}</bdi></span>
                    )}
                  </>
                )}
              </Typography>
              {!alarm.restricted && alarm.expectedAction && (
                <Typography variant="caption" color="text.secondary" component="div">
                  اقدام مورد انتظار: {alarm.expectedAction}
                </Typography>
              )}
            </Box>
          ))}
        </Box>
      )}

      {card.needs && card.needs.length > 0 && (
        <Box component="ul" sx={{ listStyle: 'none', p: 0, m: 0, mb: 1 }} aria-label="نیازهای نگهداری جاری">
          {card.needs.map((need, index) => (
            <Box component="li" key={need.needId ?? `r-${index}`} sx={{ mb: 0.5 }}>
              <Typography variant="caption" component="div" sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                <BuildOutlinedIcon sx={{ fontSize: 14, color: 'text.secondary' }} />
                {needSummary(need)}
              </Typography>
            </Box>
          ))}
        </Box>
      )}

      {offersHistory && (card.recentRounds || source === 'FORM') && rounds.length === 0 && (
        <Typography variant="caption" color="text.secondary" component="div">
          {source === 'FORM'
            ? 'فرم پذیرفته‌شده‌ای با قرائت این تجهیز ثبت نشده است.'
            : source === 'ALL'
              ? `سابقهٔ پذیرفته‌شده‌ای از این تجهیز ${form ? '' : 'پیش از این لاگ‌شیت '}ثبت نشده است.`
              : `دور پذیرفته‌شده‌ای از این تجهیز ${form ? '' : 'پیش از این لاگ‌شیت '}ثبت نشده است.`}
        </Typography>
      )}
      {offersHistory && (card.recentRounds !== undefined || card.recentFilings !== undefined || offersMore) ? (
        // Rounds, forms or both (backend V67). Shown even when the choice leaves nothing, so the
        // operator can always choose again.
        <ToggleButtonGroup
          size="small"
          exclusive
          value={source}
          onChange={(_event, next: HistorySource | null) => chooseSource(next)}
          aria-label="منبع سوابق"
          sx={{ mb: 0.75, '& .MuiToggleButton-root': { py: 0.25, px: 1.25, fontSize: '0.72rem' } }}
        >
          {(['ALL', 'ROUND', 'FORM'] as const).map(option => (
            <ToggleButton key={option} value={option} data-history-source-option={option}>
              {HISTORY_SOURCE_LABELS[option]}
            </ToggleButton>
          ))}
        </ToggleButtonGroup>
      ) : null}
      {showsHistory && (
        <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1, mb: 0.5 }}>
          <Typography variant="caption" color="text.secondary">
            {historyTitle}
          </Typography>
          <Button
            size="small"
            onClick={toggleHistory}
            aria-expanded={!collapsed}
            endIcon={collapsed ? <ExpandMoreIcon /> : <ExpandLessIcon />}
            sx={{ minWidth: 0 }}
          >
            {collapsed ? 'نمایش سوابق' : 'بستن سوابق'}
          </Button>
        </Box>
      )}
      {!collapsed && rounds.length > 0 && (
        // One row per parameter, one column per round (newest first): every parameter is on
        // screen, and older rounds scroll sideways past the sticky parameter name.
        <Box sx={HISTORY_SCROLL_SX} data-history-scroll>
          <Table size="small" aria-label="آخرین سوابق پذیرفته‌شده" sx={{ '& td, & th': { px: 1 } }}>
            <TableHead>
              <TableRow>
                <TableCell component="th" scope="col" sx={STICKY_CELL_SX}>پارامتر</TableCell>
                {rounds.map(round => (
                  <TableCell
                    key={occasionKey(round)}
                    component="th"
                    scope="col"
                    align="center"
                    title={round.kind === 'filing'
                      ? `${round.title ? `${round.title} — ` : 'فرم — '}${formatJalaliDateTime(round.at)}`
                      : formatJalaliDateTime(round.at)}
                    data-round-severity={round.maxSeverity ?? 'OK'}
                    data-history-source={round.kind}
                    sx={{ whiteSpace: 'nowrap', lineHeight: 1.3, fontSize: '0.7rem' }}
                  >
                    {round.kind === 'filing' && (
                      <Chip
                        label="فرم"
                        size="small"
                        color="info"
                        variant="outlined"
                        sx={{ ...CHIP_SX, mb: 0.25, display: 'flex', mx: 'auto', width: 'fit-content' }}
                      />
                    )}
                    <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5 }}>
                      {SEVERITY_DOT[round.maxSeverity ?? ''] && (
                        <Box
                          component="span"
                          aria-label={round.maxSeverity === 'DANGER' ? 'خطر' : 'هشدار'}
                          sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: SEVERITY_DOT[round.maxSeverity ?? ''] }}
                        />
                      )}
                      {formatJalaliDate(round.at)}
                    </Box>
                    <Box component="span" sx={{ display: 'block', color: 'text.secondary' }}>
                      {formatTimeOfDay(round.at)}
                    </Box>
                  </TableCell>
                ))}
              </TableRow>
            </TableHead>
            <TableBody>
              {grid.map(row => (
                <TableRow key={row.key} data-history-field={row.key}>
                  <TableCell component="th" scope="row" sx={STICKY_CELL_SX}>
                    <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5 }}>
                      {row.alarm && (
                        <WarningAmberIcon
                          aria-label="هشدار باز روی این پارامتر"
                          sx={{ fontSize: 14, color: row.alarm === 'DANGER' ? 'error.main' : 'warning.main' }}
                        />
                      )}
                      {row.label}
                    </Box>
                  </TableCell>
                  {row.cells.map((cell, index) => (
                    <TableCell
                      key={occasionKey(rounds[index])}
                      align="center"
                      data-breached={cell.breached || undefined}
                      sx={cell.breached
                        ? { whiteSpace: 'nowrap', fontWeight: 700, color: 'error.dark', bgcolor: 'rgba(211, 47, 47, 0.08)' }
                        : { whiteSpace: 'nowrap' }}
                    >
                      <bdi dir="ltr">{cell.value || '—'}</bdi>
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Box>
      )}

      {!collapsed && offersMore && !exhausted && (
        <Box sx={{ mt: 1 }}>
          {availability === 'ready' ? (
            <Button
              size="small"
              startIcon={loading ? <CircularProgress size={14} /> : <HistoryIcon />}
              disabled={loading}
              onClick={() => void loadMore()}
            >
              سوابق بیشتر
            </Button>
          ) : (
            <Typography variant="caption" color="text.secondary" component="div">
              {availability === 'offline'
                ? 'سوابق بیشتر فقط با اتصال به سرور در دسترس است.'
                : 'سوابق بیشتر پس از همگام‌سازی این لاگ‌شیت در دسترس است.'}
            </Typography>
          )}
        </Box>
      )}
      {!collapsed && endNote && (
        <Typography variant="caption" color="text.secondary" component="div" sx={{ mt: 1 }}>
          {endNote}
        </Typography>
      )}
      {!collapsed && error && <Alert severity="warning" sx={{ mt: 1 }}>{error}</Alert>}
    </Box>
  )
}
