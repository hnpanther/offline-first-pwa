import { Box, Button, MenuItem, TextField, Typography } from '@mui/material'
import { useEffect, useState } from 'react'
import { v4 as uuidv4 } from 'uuid'
import { fetchLineParameters, type ClassParameterHit } from '@/services/api'
import type { FieldValidation, LineColumn } from '@/types/sync'
import { AssetFieldInput } from './AssetFieldInput'
import { parameterBand, parameterSeverity } from './parameterReading'
import { AttachmentFieldInput } from './AttachmentFieldInput'
import { LookupFieldInput } from './LookupFieldInput'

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
  return typeof id === 'number' ? id : null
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
    fetchLineParameters(formId, fieldKey, assetId, controller.signal)
      .then(setParameters)
      .catch(() => setParameters([]))
    return () => controller.abort()
  }, [assetParameters, formId, fieldKey, assetId])

  const write = (next: Row[]) => onChange(next)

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
                <Box component="th">مقدار</Box>
                <Box component="th">واحد</Box>
                <Box component="th">بازه</Box>
                <Box component="th">وضعیت</Box>
              </Box>
            </Box>
            <Box component="tbody">
              {rows.map(row => {
                const parameter = parameters.find(item => item.key === row.parameterKey)
                const band = parameterBand(parameter?.validation)
                const raw = row[readingKey]
                const hasLimit = band.warningText != null || band.dangerText != null
                const severity = hasLimit && !band.gated ? parameterSeverity(band, raw) : null
                const range = typeof row.parameterBand === 'string' && row.parameterBand !== ''
                  ? row.parameterBand
                  : [band.warningText ? `هشدار: ${band.warningText}` : '', band.dangerText ? `خطر: ${band.dangerText}` : '']
                    .filter(Boolean).join(' · ')
                const tone = severity ?? (row.parameterSeverity === 'DANGER' ? 'danger'
                  : row.parameterSeverity === 'WARNING' ? 'warning' : null)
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
                    <Box component="td">{raw == null || raw === '' ? '—' : String(raw)}</Box>
                    <Box component="td">{String(row.parameterUnit ?? parameter?.unit ?? '')}</Box>
                    <Box component="td" sx={{ color: 'text.secondary' }}>{range}</Box>
                    <Box component="td">
                      {tone === 'danger' ? 'خطر' : tone === 'warning' ? 'هشدار' : range ? 'در بازه' : '—'}
                    </Box>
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
      {rows.map(row => (
        <Box key={row.rowId} sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 1, p: 1, display: 'flex', flexDirection: 'column', gap: 1 }}>
          {assetParameters && (
            <TextField
              select
              size="small"
              label="پارامتر"
              disabled={readOnly}
              value={typeof row.parameterKey === 'string' ? row.parameterKey : ''}
              onChange={event => {
                const chosen = parameters.find(item => item.key === event.target.value)
                update(row.rowId, {
                  parameterKey: event.target.value,
                  parameterLabel: chosen?.label ?? event.target.value
                })
              }}
            >
              <MenuItem value="">—</MenuItem>
              {parameters.map(item => (
                <MenuItem key={item.key} value={item.key}>
                  {item.label}{item.unit ? ` ${item.unit}` : ''}
                </MenuItem>
              ))}
              {typeof row.parameterKey === 'string' && row.parameterKey !== ''
                && !parameters.some(item => item.key === row.parameterKey) && (
                <MenuItem value={row.parameterKey}>{String(row.parameterLabel ?? row.parameterKey)}</MenuItem>
              )}
            </TextField>
          )}
          {assetParameters && (
            <ParameterReading
              parameter={parameters.find(item => item.key === row.parameterKey)}
              value={row[readingKey]}
              readOnly={readOnly}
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
              readOnly={readOnly}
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
        <Button size="small" variant="outlined" onClick={() => write([...rows, { rowId: uuidv4() }])}>
          افزودن ردیف
        </Button>
      )}
      {error && <Typography variant="caption" color="error">{error}</Typography>}
    </Box>
  )
}

function ParameterReading({
  parameter, value, readOnly, onChange
}: {
  parameter?: { dataType?: string, validation?: Record<string, unknown> }
  value: unknown
  readOnly?: boolean
  onChange: (value: unknown) => void
}) {
  const band = parameterBand(parameter?.validation)
  const numeric = !parameter?.dataType || parameter.dataType === 'number'
  const severity = numeric ? parameterSeverity(band, value) : null
  const range = [
    band.warningText ? `هشدار ${band.warningText}` : '',
    band.dangerText ? `خطر ${band.dangerText}` : '',
  ].filter(Boolean).join(' · ')
  const message = severity === 'danger'
    ? 'مقدار خارج از بازه خطر است.'
    : severity === 'warning'
      ? 'مقدار خارج از بازه هشدار است.'
      : range
  return (
    <TextField
      size="small"
      label="مقدار"
      disabled={readOnly}
      type={numeric ? 'number' : 'text'}
      value={value == null ? '' : String(value)}
      error={severity === 'danger'}
      color={severity === 'warning' ? 'warning' : 'primary'}
      helperText={message || ' '}
      onChange={event => {
        const raw = event.target.value
        onChange(numeric && raw !== '' ? Number(raw) : raw)
      }}
    />
  )
}

function ColumnCell({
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
        value={cell}
        onChange={onCell}
        disabled={readOnly}
      />
    )
  }
  if (column.dataType === 'image' && attachmentContext) {
    return (
      <AttachmentFieldInput
        kind="IMAGE"
        label={label}
        value={cell}
        readOnly={readOnly}
        fieldKey={fieldKey}
        lineRowId={row.rowId}
        lineColumnKey={column.key}
        formSubmissionLocalId={attachmentContext.formSubmissionLocalId}
        formSubmissionId={attachmentContext.formSubmissionId}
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
      value={cell == null ? '' : String(cell)}
      onChange={event => onCell(column.dataType === 'number' && event.target.value !== ''
        ? Number(event.target.value)
        : event.target.value)}
    />
  )
}
