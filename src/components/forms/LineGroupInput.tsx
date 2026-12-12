import { Box, Button, MenuItem, TextField, Typography } from '@mui/material'
import { useEffect, useRef, useState } from 'react'
import { v4 as uuidv4 } from 'uuid'
import { fetchLineParameters, type ClassParameterHit } from '@/services/api'
import type { FieldValidation, LineColumn } from '@/types/sync'
import { normalizeFieldOptions, resolveOptionLabel } from '@/utils/fieldOptions'
import { entryLimitError, evaluateFieldSeverity, MAX_FREE_TEXT_LENGTH, optionSeverityMessage, optionSeveritySummaryFa } from '@/utils/fieldValidation'
import { AssetFieldInput } from './AssetFieldInput'
import { parameterBand, parameterMediaKind, parameterReadingText, parameterValueKind } from './parameterReading'
import { parametersForAsset } from '@/services/forms/formAssetDirectory'
import { attachmentKindForDataType } from '@/services/storage/attachments'
import { AttachmentFieldInput } from './AttachmentFieldInput'
import { LookupFieldInput } from './LookupFieldInput'
import { searchesWholePlant } from '@/utils/assetValue'

interface Props {
  label: string
  formId?: string
  fieldKey: string
  validation?: FieldValidation
  assetValue?: unknown
  attachmentContext?: {
    logSheetLocalId?: string
    logSheetServerId?: string
    formSubmissionLocalId?: string
    formSubmissionId?: string
  }
  readOnly?: boolean
  value: unknown
  onChange: (value: unknown) => void
  error?: string
}

type Row = Record<string, unknown> & { rowId: string }

function rowsOf(value: unknown): Row[] {
  if (!Array.isArray(value)) return []
  return value.filter((row): row is Row => row != null && typeof row === 'object' && typeof (row as Row).rowId === 'string')
}

function selectOptions(validation?: LineColumn['validation']): string[] {
  const raw = validation?.options as unknown
  if (!Array.isArray(raw)) return []
  return raw.flatMap(item => {
    if (typeof item === 'string') return item === '' ? [] : [item]
    if (item && typeof item === 'object' && 'value' in item) {
      const value = String((item as { value?: unknown }).value ?? '')
      return value === '' ? [] : [value]
    }
    return []
  })
}

function assetIdOf(value: unknown): number | null {
  if (value == null || typeof value !== 'object') return null
  const id = (value as { assetId?: unknown }).assetId
  if (typeof id === 'number' && Number.isFinite(id)) return id
  if (typeof id === 'string' && id.trim() !== '' && Number.isFinite(Number(id))) return Number(id)
  return null
}

/**
 * One repeating group. The stored value is the row array the server stamps.
 * An online-only lookup or asset column uses the same capture flag as a header field.
 */
