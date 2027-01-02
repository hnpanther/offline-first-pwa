import { lookupParentCodes } from '@/utils/lookupParent'
/**
 * DynamicClassForm — renders a set of form fields driven by FieldDefinition[]
 * and wires up react-hook-form validation from FieldDefinition.validation.
 *
 * Usage pattern:
 *   const form = useForm<Record<string, unknown>>()
 *   const { fields } = useFieldDefinitions(classId)
 *   <DynamicClassForm fields={fields} control={form.control} errors={form.formState.errors} />
 *
 * For LogSheet (multiple assets in one form), pass a fieldPrefix so field
 * names are namespaced and don't collide:
 *   <DynamicClassForm
 *     fields={fields}
 *     control={form.control}
 *     errors={form.formState.errors}
 *     fieldPrefix={entry.assetId}
 *   />
 * This produces field names like "asset-uuid.temperature" in the form values.
 */

import { Box, IconButton, Popover, Typography, Alert } from '@mui/material'
import InfoOutlinedIcon from '@mui/icons-material/InfoOutlined'
import WarningAmberIcon from '@mui/icons-material/WarningAmber'
import { useMemo, useState } from 'react'
import { Controller, useWatch } from 'react-hook-form'
import type { Control, FieldErrors, RegisterOptions } from 'react-hook-form'
import { DynamicFormField, FieldHelp } from './DynamicFormField'
import { AttachmentFieldInput } from './AttachmentFieldInput'
import { SignatureFieldInput } from './SignatureFieldInput'
import {
  coveredFingerprint,
  scopeOfField,
  scopeOfValue,
  signatureKey,
  signatureVerdict
} from '@/utils/signatureVerdict'
import { LocationFieldInput } from './LocationFieldInput'
import { LookupFieldInput } from './LookupFieldInput'
import { AssetFieldInput } from './AssetFieldInput'
import { LineGroupInput } from './LineGroupInput'
import { CalculatedFieldPreview } from './CalculatedFieldPreview'
import { calculationDisplay, isCalculatedDataType, isCalculatedValue } from '@/utils/calculation'
import { isLookupDataType, isLookupMulti, lookupChoices, lookupDisplayValue } from '@/utils/lookupValue'
import { previousReadingText, showsPreviousReading } from '@/utils/previousReading'
import { FormAssetCardSlot } from './FormAssetCardSlot'
import { assetDisplay, isAssetBlank, isAssetDataType, searchesWholePlant } from '@/utils/assetValue'
import { isUnitDataType, unitDisplay, unitIdOf, type UnitChoice } from '@/utils/unitValue'
import { UnitFieldInput } from './UnitFieldInput'
import { isFieldValueBlank } from '@/utils/formDataValidation'
import { identityScanConfig, scanFieldConfig } from '@/services/scan/scanFieldFill'
import { formatCoordinate, parseCoordinate } from '@/services/device/geolocation'
import { dateTimeBoundsError } from '@/utils/dateTimeBounds'
import { DateTimeFieldInput } from './DateTimeFieldInput'
import {
  isDateTimeDataType,
  isUsableDateTime,
  parseDateTimeEpoch
} from '@/utils/dateTimeValue'
import { formatJalaliDateTime } from '@/utils/formatDate'
import { attachmentIdsOf, attachmentKindForDataType } from '@/services/storage/attachments'
import type { FieldDefinition } from '@/types/sync'
import type { FormField, LogSheetEntryData } from '@/types'
import { normalizeFieldOptions, resolveOptionLabel } from '@/utils/fieldOptions'
import { isListedOption } from './choiceControl'
import {
  entryLimitError,
  evaluateFieldSeverity,
  optionSeverityMessage,
  readOnlyBandText,
  rateOfChangeSummaryFa,
  supportsSeverity,
  severityMessage,
  type FieldValidationSeverity
} from '@/utils/fieldValidation'
// Its own module because it IS the «does this field subscribe, and to what» decision, and that
// decision was wrong once in a way no test here could see. See gateSources.ts.
import { resolveGateSources, type GateWatchPlan } from './gateSources'
import { UnaskedAnswersNotice, WaitingField } from './WaitingField'
import {
  askedAnswers,
  dependencyOf,
  dependencyReasonFa,
  dependencySourceKeys,
  evaluateDependencies
} from '@/utils/fieldDependencies'
import { formLayoutSlots, type FormLayoutItem } from '@/utils/formLayout'

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** A `signature` field (backend roadmap §32) — matched case-insensitively, like the server. */
function isSignatureDataType(dataType: string | undefined): boolean {
  return (dataType ?? '').trim().toLowerCase() === 'signature'
}

/** A `location` class field — matched the same way the server does, case-insensitively. */
function isLocationDataType(dataType: string | undefined): boolean {
  return (dataType ?? '').trim().toLowerCase() === 'location'
}

/**
 * Translate a FieldDefinition into the FormField shape that DynamicFormField
 * understands. This is the adapter between the two representations.
 */
function toFormField(def: FieldDefinition, nameOverride?: string): FormField {
  const helperParts = [def.unit ? `واحد: ${def.unit}` : null].filter(Boolean)
  return {
    name: nameOverride ?? def.key,
    label: def.label,
    type: def.dataType,
    required: def.required,
    unit: def.unit,
    options: normalizeFieldOptions(def.validation?.options),
    helperText: helperParts.length > 0 ? helperParts.join(' · ') : undefined,
    helpText: def.helpText,
    allowCustom: def.validation?.allowCustom === true
  }
}

