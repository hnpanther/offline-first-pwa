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
  Typography
} from '@mui/material'
import WarningAmberIcon from '@mui/icons-material/WarningAmber'
import CheckCircleOutlineIcon from '@mui/icons-material/CheckCircleOutline'
import ShieldOutlinedIcon from '@mui/icons-material/ShieldOutlined'
import HistoryIcon from '@mui/icons-material/History'
import MonitorHeartOutlinedIcon from '@mui/icons-material/MonitorHeartOutlined'
import BuildOutlinedIcon from '@mui/icons-material/BuildOutlined'
import { useAppStore } from '@/store'
import { fetchAssetHistory } from '@/services/api'
import { ApiError } from '@/services/api/client'
import { canReachServer } from '@/utils/connectivity'
import { formatJalaliDateTime } from '@/utils/formatDate'
import {
  ALARM_LEVEL_LABELS,
  alarmLevelOf,
  alarmStateLabel,
  appendHistory,
  breached,
  cardColumns,
  conditionLabel,
  criticalityLabel,
  historyAvailability,
  historyStart,
  needSummary,
  offersMoreHistory,
  shownCondition,
  type HistoryCursor
} from '@/utils/assetCard'
import type { AssetCard, AssetCardRound } from '@/types'

const CHIP_SX = { fontSize: '0.65rem', height: 18 } as const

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
  /** The round's fields, to order and label the history columns as the form does. */
  fields: readonly { key: string; label?: string }[]
  /** Absent for a round raised on this device and not yet synced. */
  logSheetServerId?: number | string
  assetId: string
}

/**
 * What an operator should know about an asset before writing its next reading (backend V57):
 * criticality, the status it was last set to, live alarms, and the last accepted rounds — all from
 * the bundle, so they show offline. «سوابق بیشتر» asks the server for older rounds and says so
 * plainly when it cannot be reached rather than showing an empty list.
 *
 * Render it with `key={assetId}`: the fetched history belongs to one asset. It is deliberately
 * not reset when the card object changes, because the round's live query hands a new entry
 * object on every save of any asset, and the operator would lose the page they had just fetched.
 * A refreshed card still joins correctly: pages are merged by round, never appended blindly.
 */
export function AssetCardPanel({ card, fields, logSheetServerId, assetId }: AssetCardPanelProps) {
  const isOnline = useAppStore(s => s.isOnline)
  const serverReachable = useAppStore(s => s.serverReachable)
  const [older, setOlder] = useState<AssetCardRound[]>([])
  const [cursor, setCursor] = useState<HistoryCursor | undefined>(() => historyStart(card))
  const [exhausted, setExhausted] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const request = useRef<AbortController | null>(null)

  useEffect(() => () => request.current?.abort(), [])

  const rounds = useMemo(
    () => appendHistory(card?.recentRounds ?? [], older),
    [card?.recentRounds, older]
  )
  const columns = useMemo(() => cardColumns(rounds, fields), [rounds, fields])

  if (!card) return null

  const level = alarmLevelOf(card)
  const condition = shownCondition(card)
  const criticality = criticalityLabel(card.criticality)
  const availability = historyAvailability(logSheetServerId, canReachServer(isOnline, serverReachable))

  const loadMore = async () => {
    if (availability !== 'ready' || logSheetServerId == null) return
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    setLoading(true)
    setError(null)
    try {
      const page = await fetchAssetHistory(logSheetServerId, assetId, cursor, undefined, controller.signal)
      if (controller.signal.aborted) return
      setOlder(previous => appendHistory(previous, page.rounds ?? []))
      setCursor(page.next ?? cursor)
      setExhausted(!page.next)
    } catch (err) {
      if (controller.signal.aborted) return
      setError(err instanceof ApiError && err.status === 403
        ? 'دسترسی به سوابق این تجهیز در این لاگ‌شیت وجود ندارد.'
        : 'دریافت سوابق ممکن نشد؛ دوباره تلاش کنید.')
    } finally {
      if (!controller.signal.aborted) setLoading(false)
    }
  }

  return (
    <Box
      component="section"
      aria-label="کارت تجهیز"
      sx={{ border: 1, borderColor: 'divider', borderRadius: 1, p: 1.25, mb: 2 }}
    >
      <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 0.75, mb: 1 }}>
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

      {card.recentRounds && rounds.length === 0 && (
        <Typography variant="caption" color="text.secondary" component="div">
          دور پذیرفته‌شده‌ای از این تجهیز پیش از این لاگ‌شیت ثبت نشده است.
        </Typography>
      )}
      {rounds.length > 0 && (
        <Box sx={{ overflowX: 'auto' }}>
          <Table size="small" aria-label="آخرین دورهای پذیرفته‌شده">
            <TableHead>
              <TableRow>
                <TableCell sx={{ whiteSpace: 'nowrap' }}>زمان</TableCell>
                {columns.map(column => (
                  <TableCell key={column.key}>{column.label}</TableCell>
                ))}
              </TableRow>
            </TableHead>
            <TableBody>
              {rounds.map(round => (
                <TableRow
                  key={round.logSheetId}
                  sx={round.maxSeverity === 'DANGER'
                    ? { bgcolor: 'error.light' }
                    : round.maxSeverity === 'WARNING' ? { bgcolor: 'warning.light' } : undefined}
                >
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>{formatJalaliDateTime(round.acceptedAt)}</TableCell>
                  {columns.map(column => (
                    <TableCell
                      key={column.key}
                      sx={breached(round, column.key) ? { fontWeight: 700, color: 'error.dark' } : undefined}
                    >
                      {round.values?.[column.key] ?? ''}
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Box>
      )}

      {offersMoreHistory(card) && !exhausted && (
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
      {exhausted && older.length === 0 && (
        <Typography variant="caption" color="text.secondary" component="div" sx={{ mt: 1 }}>
          دور قدیمی‌تری ثبت نشده است.
        </Typography>
      )}
      {error && <Alert severity="warning" sx={{ mt: 1 }}>{error}</Alert>}
    </Box>
  )
}