export function LineGroupInput({
  label, formId, fieldKey, validation, assetValue, attachmentContext, readOnly, value, onChange, error
}: Props) {
  const columns = validation?.columns ?? []
  const readingKey = columns.find(column => column.followsParameter)?.key ?? 'parameterValue'
  const extraColumns = columns.filter(column => !column.followsParameter && column.key !== readingKey)
  const rows = rowsOf(value)
  const max = validation?.maxRows ?? 20
  const assetParameters = validation?.lineKind === 'ASSET_PARAMETERS'
  const [parameters, setParameters] = useState<ClassParameterHit[]>([])
  const assetId = assetIdOf(assetValue)

  useEffect(() => {
    if (!assetParameters || !formId || assetId == null) {
      setParameters([])
      return
    }
    const controller = new AbortController()
    const assetFieldKey = typeof validation?.assetFieldKey === 'string' ? validation.assetFieldKey : ''
    let fromServer = false
    if (assetFieldKey) {
      void parametersForAsset(formId, assetFieldKey, assetId).then(rows => {
        if (!controller.signal.aborted && !fromServer && rows.length > 0) setParameters(rows)
      })
    }
    // A foreign network still reports the device as online. The saved brief is shown at once;
    // a later answer from the site server may replace it with that asset's own bands.
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return () => controller.abort()
    }
    fetchLineParameters(formId, fieldKey, assetId, controller.signal)
      .then(rows => {
        fromServer = true
        if (!controller.signal.aborted) setParameters(rows)
      })
      .catch(() => {
        if (controller.signal.aborted || !assetFieldKey) return
        void parametersForAsset(formId, assetFieldKey, assetId).then(rows => {
          if (!controller.signal.aborted && !fromServer) setParameters(rows)
        })
      })
    return () => controller.abort()
  }, [assetParameters, formId, fieldKey, assetId, validation?.assetFieldKey])

  const rowsRef = useRef(rows)
  rowsRef.current = rows
  const seenAsset = useRef(assetId)
  useEffect(() => {
    if (!assetParameters || readOnly || seenAsset.current === assetId) return
    seenAsset.current = assetId
    const cleared = rowsRef.current.map(row => {
      const reading = row[readingKey]
      if ((row.parameterKey == null || row.parameterKey === '') && (reading == null || reading === '')) return row
      return { ...row, parameterKey: '', parameterLabel: '', [readingKey]: null }
    })
    if (cleared.some((row, index) => row !== rowsRef.current[index])) onChange(cleared)
  }, [assetId, assetParameters, readOnly, readingKey, onChange])

  const write = (next: Row[]) => onChange(next)
  const assetReady = !assetParameters || assetId != null

  const readOnlyValue = (
    dataType: string | undefined,
    raw: unknown,
    columnKey: string,
    rowId: string,
    options?: unknown
  ) => {
    const kind = parameterMediaKind(dataType) ?? attachmentKindForDataType(dataType)
    const owner = attachmentContext?.formSubmissionLocalId || attachmentContext?.logSheetLocalId
    if (!kind || !owner) {
      return parameterReadingText(
        dataType,
        raw,
        options == null ? undefined : value => resolveOptionLabel(normalizeFieldOptions(options), value)
      )
    }
    return (
      <AttachmentFieldInput
        kind={kind}
        label=""
        value={raw}
        readOnly
        logSheetLocalId={attachmentContext?.logSheetLocalId}
        logSheetServerId={attachmentContext?.logSheetServerId}
        formSubmissionLocalId={attachmentContext?.formSubmissionLocalId}
        formSubmissionId={attachmentContext?.formSubmissionId}
        fieldKey={fieldKey}
        lineRowId={rowId}
        lineColumnKey={columnKey}
        onChange={() => undefined}
      />
    )
  }

  if (readOnly) {
    return (
      <Box>
        <Typography variant="subtitle2" sx={{ mb: 0.5 }}>{label}</Typography>
        {rows.length === 0 ? (
          <Typography variant="body2" color="text.secondary">—</Typography>
        ) : (
          <Box component="table" sx={{
            width: '100%', borderCollapse: 'collapse', fontSize: 13,
            '& th, & td': { borderBottom: '1px solid', borderColor: 'divider', textAlign: 'start', py: 0.75, px: 1, verticalAlign: 'middle' },
            '& th': { fontSize: 12, fontWeight: 600, color: 'text.secondary' }
          }}>
            <Box component="thead">
              <Box component="tr">
                {assetParameters && <Box component="th">پارامتر</Box>}
                {assetParameters
                  ? <Box component="th">مقدار</Box>
                  : columns.map(column => (
                    <Box component="th" key={column.key}>{column.label || column.key}</Box>
                  ))}
                {assetParameters && extraColumns.map(column => (
                  <Box component="th" key={column.key}>{column.label || column.key}</Box>
                ))}
                {assetParameters && <Box component="th">واحد</Box>}
                {assetParameters && <Box component="th">بازه</Box>}
                {assetParameters && <Box component="th">وضعیت</Box>}
              </Box>
            </Box>
            <Box component="tbody">
              {rows.map(row => {
                const parameter = parameters.find(item => item.key === row.parameterKey) ?? storedParameter(row)
                const kind = parameterValueKind(parameter?.dataType)
                const band = parameterBand(parameter?.validation)
                const raw = row[readingKey]
                const storedTone = row.parameterSeverity === 'DANGER' ? 'danger'
                  : row.parameterSeverity === 'WARNING' ? 'warning' : null
                const choiceSummary = kind === 'choice' ? optionSeveritySummaryFa(parameter?.validation) : null
                const live = parameter?.validation
                  ? evaluateFieldSeverity(parameter.dataType, raw, parameter.validation, readingSiblings(rows, readingKey))
                  : null
                const severity = live === 'danger' || live === 'warning' ? live : null
                const range = kind === 'choice'
                  ? (choiceSummary ?? (typeof row.parameterBand === 'string' ? row.parameterBand : ''))
                  : (typeof row.parameterBand === 'string' && row.parameterBand !== ''
                    ? row.parameterBand
                    : [band.warningText ? `هشدار: ${band.warningText}` : '', band.dangerText ? `خطر: ${band.dangerText}` : '']
                      .filter(Boolean).join(' · '))
                const tone = storedTone ?? severity
                return (
                  <Box component="tr" key={row.rowId} sx={{
                    backgroundColor: tone === 'danger' ? 'rgba(239,68,68,.1)'
                      : tone === 'warning' ? 'rgba(245,158,11,.14)' : 'transparent'
                  }}>
                    {assetParameters && (
                      <Box component="td" sx={{ fontWeight: 600 }}>
                        {String(row.parameterLabel ?? row.parameterKey ?? 'ردیف')}
                      </Box>
                    )}
                    {assetParameters
                      ? (
                        <Box component="td" sx={{
                          color: severityColor(tone),
                          fontWeight: tone ? 700 : 400,
                          borderRight: tone ? 3 : 0,
                          borderRightColor: severityColor(tone)
                        }}>{readOnlyValue(parameter?.dataType, raw, readingKey, String(row.rowId), parameter?.validation?.options)}</Box>
                      )
                      : columns.map(column => (
                        <Box component="td" key={column.key}>
                          {readOnlyValue(column.dataType, row[column.key], column.key, String(row.rowId))}
                          {column.helpText ? (
                            <Typography
                              id={`line-help-${row.rowId}-${column.key}`}
                              component="p"
                              variant="caption"
                              color="text.secondary"
                              sx={{ whiteSpace: 'pre-line', display: 'block' }}
                            >
                              {column.helpText}
                            </Typography>
                          ) : null}
                        </Box>
                      ))}
                    {assetParameters && extraColumns.map(column => (
                      <Box component="td" key={column.key}>
                        {readOnlyValue(column.dataType, row[column.key], column.key, String(row.rowId))}
                        {column.helpText ? (
                          <Typography
                            id={`line-help-${row.rowId}-${column.key}`}
                            component="p"
                            variant="caption"
                            color="text.secondary"
                            sx={{ whiteSpace: 'pre-line', display: 'block' }}
                          >
                            {column.helpText}
                          </Typography>
                        ) : null}
                      </Box>
                    ))}
                    {assetParameters && (
                      <Box component="td">{String(row.parameterUnit ?? parameter?.unit ?? '')}</Box>
                    )}
                    {assetParameters && <Box component="td" sx={{ color: 'text.secondary' }}>{range}</Box>}
                    {assetParameters && (
                      <Box component="td" sx={{ color: severityColor(tone), fontWeight: tone ? 700 : 400 }}>
                        {tone === 'danger' ? 'خطر' : tone === 'warning' ? 'هشدار'
                          : kind === 'choice' && range ? 'عادی' : range ? 'در بازه' : '—'}
                      </Box>
                    )}
                  </Box>
                )
              })}
            </Box>
          </Box>
        )}
      </Box>
    )
  }

  const update = (rowId: string, patch: Record<string, unknown>) => {
    write(rows.map(row => row.rowId === rowId ? { ...row, ...patch } : row))
  }

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
      <Typography variant="subtitle2">{label}</Typography>
      {assetParameters && !assetReady && (
        <Typography variant="caption" color="text.secondary">
          تا انتخاب تجهیز سربرگ، پارامترها قابل ثبت نیستند.
        </Typography>
      )}
      {assetParameters && assetReady && parameters.length === 0
        && typeof navigator !== 'undefined' && navigator.onLine === false && (
        <Typography variant="caption" color="text.secondary">
          فهرست پارامترهای این تجهیز روی دستگاه نیست. برای کار آفلاین، فیلد تجهیز باید «آنلاین و آفلاین» باشد و «کلاس، پارامترها و بازه‌های مؤثر هم روی تبلت بروند» روشن شده باشد.
        </Typography>
      )}
      {rows.map(row => (
        <Box key={row.rowId} sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 1, p: 1, display: 'flex', flexDirection: 'column', gap: 1 }}>
          {assetParameters && (
            <TextField
              select
              size="small"
              label="پارامتر"
              disabled={!assetReady}
              value={typeof row.parameterKey === 'string' ? row.parameterKey : ''}
              onChange={event => {
                const nextKey = event.target.value
                const duplicate = nextKey !== '' && rows.some(item =>
                  item.rowId !== row.rowId && String(item.parameterKey ?? '').toLowerCase() === nextKey.toLowerCase())
                if (duplicate) return
                const chosen = parameters.find(item => item.key === nextKey)
                update(row.rowId, {
                  parameterKey: nextKey,
                  parameterLabel: chosen?.label ?? nextKey,
                  parameterDataType: chosen?.dataType ?? '',
                  ...(nextKey !== row.parameterKey ? { [readingKey]: null } : {})
                })
              }}
            >
              <MenuItem value="">—</MenuItem>
              {parameters.map(item => {
                const taken = rows.some(other =>
                  other.rowId !== row.rowId && String(other.parameterKey ?? '').toLowerCase() === item.key.toLowerCase())
                return (
                  <MenuItem key={item.key} value={item.key} disabled={taken}>
                    {item.label}{item.unit ? ` ${item.unit}` : ''}{taken ? ' — ثبت شده' : ''}
                  </MenuItem>
                )
              })}
              {typeof row.parameterKey === 'string' && row.parameterKey !== ''
                && !parameters.some(item => item.key === row.parameterKey) && (
                <MenuItem value={row.parameterKey}>{String(row.parameterLabel ?? row.parameterKey)}</MenuItem>
              )}
            </TextField>
          )}
          {assetParameters && (
            <ParameterReading
              parameter={parameters.find(item => item.key === row.parameterKey) ?? storedParameter(row)}
              value={row[readingKey]}
              readOnly={!assetReady}
              rowId={row.rowId}
              fieldKey={fieldKey}
              readingKey={readingKey}
              siblings={readingSiblings(rows, readingKey)}
              attachmentContext={attachmentContext}
              onChange={next => update(row.rowId, { [readingKey]: next })}
            />
          )}
          {columns.filter(column => !column.followsParameter).map(column => (
            <ColumnCell
              key={column.key}
              column={column}
              row={row}
              formId={formId}
              fieldKey={fieldKey}
              attachmentContext={attachmentContext}
              readOnly={!assetReady}
              onCell={cell => update(row.rowId, { [column.key]: cell })}
            />
          ))}
          {!readOnly && (
            <Button size="small" color="error" onClick={() => write(rows.filter(item => item.rowId !== row.rowId))}>
              حذف ردیف
            </Button>
          )}
        </Box>
      ))}
      {!readOnly && rows.length < max && (
        <Button size="small" variant="outlined" disabled={!assetReady}
          onClick={() => write([...rows, { rowId: uuidv4() }])}>
          افزودن ردیف
        </Button>
      )}
      {error && <Typography variant="caption" color="error">{error}</Typography>}
    </Box>
  )
}