function formatReadOnlyValue(def: FieldDefinition, val: unknown): { value: string; unit?: string } {
  if (val === undefined || val === null || val === '') {
    return { value: '—' }
  }

  // A media value is a reference object, not something to stringify. This is the fallback for
  // read-only rendering without attachment context; with context the field renders previews.
  if (attachmentKindForDataType(def.dataType)) {
    const count = attachmentIdsOf(val).length
    return { value: count === 0 ? '—' : `${count} پیوست` }
  }

  if (isLocationDataType(def.dataType)) {
    return { value: formatCoordinate(val) || '—' }
  }

  if (isDateTimeDataType(def.dataType)) {
    const epoch = parseDateTimeEpoch(val)
    return { value: epoch == null ? '—' : formatJalaliDateTime(epoch) }
  }

  // A reference-list answer reads as the label it was recorded with, plus the server's verdict
  // when an item was retired or unknown — never looked up again, since the list may since have
  // been renamed or be off this device altogether (backend roadmap §31).
  if (isLookupDataType(def.dataType)) {
    return { value: lookupDisplayValue(val) ?? '—' }
  }

  if (isAssetDataType(def.dataType)) {
    return { value: assetDisplay(val) ?? '—' }
  }

  if (isUnitDataType(def.dataType)) {
    return { value: unitDisplay(val) ?? '—' }
  }

  if (def.dataType === 'lines') {
    const count = Array.isArray(val) ? val.length : 0
    return { value: count === 0 ? '—' : `${count} ردیف` }
  }

  if (isCalculatedDataType(def.dataType)) {
    return { value: isCalculatedValue(val) ? calculationDisplay(val) : '—', unit: def.unit }
  }

  const options = normalizeFieldOptions(def.validation?.options)

  if (def.dataType === 'checkbox') {
    return { value: val ? 'بله' : 'خیر' }
  }

  if (def.dataType === 'select' || def.dataType === 'multiselect') {
    // A typed answer (roadmap §31) is marked «دستی», as the panel marks it, so a reader can tell
    // what was chosen from the list from what an operator wrote in. Only with a vocabulary to
    // be outside of — a choice field with no options accepts anything.
    if (options.length > 0) {
      const items = Array.isArray(val) ? val : [val]
      const text = items
        .filter(v => v !== undefined && v !== null && String(v).trim() !== '')
        .map(v => (isListedOption(options, v) ? resolveOptionLabel(options, v) : `${String(v).trim()} · دستی`))
        .join('، ')
      return { value: text || '—' }
    }
    return { value: resolveOptionLabel(options, val) }
  }

  const text = Array.isArray(val) ? val.join('، ') : String(val)
  if (def.unit) {
    return { value: text, unit: def.unit }
  }
  return { value: text }
}

function readOnlyValueColor(severity: FieldValidationSeverity): string | undefined {
  if (severity === 'warning') return 'warning.main'
  if (severity === 'danger') return 'error.main'
  return undefined
}

/**
 * Build react-hook-form RegisterOptions from a FieldDefinition.
 * This is the single source of truth for dynamic validation rules.
 * All constraints come from FieldDefinition.validation — not hardcoded.
 */
export function buildValidationRules(def: FieldDefinition): RegisterOptions {
  const v = def.validation ?? {}

  // `required` cannot be used for media: the value is always an object once the control has
  // rendered, and an object is truthy even when it holds no ids. Count the ids instead.
  if (attachmentKindForDataType(def.dataType)) {
    return def.required
      ? { validate: value => attachmentIdsOf(value).length > 0 || 'این فیلد الزامی است' }
      : {}
  }

  // A reference-list answer is an object or an array; `required` would pass an empty array.
  // Judged by whether it names at least one code, as the server judges it.
  if (isLookupDataType(def.dataType)) {
    return def.required
      ? { validate: value => lookupChoices(value).length > 0 || 'این فیلد الزامی است' }
      : {}
  }

  if (isAssetDataType(def.dataType)) {
    return def.required
      ? { validate: value => !isAssetBlank(value) || 'این فیلد الزامی است' }
      : {}
  }

  if (isUnitDataType(def.dataType)) {
    return def.required ? { validate: value => unitIdOf(value) != null || 'این فیلد الزامی است' } : {}
  }

  if (def.dataType === 'lines') {
    const minimum = def.required || (def.validation?.minRows ?? 0) > 0
      ? Math.max(def.validation?.minRows ?? 0, def.required ? 1 : 0)
      : 0
    if (minimum === 0) return {}
    return {
      validate: value => {
        const answered = Array.isArray(value)
          ? value.filter(row => !isFieldValueBlank([row], 'lines')).length
          : 0
        return answered >= minimum || `حداقل ${minimum} ردیف لازم است`
      }
    }
  }

  // Same reason as media: a coordinate is an object, and an object is truthy even when it
  // holds nothing usable. Judge it by whether it parses into a real position.
  if (isLocationDataType(def.dataType)) {
    return def.required
      ? { validate: value => parseCoordinate(value) != null || 'این فیلد الزامی است' }
      : {}
  }

  if (isDateTimeDataType(def.dataType)) {
    return { validate: value => {
      if (def.required && !isUsableDateTime(value)) return 'این فیلد الزامی است'
      return dateTimeBoundsError(value, def.validation) ?? true
    } }
  }

  // A number's entry limit (backend roadmap §40) refuses the save, which is the whole point of
  // it: a value outside what is physically possible is a typing error, and the moment it is typed
  // is the one moment the operator can correct it. The server refuses the same value at sync with
  // VALIDATION_ERROR, so a build that skipped this would still store nothing wrong — it would only
  // move the refusal to the end of the round. Never for a field without a limit.
  const entryLimit = def.dataType === 'number'
    ? { validate: (value: unknown) => entryLimitError(value, v) ?? true }
    : {}

  return {
    required: def.required ? 'این فیلد الزامی است' : false,
    ...entryLimit,

    ...(v.minLength !== undefined && {
      minLength: { value: v.minLength, message: `حداقل ${v.minLength} کاراکتر لازم است` },
    }),
    ...(v.maxLength !== undefined && {
      maxLength: { value: v.maxLength, message: `حداکثر ${v.maxLength} کاراکتر مجاز است` },
    }),
    ...(v.pattern && {
      pattern: {
        value: new RegExp(v.pattern),
        message: 'فرمت وارد شده معتبر نیست',
      },
    }),
  }
}


/**
 * Read the validation error message for a (possibly nested) field name.
 * Handles flat names ("temperature") and dot-namespaced names ("assetId.temperature").
 */
function getError(errors: FieldErrors | undefined, fieldName: string): string | undefined {
  if (!errors) return undefined
  const parts = fieldName.split('.')
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let node: any = errors
  for (const part of parts) {
    if (!node || typeof node !== 'object') return undefined
    node = node[part]
  }
  return typeof node?.message === 'string' ? node.message : undefined
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

interface DynamicClassFormProps {
  /** Pre-loaded field definitions, sorted by order. Use useFieldDefinitions(classId). */
  fields: FieldDefinition[]
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  control: Control<any>
  errors?: FieldErrors
  /**
   * Optional prefix for field names in the react-hook-form value tree.
   * Use this when rendering multiple assets in a single form (LogSheet):
   *   fieldPrefix="asset-uuid" → field name becomes "asset-uuid.temperature"
   */
  fieldPrefix?: string
  /** When true, fields render as read-only display (no validation, no input). */
  readOnly?: boolean
  /** Values map for read-only display. Keys are FieldDefinition.key. */
  readOnlyValues?: Record<string, unknown>
  /**
   * Context an attachment field needs to bind captured media to the right place.
   * Log-sheet path: `logSheetLocalId`. Form path (carrier 3): `formSubmissionLocalId`.
   * Absent entirely — image/audio fields render as read-only.
   */
  attachmentContext?: {
    logSheetLocalId?: string
    logSheetServerId?: string
    formSubmissionLocalId?: string
    formSubmissionId?: string
    /**
     * Absent for the round's own questions — those belong to the sheet rather than to any asset
     * on it, and so does any photo answering one. Present for every per-asset form.
     * Form submissions never set this — forms are flat.
     */
    assetId?: string
  }
  /** Form whose asset fields should search. Absent on a log sheet, which has no asset questions. */
  formDefinitionId?: string
  /** Equipment fields whose author asked for the equipment's state or history under them (backend V92). */
  assetCardFields?: ReadonlySet<string>
  /** The units a field of type `unit` may name, as they came with the form (backend V92). */
  units?: UnitChoice[]
  /**
   * Where this form's signatures stand (backend roadmap §32): the server's verdicts and this
   * device's baselines, keyed by `owner` — `"sheet"` for the round's own questions, the asset id
   * for an asset's form — plus every asset's stored answers, which a ROUND-scope signature on the
   * round's questions also covers. Absent where nothing is known; the field then shows no verdict.
   */
  signatureContext?: SignatureContext
  /**
   * Previous accepted reading per parameter, already formatted by the server.
   * Shown beside the input. A future equipment catalogue belongs in the asset header,
   * not here.
   */
  previousReadings?: Record<string, string> | null
  /**
   * Parameters with a live alarm on this asset and its worst severity (backend V57 asset card).
   * A mark beside the field, so the operator reads that value with care before typing it.
   */
  alarmedFields?: Record<string, 'WARNING' | 'DANGER'>
  /**
   * Read-only instructions among the fields. Absent, the fields stay in field order.
   * An instruction is not a field and is not registered with the form.
   */
  layout?: FormLayoutItem[] | null
}

export interface SignatureContext {
  owner: string
  states?: Record<string, string>
  baselines?: Record<string, string>
  roundEntries?: LogSheetEntryData[]
}

/**
 * One signature field, with its verdict worked out from the answers **as they are in this form
 * right now** — so an answer changed in the same dialog after signing shows the warning before
 * anything is saved.
 *
 * Its own component because it watches the whole form (`useWatch` with no name), which
 * re-renders whatever does the watching on every keystroke. Kept here, that is this one small
 * component — never the form, and never a field that is not a signature.
 */
function SignatureFieldWithVerdict({
  def,
  fields,
  control,
  value,
  readOnly,
  readOnlyValues,
  attachmentContext,
  signatureContext,
  label,
  onChange
}: {
  def: FieldDefinition
  fields: FieldDefinition[]
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  control: Control<any>
  value: unknown
  readOnly: boolean
  readOnlyValues?: Record<string, unknown>
  attachmentContext: NonNullable<DynamicClassFormProps['attachmentContext']>
  signatureContext?: SignatureContext
  label: string
  onChange: (value: unknown) => void
}) {
  // Watches whenever the form is editable (backend roadmap §62, issue S-04). It used to be switched
  // off unless some field filtered a lookup by its parent — a condition copied from the parent
  // filter. A disabled `useWatch` keeps the values the form opened with, so the fingerprint taken
  // at signing missed everything answered since (a photo, a line row), and once the filing was
  // final and read from its stored answers the device showed «changed after signing» for a
  // signature nobody had invalidated — while a real change after signing was never flagged.
  const live = useWatch({ control, disabled: readOnly }) as Record<string, unknown> | undefined
  const answers = readOnly ? readOnlyValues : live
  const ownKeys = useMemo(
    () => fields.filter(f => f.dataType !== 'signature').map(f => f.key),
    [fields]
  )
  const scope = scopeOfValue(value, scopeOfField(def))
  const roundEntries = signatureContext?.roundEntries
  // Without the answers nobody is asked for: the save drops them, and a fingerprint that covered
  // one would then read as «changed after signing» (backend roadmap §84).
  const covered = askedAnswers(answers, fields)
  const fingerprint = () => coveredFingerprint(scope, covered, ownKeys, roundEntries)
  const key = signatureContext ? signatureKey(signatureContext.owner, def.key) : null
  const verdict = key
    ? signatureVerdict({
        scope,
        serverState: signatureContext?.states?.[key],
        localFingerprint: (value as { localFingerprint?: string } | null)?.localFingerprint,
        baseline: signatureContext?.baselines?.[key],
        current: fingerprint()
      })
    : undefined
  return (
    <SignatureFieldInput
      label={label}
      value={value}
      readOnly={readOnly}
      logSheetLocalId={attachmentContext.logSheetLocalId}
      logSheetServerId={attachmentContext.logSheetServerId}
      formSubmissionLocalId={attachmentContext.formSubmissionLocalId}
      formSubmissionId={attachmentContext.formSubmissionId}
      assetId={attachmentContext.assetId}
      fieldKey={def.key}
      onChange={onChange}
      scope={scopeOfField(def)}
      verdict={verdict}
      // The scope the field declares now — a fresh drawing is judged under today's definition.
      coveredFingerprint={() => coveredFingerprint(scopeOfField(def), covered, ownKeys, roundEntries)}
    />
  )
}

/**
 * One small mark under a parameter: the previous accepted reading, the frozen band, and whether a
 * live alarm is open on this parameter of this asset — the one fact that colours the mark itself,
 * because it should be seen without opening anything.
 * Further facts about this parameter belong in the same popover, not as more text
 * in the field itself. An equipment catalogue belongs in the asset header.
 */
function ParameterInfo({
  readings,
  fieldKey,
  dataType,
  band,
  rate,
  alarm
}: {
  readings?: Record<string, string> | null
  fieldKey?: string
  dataType?: string
  /** Frozen warning and danger text. Only the read-only view passes it; while filling, the hint under the field already says it. */
  band?: string | null
  /**
   * The rate-of-change limit (`rateOfChangeSummaryFa`). Passed in both views: no hint under the
   * field says it, and it is read against the previous reading this same popover shows.
   */
  rate?: string | null
  alarm?: 'WARNING' | 'DANGER'
}) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const previous = showsPreviousReading(dataType) ? previousReadingText(readings, fieldKey) : undefined
  const bandText = band?.trim() ? band.trim() : undefined
  const rateText = rate?.trim() ? rate.trim() : undefined
  if (!previous && !bandText && !rateText && !alarm) return null
  return (
    <Box sx={{ display: 'flex', justifyContent: 'flex-start' }}>
      <IconButton
        size="small"
        aria-label={alarm ? 'آلارم باز و اطلاعات این پارامتر' : 'اطلاعات این پارامتر'}
        data-parameter-alarm={alarm}
        onClick={event => setAnchor(event.currentTarget)}
        sx={{
          width: 36,
          height: 36,
          color: alarm === 'DANGER' ? 'error.main' : alarm === 'WARNING' ? 'warning.main' : 'text.secondary'
        }}
      >
        {alarm ? <WarningAmberIcon sx={{ fontSize: 18 }} /> : <InfoOutlinedIcon sx={{ fontSize: 18 }} />}
      </IconButton>
      <Popover
        open={Boolean(anchor)}
        anchorEl={anchor}
        onClose={() => setAnchor(null)}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
        transformOrigin={{ vertical: 'top', horizontal: 'right' }}
      >
        <Box sx={{ px: 1.5, py: 1.25, maxWidth: 280 }}>
          {alarm && (
            <Typography
              variant="body2"
              fontWeight={600}
              color={alarm === 'DANGER' ? 'error.main' : 'warning.main'}
              sx={{ mb: bandText || rateText || previous ? 1 : 0 }}
            >
              {alarm === 'DANGER' ? 'آلارم خطر باز روی این پارامتر' : 'آلارم هشدار باز روی این پارامتر'}
            </Typography>
          )}
          {bandText && (
            <Box sx={{ mb: rateText || previous ? 1 : 0 }}>
              <Typography variant="caption" color="text.secondary" display="block">
                محدوده
              </Typography>
              <Typography variant="body2" sx={{ mt: 0.25, whiteSpace: 'pre-line' }}>
                {bandText}
              </Typography>
            </Box>
          )}
          {rateText && (
            <Box sx={{ mb: previous ? 1 : 0 }} data-parameter-rate>
              <Typography variant="caption" color="text.secondary" display="block">
                تغییر مجاز
              </Typography>
              <Typography variant="body2" sx={{ mt: 0.25 }}>
                {rateText}
              </Typography>
            </Box>
          )}
          {previous && (
            <Box>
              <Typography variant="caption" color="text.secondary" display="block">
                قرائت قبلی
              </Typography>
              <Typography variant="body2" fontWeight={600} sx={{ mt: 0.25 }}>
                <Box component="bdi">{previous}</Box>
              </Typography>
            </Box>
          )}
        </Box>
      </Popover>
    </Box>
  )
}