function storedParameter(row: Row): ClassParameterHit | undefined {
  const dataType = typeof row.parameterDataType === 'string' ? row.parameterDataType : undefined
  if (!dataType) return undefined
  return {
    key: typeof row.parameterKey === 'string' ? row.parameterKey : '',
    label: typeof row.parameterLabel === 'string' ? row.parameterLabel : '',
    dataType,
    unit: typeof row.parameterUnit === 'string' ? row.parameterUnit : undefined
  }
}

function readingSiblings(rows: Row[], readingKey: string): Record<string, unknown> {
  const siblings: Record<string, unknown> = {}
  for (const row of rows) {
    if (typeof row.parameterKey === 'string' && row.parameterKey.trim()) {
      siblings[row.parameterKey] = row[readingKey]
    }
  }
  return siblings
}

function severityColor(tone: 'danger' | 'warning' | null): 'error.main' | 'warning.main' | undefined {
  if (tone === 'danger') return 'error.main'
  if (tone === 'warning') return 'warning.main'
  return undefined
}

function severityOutline(tone: 'danger' | 'warning' | null) {
  const color = severityColor(tone)
  if (!color) return undefined
  return {
    '& .MuiOutlinedInput-notchedOutline': { borderColor: color, borderWidth: 2 },
    '&:hover .MuiOutlinedInput-notchedOutline': { borderColor: color },
    '& .MuiFormHelperText-root': { color, fontWeight: 600 }
  }
}

function ParameterReading({
  parameter, value, readOnly, rowId, fieldKey, readingKey, siblings, attachmentContext, onChange
}: {
  parameter?: ClassParameterHit
  value: unknown
  readOnly?: boolean
  rowId: string
  fieldKey: string
  readingKey: string
  siblings?: Record<string, unknown>
  attachmentContext?: Props['attachmentContext']
  onChange: (value: unknown) => void
}) {
  const kind = parameterValueKind(parameter?.dataType)
  const mediaKind = parameterMediaKind(parameter?.dataType)
  if (kind === 'media' && mediaKind) {
    const owned = !!(attachmentContext?.formSubmissionLocalId || attachmentContext?.logSheetLocalId)
    if (!owned) {
      return (
        <Typography variant="caption" color="text.secondary">
          برای ثبت این فایل، ابتدا پیش‌نویس را ذخیره کنید.
        </Typography>
      )
    }
    return (
      <AttachmentFieldInput
        kind={mediaKind}
        label="مقدار"
        value={value}
        readOnly={readOnly}
        fieldKey={fieldKey}
        lineRowId={rowId}
        lineColumnKey={readingKey}
        logSheetLocalId={attachmentContext?.logSheetLocalId}
        logSheetServerId={attachmentContext?.logSheetServerId}
        formSubmissionLocalId={attachmentContext?.formSubmissionLocalId}
        formSubmissionId={attachmentContext?.formSubmissionId}
        onChange={onChange}
      />
    )
  }
  if (kind === 'choice') {
    const multiple = parameter?.dataType === 'multiselect'
    const options = normalizeFieldOptions(parameter?.validation?.options)
    const empty = value == null || value === '' || (Array.isArray(value) && value.length === 0)
    const live = empty ? null : evaluateFieldSeverity(parameter?.dataType, value, parameter?.validation, siblings)
    const severity = live === 'danger' || live === 'warning' ? live : null
    const alert = severity ? optionSeverityMessage(severity) : null
    const summary = optionSeveritySummaryFa(parameter?.validation)
    const current = multiple
      ? (Array.isArray(value) ? value.map(String) : [])
      : (value == null ? '' : String(value))
    return (
      <TextField
        select
        size="small"
        label="مقدار"
        disabled={readOnly}
        value={current}
        SelectProps={{ multiple }}
        helperText={alert ?? summary ?? ' '}
        sx={severityOutline(severity)}
        onChange={event => {
          const next = event.target.value
          onChange(multiple ? (typeof next === 'string' ? next.split(',') : next) : next)
        }}
      >
        {!multiple && <MenuItem value="">—</MenuItem>}
        {options.map(option => (
          <MenuItem key={option.value} value={option.value}>{option.label}</MenuItem>
        ))}
      </TextField>
    )
  }
  if (kind === 'checkbox') {
    return (
      <TextField
        select
        size="small"
        label="مقدار"
        disabled={readOnly}
        value={value === true || value === 'true' ? 'true' : value === false || value === 'false' ? 'false' : ''}
        onChange={event => onChange(event.target.value === '' ? null : event.target.value === 'true')}
      >
        <MenuItem value="">—</MenuItem>
        <MenuItem value="true">بله</MenuItem>
        <MenuItem value="false">خیر</MenuItem>
      </TextField>
    )
  }
  const band = parameterBand(parameter?.validation)
  const numeric = kind === 'number'
  const limit = numeric ? entryLimitError(value, parameter?.validation) : null
  const live = !limit && numeric
    ? evaluateFieldSeverity(parameter?.dataType, value, parameter?.validation, siblings)
    : null
  const severity = live === 'danger' || live === 'warning' ? live : null
  const range = [
    band.warningText ? `هشدار ${band.warningText}` : '',
    band.dangerText ? `خطر ${band.dangerText}` : '',
  ].filter(Boolean).join(' · ')
  const message = limit
    ?? (severity === 'danger'
      ? 'مقدار خارج از بازه خطر است.'
      : severity === 'warning'
        ? 'مقدار خارج از بازه هشدار است.'
        : range)
  return (
    <TextField
      size="small"
      label="مقدار"
      disabled={readOnly}
      type={numeric ? 'number' : 'text'}
      multiline={parameter?.dataType === 'textarea'}
      inputProps={numeric ? undefined : { maxLength: MAX_FREE_TEXT_LENGTH }}
      value={value == null ? '' : String(value)}
      error={limit != null}
      helperText={message || ' '}
      sx={limit ? undefined : severityOutline(severity)}
      onChange={event => {
        const raw = event.target.value
        onChange(numeric && raw !== '' ? Number(raw) : raw)
      }}
    />
  )
}