function InstructionNote({ body }: { body: string }) {
  return (
    <Alert severity="info" icon={<InfoOutlinedIcon fontSize="small" />} sx={{ my: 1, whiteSpace: 'pre-wrap' }}>
      {body}
    </Alert>
  )
}

function hasAttachmentOwner(
  ctx: DynamicClassFormProps['attachmentContext']
): ctx is NonNullable<DynamicClassFormProps['attachmentContext']> {
  return !!(ctx?.logSheetLocalId || ctx?.formSubmissionLocalId)
}

/**
 * Mounted again when the answers that decide what is asked are other ones: `useWatch` keeps reading
 * the names it was first given.
 */
const NO_UNITS: UnitChoice[] = []

export function DynamicClassForm(props: DynamicClassFormProps) {
  const sources = useMemo(() => dependencySourceKeys(props.fields), [props.fields])
  return <ClassFormBody key={sources.join('|')} {...props} sources={sources} />
}

function ClassFormBody({
  sources,
  fields,
  control,
  errors,
  fieldPrefix,
  readOnly = false,
  readOnlyValues,
  attachmentContext,
  signatureContext,
  formDefinitionId,
  assetCardFields,
  units = NO_UNITS,
  previousReadings,
  alarmedFields,
  layout
}: DynamicClassFormProps & { sources: string[] }) {
  // Memoised, and that is load-bearing rather than tidy: `DynamicFormField` watches an ARRAY of
  // names built from the gate plan, and react-hook-form keys its subscription effect on that
  // array by reference. A plan rebuilt on every render would tear down and re-create one
  // subscription per gated field on every keystroke in the form.
  const liveAnswers = useWatch({ control, disabled: readOnly || !fields.some(f => f.validation?.lookupFilterByParent || f.dataType === 'lines') }) as Record<string, unknown> | undefined
  const answers = (fieldPrefix ? liveAnswers?.[fieldPrefix] : liveAnswers) as Record<string, unknown> | undefined
  const sorted = useMemo(() => [...fields].sort((a, b) => a.order - b.order), [fields])
  const slots = useMemo(() => formLayoutSlots(sorted, layout), [sorted, layout])
  const gatePlans = useMemo(() => {
    const out = new Map<string, GateWatchPlan | undefined>()
    for (const def of sorted) {
      if (def.key) out.set(def.key, resolveGateSources(def, sorted, fieldPrefix))
    }
    return out
  }, [sorted, fieldPrefix])

  // Only the answers something waits for, so a keystroke anywhere else does not re-render the form.
  const sourceNames = useMemo(
    () => sources.map(key => (fieldPrefix ? `${fieldPrefix}.${key}` : key)), [sources, fieldPrefix])
  const sourceValues = useWatch({
    control, name: sourceNames, disabled: readOnly || sources.length === 0
  }) as unknown[] | undefined
  const state = evaluateDependencies(sorted, readOnly
    ? readOnlyValues
    : Object.fromEntries(sources.map((key, i) => [key, sourceValues?.[i]])))

  if (slots.length === 0) {
    return (
      <Alert severity="info" sx={{ my: 1 }}>
        پارامتری برای این کلاس روی دستگاه یافت نشد. از منوی تنظیمات «همگام‌سازی پیکربندی» را
        اجرا کنید یا چند لحظه صبر کنید تا داده از سرور دریافت شود.
      </Alert>
    )
  }

  if (readOnly && readOnlyValues) {
    return (
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0 }}>
        {slots.map(slot => {
          if (slot.kind === 'note') return <InstructionNote key={`note-${slot.id}`} body={slot.body} />
          const def = slot.def
          const rawValue = readOnlyValues[def.key]

          if (!state.asked(def) && isFieldValueBlank(rawValue, def.dataType)) {
            return (
              <Box key={def.key} sx={{ py: 1.25, px: 0.5, borderBottom: '1px solid', borderColor: 'divider' }}>
                <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 0.75 }}>
                  {def.label}
                </Typography>
                <Typography variant="body2" color="text.secondary">پرسیده نشد</Typography>
              </Box>
            )
          }

          if (isSignatureDataType(def.dataType) && attachmentContext) {
            return (
              <FieldHelp key={def.key} id={def.key} helpText={def.helpText}>
              <Box sx={{ py: 1.25, px: 0.5, borderBottom: '1px solid', borderColor: 'divider' }}>
                <SignatureFieldWithVerdict
                  def={def}
                  fields={sorted}
                  control={control}
                  value={rawValue}
                  readOnly
                  readOnlyValues={readOnlyValues}
                  attachmentContext={attachmentContext}
                  signatureContext={signatureContext}
                  label={def.label}
                  onChange={() => {}}
                />
              </Box>
              </FieldHelp>
            )
          }

          const readOnlyKind = attachmentKindForDataType(def.dataType)
          if (readOnlyKind && hasAttachmentOwner(attachmentContext)) {
            return (
              <FieldHelp key={def.key} id={def.key} helpText={def.helpText}>
              <Box sx={{ py: 1.25, px: 0.5, borderBottom: '1px solid', borderColor: 'divider' }}>
                <AttachmentFieldInput
                  kind={readOnlyKind}
                  label={def.label}
                  value={rawValue}
                  readOnly
                  logSheetLocalId={attachmentContext.logSheetLocalId}
                  logSheetServerId={attachmentContext.logSheetServerId}
                  formSubmissionLocalId={attachmentContext.formSubmissionLocalId}
                  formSubmissionId={attachmentContext.formSubmissionId}
                  assetId={attachmentContext.assetId}
                  fieldKey={def.key}
                  onChange={() => {}}
                />
              </Box>
              </FieldHelp>
            )
          }

          if (isLocationDataType(def.dataType)) {
            return (
              <FieldHelp key={def.key} id={def.key} helpText={def.helpText}>
              <Box sx={{ py: 1.25, px: 0.5, borderBottom: '1px solid', borderColor: 'divider' }}>
                <LocationFieldInput
                  label={def.label}
                  value={rawValue}
                  onChange={() => {}}
                  readOnly
                />
              </Box>
              </FieldHelp>
            )
          }

          // Backend roadmap §64: the server's stored value, or — before the round reached the
          // server — the preview from this record's own answers.
          if (isCalculatedDataType(def.dataType)) {
            return (
              <FieldHelp key={def.key} id={def.key} helpText={def.helpText}>
              <Box sx={{ py: 1.25, px: 0.5, borderBottom: '1px solid', borderColor: 'divider' }}>
                <CalculatedFieldPreview
                  def={def}
                  siblings={sorted}
                  control={control}
                  storedValue={rawValue}
                  readOnlyValues={readOnlyValues}
                />
                <ParameterInfo
                  readings={previousReadings}
                  fieldKey={def.key}
                  dataType={def.dataType}
                  band={readOnlyBandText(def.dataType, def.validation)}
                  alarm={alarmedFields?.[def.key]}
                />
              </Box>
              </FieldHelp>
            )
          }

          // A line group is a list of row objects. The generic formatter would print that list
          // as `[object Object]`. The same table used while filling shows each parameter.
          if (def.dataType === 'lines') {
            return (
              <FieldHelp key={def.key} id={def.key} helpText={def.helpText}>
              <Box sx={{ py: 1.25, px: 0.5, borderBottom: '1px solid', borderColor: 'divider' }}>
                <LineGroupInput
                  label={def.label}
                  formId={formDefinitionId}
                  fieldKey={def.key}
                  validation={def.validation}
                  assetValue={readOnlyValues[def.validation?.assetFieldKey ?? '']}
                  attachmentContext={attachmentContext}
                  readOnly
                  value={rawValue}
                  onChange={() => {}}
                />
              </Box>
              </FieldHelp>
            )
          }

          const { value, unit } = formatReadOnlyValue(def, rawValue)
          // Type-aware: a chosen option can be the alert, so gating this on 'number' left a
          // read-only review showing a dangerous state in the same colour as a normal one.
          // `readOnlyValues` is the whole entry, so a state condition resolves here exactly as
          // the server resolved it at write time. Without it this review would redden a reading
          // the exception report calls clean — and a disagreement between the two reads as a bug
          // in the report, which is the surface people trust.
          const rangeSeverity = def.validation
            ? evaluateFieldSeverity(def.dataType, rawValue, def.validation, readOnlyValues)
            : 'ok'
          const isChoice = def.dataType === 'select' || def.dataType === 'multiselect'
          const rangeFeedback = isChoice
            ? optionSeverityMessage(rangeSeverity)
            : severityMessage(rangeSeverity)
          const valueColor = readOnlyValueColor(rangeSeverity)

          return (
            <Box
              key={def.key}
              sx={{
                py: 1.25,
                px: 0.5,
                borderBottom: '1px solid',
                borderColor: 'divider',
                borderRight: rangeSeverity !== 'ok' ? 3 : 0,
                borderRightColor:
                  rangeSeverity === 'danger'
                    ? 'error.main'
                    : rangeSeverity === 'warning'
                      ? 'warning.main'
                      : undefined,
                '&:last-child': { borderBottom: 'none' }
              }}
            >
              <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 0.75 }}>
                {def.label}
                {state.required(def) ? ' *' : ''}
              </Typography>
              {def.helpText ? (
                <Typography
                  component="p"
                  variant="caption"
                  color="text.secondary"
                  sx={{ whiteSpace: 'pre-line', mb: 0.75 }}
                >
                  {def.helpText}
                </Typography>
              ) : null}
              <Box sx={{ display: 'flex', alignItems: 'baseline', gap: 2, flexWrap: 'wrap' }}>
                <Typography
                  variant="body1"
                  fontWeight={600}
                  component="span"
                  sx={{ color: valueColor }}
                >
                  {value}
                </Typography>
                {unit && (
                  <Typography
                    variant="body2"
                    color="text.secondary"
                    component="span"
                    sx={{ borderRight: 1, borderColor: 'divider', pr: 2 }}
                  >
                    {unit}
                  </Typography>
                )}
              </Box>
              {rangeFeedback && (
                <Typography
                  variant="caption"
                  sx={{ color: valueColor, fontWeight: 600, display: 'block', mt: 0.5 }}
                >
                  {rangeFeedback}
                </Typography>
              )}
              <ParameterInfo
                readings={previousReadings}
                fieldKey={def.key}
                dataType={def.dataType}
                band={readOnlyBandText(def.dataType, def.validation)}
                rate={rateOfChangeSummaryFa(def.dataType, def.validation, def.unit)}
                alarm={alarmedFields?.[def.key]}
              />
            </Box>
          )
        })}
      </Box>
    )
  }

  /** One field as it stands now: `required` follows its condition, and one not asked for blocks nothing. */
  const renderInput = (def: FieldDefinition, fieldName: string, asked: boolean) => {
    const formField = toFormField(def, fieldName)
    const rules = asked ? buildValidationRules(def) : {}
    const error = getError(errors, fieldName)
    const gate = gatePlans.get(def.key)

    // Backend roadmap §64: shown, never typed — no Controller, so nothing is sent for it.
    if (isCalculatedDataType(def.dataType)) {
      return (
        <FieldHelp key={fieldName} id={fieldName} helpText={def.helpText}>
          <Box>
            <CalculatedFieldPreview def={def} siblings={sorted} control={control} fieldPrefix={fieldPrefix} />
            {/* The band too: a typed number has it in the hint under the field, this has none. */}
            <ParameterInfo
              readings={previousReadings}
              fieldKey={def.key}
              dataType={def.dataType}
              band={readOnlyBandText(def.dataType, def.validation)}
              alarm={alarmedFields?.[def.key]}
            />
          </Box>
        </FieldHelp>
      )
    }

    // A reference-list choice holds an object too — `{ code, label }` — and searches the
    // device's own copy of its list, or takes a code when the list is not here.
    if (isLookupDataType(def.dataType)) {
      return (
        <FieldHelp key={fieldName} id={fieldName} helpText={def.helpText}>
        <Controller
          name={fieldName}
          control={control}
          rules={rules}
          render={({ field: f }) => (
            <LookupFieldInput
              label={def.label + (def.required ? ' *' : '')}
              listCode={def.validation?.lookupList}
              parentCodes={lookupParentCodes(def, sorted, answers)}
              acceptsUnlistedCode={def.validation?.lookupAcceptsUnlistedCode === true}
              onlineOnly={def.validation?.capture === 'ONLINE'}
              scan={readOnly ? undefined : identityScanConfig(def)}
              multi={isLookupMulti(def.dataType)}
              value={f.value}
              onChange={f.onChange}
              error={error}
            />
          )}
        />
        </FieldHelp>
      )
    }

    if (def.dataType === 'lines') {
      return (
        <FieldHelp key={fieldName} id={fieldName} helpText={def.helpText}>
        <Controller
          name={fieldName}
          control={control}
          rules={rules}
          render={({ field: f }) => (
            <LineGroupInput
              label={def.label + (def.required ? ' *' : '')}
              formId={formDefinitionId}
              fieldKey={def.key}
              validation={def.validation}
              assetValue={answers?.[def.validation?.assetFieldKey ?? '']}
              attachmentContext={attachmentContext}
              readOnly={readOnly}
              value={f.value}
              onChange={f.onChange}
              error={error}
            />
          )}
        />
        </FieldHelp>
      )
    }

    if (isAssetDataType(def.dataType)) {
      return (
        <FieldHelp key={fieldName} id={fieldName} helpText={def.helpText}>
        <Controller
          name={fieldName}
          control={control}
          rules={rules}
          render={({ field: f }) => (
            <>
              <AssetFieldInput
                label={def.label + (def.required ? ' *' : '')}
                formId={formDefinitionId}
                logSheetId={attachmentContext?.logSheetServerId}
                fieldKey={def.key}
                onlineOnly={def.validation?.capture !== 'OFFLINE'}
                plantWide={searchesWholePlant(def.validation)}
                scan={readOnly ? undefined : identityScanConfig(def)}
                value={f.value}
                onChange={f.onChange}
                error={error}
              />
              {!readOnly && formDefinitionId && assetCardFields?.has(def.key) && (
                <FormAssetCardSlot formId={formDefinitionId} fieldKey={def.key} value={f.value} />
              )}
            </>
          )}
        />
        </FieldHelp>
      )
    }

    if (isUnitDataType(def.dataType)) {
      return (
        <FieldHelp key={fieldName} id={fieldName} helpText={def.helpText}>
        <Controller
          name={fieldName}
          control={control}
          rules={rules}
          render={({ field: f }) => (
            <UnitFieldInput def={def} units={units} value={f.value} onChange={f.onChange} error={error} />
          )}
        />
        </FieldHelp>
      )
    }

    // Neither media nor location goes through DynamicFormField: both hold an object
    // rather than a scalar, and both are captured from the device rather than typed.
    if (isLocationDataType(def.dataType)) {
      return (
        <FieldHelp key={fieldName} id={fieldName} helpText={def.helpText}>
        <Controller
          name={fieldName}
          control={control}
          rules={rules}
          render={({ field: f }) => (
            <LocationFieldInput
              label={def.label}
              required={def.required}
              value={f.value}
              onChange={f.onChange}
              error={error}
            />
          )}
        />
        </FieldHelp>
      )
    }

    if (isDateTimeDataType(def.dataType)) {
      return (
        <FieldHelp key={fieldName} id={fieldName} helpText={def.helpText}>
        <Controller
          name={fieldName}
          control={control}
          rules={rules}
          render={({ field: f }) => (
            <DateTimeFieldInput
              validation={def.validation}
              label={def.label}
              required={def.required}
              value={f.value}
              onChange={f.onChange}
              error={error}
            />
          )}
        />
        </FieldHelp>
      )
    }

    // Before the attachment branch: a signature IS an image for storage, and that branch
    // would hand the operator a camera for a field that wants a pen.
    if (isSignatureDataType(def.dataType) && attachmentContext) {
      return (
        <FieldHelp key={fieldName} id={fieldName} helpText={def.helpText}>
        <Controller
          name={fieldName}
          control={control}
          rules={rules}
          render={({ field }) => (
            <Box aria-invalid={!!error} sx={error ? { border: 1, borderColor: 'error.main', borderRadius: 1, p: 1 } : undefined}>
              <SignatureFieldWithVerdict
                def={def}
                fields={sorted}
                control={control}
                value={field.value}
                readOnly={false}
                attachmentContext={attachmentContext}
                signatureContext={signatureContext}
                label={def.label + (def.required ? ' *' : '')}
                onChange={field.onChange}
              />
              {error && <Typography variant="caption" color="error">{error}</Typography>}
            </Box>
          )}
        />
        </FieldHelp>
      )
    }

    const attachmentKind = attachmentKindForDataType(def.dataType)
    if ((isSignatureDataType(def.dataType) || attachmentKind) && !hasAttachmentOwner(attachmentContext)) {
      return (
        <FieldHelp key={fieldName} id={fieldName} helpText={def.helpText}>
        <Alert severity="info">
          برای ثبت «{def.label}» ابتدا پیش‌نویس را ذخیره کنید.
        </Alert>
        </FieldHelp>
      )
    }
    if (attachmentKind && hasAttachmentOwner(attachmentContext)) {
      return (
        <FieldHelp key={fieldName} id={fieldName} helpText={def.helpText}>
        <Controller
          name={fieldName}
          control={control}
          rules={rules}
          render={({ field }) => (
            <Box aria-invalid={!!error} sx={error ? { border: 1, borderColor: 'error.main', borderRadius: 1, p: 1 } : undefined}>
              <AttachmentFieldInput
                kind={attachmentKind}
                label={def.label + (def.required ? ' *' : '')}
                value={field.value}
                logSheetLocalId={attachmentContext.logSheetLocalId}
                logSheetServerId={attachmentContext.logSheetServerId}
                formSubmissionLocalId={attachmentContext.formSubmissionLocalId}
                formSubmissionId={attachmentContext.formSubmissionId}
                assetId={attachmentContext.assetId}
                fieldKey={def.key}
                onChange={field.onChange}
              />
              {error && <Typography variant="caption" color="error">{error}</Typography>}
            </Box>
          )}
        />
        </FieldHelp>
      )
    }

    return (
      <Box key={fieldName}>
      <DynamicFormField
        field={formField}
        control={control}
        error={error}
        rules={rules}
        // Every type that HAS a threshold, not just numbers. Gating this on 'number'
        // meant a select was handed no validation at all, so nothing coloured until
        // the entry was saved and reopened through the read-only path.
        rangeValidation={supportsSeverity(def.dataType) ? def.validation : undefined}
        // The siblings this field's condition reads, resolved HERE because this is the
        // component that holds the field list — and resolved case-insensitively, since the
        // server's key uniqueness is case-folded. Undefined for every ungated field.
        gateSources={gate?.names}
        gateKeys={gate?.keys}
        // Passed in rather than wrapped around: the scan icons belong inside the input so
        // the field keeps its label and its validation. An earlier version wrapped the
        // whole thing in a second Controller for the same name, which registered the field
        // twice and left it with no label at all.
        scan={readOnly ? undefined : (scanFieldConfig(def) ?? undefined)}
      />
      <ParameterInfo
        readings={previousReadings}
        fieldKey={def.key}
        dataType={def.dataType}
        rate={rateOfChangeSummaryFa(def.dataType, def.validation, def.unit)}
        alarm={alarmedFields?.[def.key]}
      />
      </Box>
    )
  }

  const unasked = sorted.filter(def => !state.asked(def) && !isCalculatedDataType(def.dataType))
  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2, py: 0.5, px: 0.5 }}>
      {slots.map(slot => {
        if (slot.kind === 'note') return <InstructionNote key={`note-${slot.id}`} body={slot.body} />
        const fieldName = fieldPrefix ? `${fieldPrefix}.${slot.def.key}` : slot.def.key
        const asked = state.asked(slot.def)
        const required = state.required(slot.def)
        const def = required === slot.def.required ? slot.def : { ...slot.def, required }
        if (dependencyOf(def)?.effect !== 'ENABLE') return asked ? renderInput(def, fieldName, true) : null
        return (
          <WaitingField key={fieldName} open={asked} reason={dependencyReasonFa(def, sorted, units)}>
            {renderInput(def, fieldName, asked)}
          </WaitingField>
        )
      })}
      {unasked.length > 0 && (
        <UnaskedAnswersNotice
          key={unasked.map(def => def.key).join('|')}
          fields={unasked}
          control={control}
          fieldPrefix={fieldPrefix}
        />
      )}
    </Box>
  )
}