function ColumnCell(props: Parameters<typeof ColumnCellBody>[0]) {
  if (!props.column.helpText) {
    return <ColumnCellBody {...props} />
  }
  const hintId = `line-help-${props.row.rowId}-${props.column.key}`
  return (
    <Box role="group" aria-describedby={hintId}>
      <ColumnCellBody {...props} />
      <Typography
        id={hintId}
        component="p"
        variant="caption"
        color="text.secondary"
        sx={{ whiteSpace: 'pre-line' }}
      >
        {props.column.helpText}
      </Typography>
    </Box>
  )
}

function ColumnCellBody({
  column, row, formId, fieldKey, attachmentContext, readOnly, onCell
}: {
  column: LineColumn
  row: Row
  formId?: string
  fieldKey: string
  attachmentContext?: Props['attachmentContext']
  readOnly?: boolean
  onCell: (value: unknown) => void
}) {
  const cell = row[column.key]
  const label = column.label || column.key
  if (column.dataType === 'lookup' || column.dataType === 'lookupmulti') {
    return (
      <LookupFieldInput
        label={label}
        listCode={column.validation?.lookupList}
        onlineOnly={column.validation?.capture === 'ONLINE'}
        multi={column.dataType === 'lookupmulti'}
        value={cell}
        onChange={onCell}
        disabled={readOnly}
      />
    )
  }
  if (column.dataType === 'asset') {
    return (
      <AssetFieldInput
        label={label}
        formId={formId}
        fieldKey={fieldKey}
        column={column.key}
        onlineOnly={column.validation?.capture !== 'OFFLINE'}
        plantWide={searchesWholePlant(column.validation)}
        value={cell}
        onChange={onCell}
        disabled={readOnly}
      />
    )
  }
  const mediaKind = attachmentKindForDataType(column.dataType)
  if (mediaKind && column.dataType !== 'signature') {
    const owned = !!(attachmentContext?.formSubmissionLocalId || attachmentContext?.logSheetLocalId)
    if (!owned) {
      return (
        <Typography variant="caption" color="text.secondary">
          برای ثبت این فایل، ابتدا پیش‌نویس را ذخیره کنید.
        </Typography>
      )
    }
    return (
      <AttachmentFieldInput
        kind={mediaKind}
        label={label}
        value={cell}
        readOnly={readOnly}
        fieldKey={fieldKey}
        lineRowId={row.rowId}
        lineColumnKey={column.key}
        logSheetLocalId={attachmentContext?.logSheetLocalId}
        logSheetServerId={attachmentContext?.logSheetServerId}
        formSubmissionLocalId={attachmentContext?.formSubmissionLocalId}
        formSubmissionId={attachmentContext?.formSubmissionId}
        onChange={onCell}
      />
    )
  }
  if (column.dataType === 'checkbox') {
    return (
      <TextField
        select
        size="small"
        label={label}
        disabled={readOnly}
        value={cell === true ? 'true' : cell === false ? 'false' : ''}
        onChange={event => onCell(event.target.value === '' ? null : event.target.value === 'true')}
      >
        <MenuItem value="">—</MenuItem>
        <MenuItem value="true">بله</MenuItem>
        <MenuItem value="false">خیر</MenuItem>
      </TextField>
    )
  }
  if (column.dataType === 'select') {
    const options = selectOptions(column.validation)
    return (
      <TextField select size="small" label={label} disabled={readOnly} value={typeof cell === 'string' ? cell : ''}
        onChange={event => onCell(event.target.value)}>
        <MenuItem value="">—</MenuItem>
        {options.map(option => <MenuItem key={option} value={option}>{option}</MenuItem>)}
      </TextField>
    )
  }
  return (
    <TextField
      size="small"
      label={label}
      disabled={readOnly}
      multiline={column.dataType === 'textarea'}
      type={column.dataType === 'number' ? 'number' : 'text'}
      inputProps={column.dataType === 'number' ? undefined : { maxLength: MAX_FREE_TEXT_LENGTH }}
      value={cell == null ? '' : String(cell)}
      onChange={event => onCell(column.dataType === 'number' && event.target.value !== ''
        ? Number(event.target.value)
        : event.target.value)}
    />
  )
}
