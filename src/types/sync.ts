/**
 * The shape every synced-down reference record carries.
 *
 * <p><b>These fields are the server's, not the device's.</b> They arrive filled in and are read,
 * never written locally — the only record type still using this base is `FieldDefinition`, which
 * reaches the device inside a log-sheet bundle and is never edited here.
 *
 * <p>They are kept because the server sends them and the device reads two of them:
 *
 *  - `id`       — the row's identity, and the tie-breaker in `dedupeByKey` (a numeric server id
 *                 beats a UUID left over from an older build).
 *  - `deleted`  — a soft-delete tombstone. `getFieldsForClass` filters on it, so a field the
 *                 server retired stops appearing on forms without the row having to vanish.
 *  - `version`, `synced`, `createdAt`, `updatedAt` — carried through, not acted on.
 *
 * <p>They used to mean more: a generic `Repository` stamped them on local mutations and queued
 * an outbox row for a push engine (`POST /api/sync/push`) that was never built and whose endpoint
 * does not exist server-side. That machinery has been removed; sync is the log-sheet batch and
 * the bundles, and nothing else.
 */
export interface SyncableRecord {
  id: string
  createdAt: number
  updatedAt: number
  version: number
  deleted: boolean
  synced: boolean
}

// ---------------------------------------------------------------------------
// Field definitions
// ---------------------------------------------------------------------------

/**
 * Every type a field definition on the device may carry, exactly as the server sends it.
 *
 * <p>Kept in step with the server's `FieldDataTypes.formLabels()`, which the form editor offers.
 * A class parameter is the smaller set (`FieldDataTypes.values()`): `asset` and `lines` are
 * form-only, and a class dropdown must not offer them. Form snapshots are stored in this same
 * `FieldDefinition`, so the union has to include them or a form field would not type-check.
 *
 * <p>This union used to stop at `textarea` while real bundles carried `image`, `audio`, `video`
 * and `location` — so the types said a media field was impossible while the app was rendering
 * one. Harmless only because every media branch tests the value through a helper that takes a
 * `string`; a `case 'image'` written against this union would have been rejected as unreachable,
 * and a "dead branch" cleanup would have deleted working code.
 */
export type FieldDataType =
  | 'number'
  | 'text'
  | 'select'
  | 'multiselect'
  | 'checkbox'
  | 'textarea'
  | 'image'
  | 'audio'
  | 'video'
  | 'location'
  // A calendar instant — Jalali on the tablet, stored as { type, epochMs }
  // (utils/dateTimeValue.ts). Distinct from any legacy free-text date an older build may carry.
  | 'datetime'
  // Backend roadmap §32: a drawing that vouches for the other answers of its form. Stored as an
  // IMAGE attachment; the signer and the hash are stamped by the server (utils/signatureValue.ts).
  | 'signature'
  // Backend roadmap §31 Phase 2: a choice from a reference list (personnel, contractors). The
  // value is `{ code, label, state }` (one) or an array of them (many) — never a string, which is
  // why these are types of their own: every reader must know which shape to expect. See
  // utils/lookupValue.ts and services/lookups.
  | 'lookup'
  | 'lookupmulti'
  // One piece of equipment. The stored answer is an object the server stamps
  // ({ assetId, code, label, tag, resolution }), never a bare string. A class parameter
  // cannot be this type: it already belongs to the asset being read.
  | 'asset'
  // One operational unit, on an ad-hoc form only (backend V92): `{ type, unitId, code, name }`.
  | 'unit'
  // One repeating group on an ad-hoc form. The value is an ordered list of row objects.
  // A class parameter and a log-sheet question are never this type.
  | 'lines'
  // Backend roadmap §64: a value the SERVER computes from number fields of the same owner and
  // constants (`validation.calculation`). Never typed and never sent; the tablet shows a live
  // preview (utils/calculation.ts) and, after sync, the stored `{ type, value, state, … }`.
  | 'calculated'

export interface LineColumn {
  key: string
  label?: string
  dataType: string
  required?: boolean
  followsParameter?: boolean
  /** Operator hint for this column. Plain text; omitted when the column has none. */
  helpText?: string
  /** Column rules. Not a full field validation: a column cannot contain another group. */
  validation?: {
    lookupList?: string
    capture?: 'ONLINE' | 'OFFLINE'
    assetCoverage?: 'HIERARCHY' | 'TEMPLATES' | 'BOTH'
    /** As on a field: search every active asset in the plant while connected (backend V56). */
    onlineAssetSearchScope?: 'ALL_ACTIVE'
    options?: Array<string | { value: string; label: string }>
  }
}

export interface FieldValidationRange {
  min?: number
  max?: number
}

/** The operators a state gate may compare with. Mirrors the server's `FieldGateOperators`. */
export type FieldGateOperator =
  | 'in'
  | 'notIn'
  | 'gt'
  | 'gte'
  | 'lt'
  | 'lte'
  | 'answered'
  | 'notAnswered'

/**
 * Which state of the asset a condition is about — read from ANOTHER answer on the same entry.
 *
 * `field` is matched case-insensitively (the server's key uniqueness is already case-folded);
 * the compared `values` are trimmed and case-SENSITIVE, like every other option comparison here.
 */
export interface FieldStateGate {
  field?: string
  op?: FieldGateOperator | string
  values?: string[]
  value?: number | string
}

/**
 * One state of the asset, and the thresholds that apply in it.
 *
 * A condition with no thresholds of its own gates the field's OWN bands — which is what the
 * panel's single-gate editor writes, and the common case by far. One that declares any of the
 * four states them completely: a key it omits is absent in this state, not inherited.
 */
export interface FieldStateCondition {
  when?: FieldStateGate
  warning?: FieldValidationRange
  danger?: FieldValidationRange
  warningOptions?: string[]
  dangerOptions?: string[]
}

/** One operand of a formula: a number field of the same owner, or a constant decimal string. */
export type CalculationOperand = { field: string } | { const: string } | string

/** One operation inside a formula of the second form (backend roadmap §85). */
export interface CalculationExpression {
  op: CalculationOp
  operands: Array<CalculationOperand | { group: CalculationExpression }>
  /** Empty inputs are left out as long as `minAnswered` of them are answered. */
  skipEmpty?: boolean
  minAnswered?: number
}

export type CalculationOp = 'sum' | 'subtract' | 'multiply' | 'divide' | 'min' | 'max' | 'average'

/** `validation.calculation` — see backend `CalculationSpec`. */
export interface CalculationFormula {
  v?: number
  /** `grouped` is the second form: the operations are in `expr`, not in `operands`. */
  op: CalculationOp | 'grouped'
  scale?: number
  operands?: CalculationOperand[]
  expr?: CalculationExpression
}

/**
 * Another answer of the same page that a field waits for (backend `domain/FieldDependency`).
 * `severity` is judged on that answer's own band; its values are OK, WARNING and DANGER.
 */
export interface FieldDependency {
  v?: number
  effect: 'SHOW' | 'ENABLE' | 'REQUIRE'
  match?: 'ALL' | 'ANY'
  when: Array<{ field: string; op: string; values?: string[]; value?: string | number }>
}

export interface FieldValidation {
  /** @deprecated legacy — treated as warning range by backend */
  min?: number
  /** @deprecated legacy — treated as warning range by backend */
  max?: number
  warning?: FieldValidationRange
  danger?: FieldValidationRange
  minLength?: number
  maxLength?: number
  /** Regex string — converted to RegExp at runtime for react-hook-form */
  pattern?: string
  options?: Array<{ value: string; label: string }>
  /**
   * Which of `options` are a warning / a danger when chosen.
   *
   * The polarity is the opposite of `warning`/`danger` above: a range is something a reading
   * must stay inside, these are the choices that ARE the alert. Plain strings compared against
   * the option values, trimmed and case-SENSITIVELY, exactly as the server's submit-time
   * allow-list does.
   *
   * Additive on purpose: a build of this app that ignores them stores the same data, because
   * the server recomputes `max_severity` from its own copy on every write. It simply paints
   * nothing — which is how the per-asset override itself shipped. They ARE threaded through
   * `FieldValidationSupport.build(...)` on the server, so unlike `allowNegative` below they
   * survive a field edit.
   */
  warningOptions?: string[]
  dangerOptions?: string[]
  /**
   * WHEN the thresholds above apply — a state condition.
   *
   * «The current must be above the no-load threshold» is true of a running pump and meaningless
   * for a stopped one, and no band can say that: a danger minimum of zero does nothing at all
   * (the interval is closed, so `0 < 0` is false) and a real threshold fires on every standby
   * machine. The state lives in a DIFFERENT answer on the same entry, which is why this is a
   * cross-field rule and not another bound. ISA-18.2 calls the result «suppressed by design».
   *
   * Evaluation order — see `utils/fieldValidation.ts`, which must stay identical to the
   * server's `FieldValidationSupport`:
   *   1. absent or unreadable → judged exactly as before this key existed;
   *   2. the first condition whose `when` holds decides;
   *   3. none holds → `ok`, suppressed. The value is still stored, still synced, still
   *      reported — only the judgement is withheld, so the operator never has to leave a box
   *      empty to avoid a false alert.
   *
   * Additive, like `warningOptions`: a build of this app that ignores it stores the same data,
   * because the server recomputes `max_severity` from its own copy on every write. What it gets
   * wrong is only the live colouring — it would paint a stopped pump red while the server
   * records OK — which is why the device half ships with the panel half rather than after it.
   */
  conditions?: FieldStateCondition[]
  /** When this field is asked at all (backend roadmap §84); see `utils/fieldDependencies.ts`. */
  dependsOn?: FieldDependency
  /**
   * The rate-of-change limit (backend V40): the largest absolute change from the previous
   * accepted reading of the same asset and parameter. The server judges it — a larger jump is
   * recorded as DANGER — so the app only shows it, in the parameter's info mark.
   */
  rateOfChange?: { maxDelta?: number }
  /**
   * How this `text` / `number` field may be filled from a label instead of typed.
   *
   * **Not the round's `scanMode`.** That one says how the operator reaches an *asset*; this says
   * how one *question* may be answered on an asset they already have open. A round whose
   * `scanMode` is `NONE` can still carry a field that wants a barcode, and a scan here must
   * never run through `matchLogSheetEntryByTag` (it answers "which asset is this?" and would
   * reject every correct nameplate read) nor change `filledVia`, which records how the entry
   * was reached.
   *
   * Absent means the field is typed, which is every field that existed before this did.
   * `manual` is **true unless explicitly false** — the safe direction, because a blob this
   * build cannot read must still leave the operator a way to fill the form.
   *
   * Threaded through `FieldValidationSupport.build(...)` on the server, so unlike
   * `allowNegative` below it survives an edit of the field.
   */
  scan?: {
    sources?: Array<'NFC' | 'QR' | 'BARCODE'>
    manual?: boolean
  }
  /**
   * A `select` / `multiselect` that accepts an answer which is NOT one of its `options`
   * (backend roadmap §31, phase 1). Stored only when true; only a literal `true` opens it, so a
   * blob this build cannot read stays the narrower list.
   *
   * The typed answer is stored exactly where a chosen option would be — a string, or an element
   * of the array — so nothing in sync, merge or revisions changes shape. «Was it typed?» is
   * answered at read time by «is it in the options». It is never a warning or a danger, and the
   * server is the boundary: it accepts one only for a field whose frozen definition says so.
   *
   * Searching a long list is NOT this flag: it is automatic above a threshold
   * (`components/forms/choiceControl.ts`) because it changes nothing the server accepts.
   *
   * Threaded through `FieldValidationSupport.build(...)` on the server, so it survives an edit of
   * the field.
   */
  allowCustom?: boolean
  /**
   * What a `number` answer may be AT ALL (backend roadmap §40) — `{ min, max }`, either optional.
   *
   * **Not a band.** `warning` / `danger` say what is normal: a value outside them is stored and
   * judged. This says what is possible — a count out of a fixed total, a dial's printed scale —
   * and a value outside it is a typing error, so it is **refused at entry**: the form will not
   * save it (`buildValidationRules`), and the server refuses it at sync with `VALIDATION_ERROR`,
   * the one outcome that opens correct-and-resubmit. It never colours anything and never reaches
   * severity.
   *
   * Read defensively by `utils/fieldValidation.ts#entryRange`: absent, malformed or inverted is
   * «no limit», because a limit nothing can satisfy is a field nobody can fill. Overridable per
   * asset (`AssetFieldOverride.entryRange`). Threaded through `FieldValidationSupport.build(...)`
   * on the server, so it survives an edit of the field.
   */
  entryRange?: FieldValidationRange
  /**
   * A calculated field's formula (backend roadmap §64) — frozen with the definition. Read by
   * utils/calculation.ts for the preview only; the server computes the stored value.
   */
  calculation?: CalculationFormula
  /**
   * Only whole numbers may be entered (backend roadmap §40). Stored only when true; only a
   * literal `true` turns it on. Refused at entry like `entryRange`, and the keypad drops the
   * separator. On the class only — never per asset.
   */
  integerOnly?: boolean
  /**
   * Which reference list a `lookup` / `lookupmulti` field draws from — the list's code (backend
   * roadmap §31 Phase 2). The items are never in the definition: they arrive once per device
   * through `GET /api/lookups/{code}/items`, for the lists `context.requiredLookups` names.
   */
  lookupFilterByParent?: boolean
  lookupParentList?: string
  dateTimeRange?: { min?: number; max?: number }
  dateTimeRelative?: { beforeMinutes?: number; afterMinutes?: number }
  lookupList?: string
  /**
   * ONLINE means a lookup is searched live and left out of the device lease. Absent keeps
   * today's lease. An asset field downloads a directory only when this is OFFLINE.
   */
  capture?: 'ONLINE' | 'OFFLINE'
  /** An equipment field of a form: the equipment's present state, its earlier records (backend V92). */
  showAssetState?: boolean
  showAssetHistory?: boolean
  /**
   * Equipment an asset field may name. The offline copy always uses this value; online search
   * uses it too unless onlineAssetSearchScope widens it.
   */
  assetCoverage?: 'HIERARCHY' | 'TEMPLATES' | 'BOTH'
  /**
   * ALL_ACTIVE: while the site server answers, search and scan cover every active asset in the
   * plant (backend V56, roadmap §58 A). The offline copy keeps assetCoverage. Absent keeps it too.
   */
  onlineAssetSearchScope?: 'ALL_ACTIVE'
  /** The units a `unit` field offers: `ALL`, or a list of ids. Their names are `units` of the form itself. */
  unitChoices?: 'ALL' | Array<number | string>
  /** With an offline asset field, also keep class parameters and bands on the tablet. */
  assetIncludeDefinitions?: boolean
  /** Repeating group. FREE rows, or ASSET_PARAMETERS bound to a header asset field. */
  lineKind?: 'FREE' | 'ASSET_PARAMETERS'
  assetFieldKey?: string
  minRows?: number
  maxRows?: number
  columns?: LineColumn[]
  /**
   * The picker may record a code its list does not offer (backend roadmap §31, «A code the device
   * copy does not have yet»): when a search finds nothing, one explicit row «استفاده از کد «…»».
   * Only a literal `true` turns it on. It changes what the field OFFERS — the server accepts and
   * flags an unknown code whatever this says, and code-only entry (no list on the device) is on
   * for every lookup field regardless.
   */
  lookupAcceptsUnlistedCode?: boolean
  /*
   * `allowNegative` used to live here. It is gone, and not just unused: the backend never had the
   * concept, the web panel could not set it, and `FieldValidationSupport.build(...)` rebuilds this
   * object from scratch on every field save with only `options`, `warning` and `danger` — so a key
   * added by hand to the database vanished at the next edit. Every number field is signed now; the
   * ranges below decide severity, never what may be typed. See utils/fieldValidation.ts.
   */
}

/**
 * A single parameter slot on an asset class — one column of the form an operator fills.
 *
 * <p>Server-owned. Each sheet carries its own frozen snapshot of the fields it was generated
 * with, so two sheets of the same class can legitimately disagree; the shared table here is the
 * fallback for sheets saved before that snapshot existed.
 */
export interface IssuedEntrySchema {
  version: 1
  filtered: boolean
  definitions: FieldDefinition[][]
  byAsset: Record<string, number>
}

export interface FieldDefinition extends SyncableRecord {
  bindingId?: string
  classId: string
  key: string           // machine key  — e.g. "temperature"
  label: string         // display label — e.g. "دمای خروجی"
  dataType: FieldDataType
  unit?: string
  /** Operator hint frozen with the definition. Omitted when the field has none. */
  helpText?: string
  required: boolean
  validation?: FieldValidation
  order: number         // display order within the class (0-based)
}

/**
 * One asset's frozen override, as `log_sheets.field_overrides_snapshot` carries it.
 *
 * `RANGES_ONLY` may only replace `warning` / `danger`; `FULL` may also add a field, drop one
 * with `removed`, or relabel it. The mode is stored rather than inferred because the two are
 * not distinguishable from the keys alone, and guessing would make a removed field reappear.
 */
export interface AssetFieldOverrideSnapshot {
  source?: 'RANGES_ONLY' | 'FULL'
  fields?: Record<string, AssetFieldOverride>
}

export interface AssetFieldOverride {
  warning?: FieldValidationRange | null
  danger?: FieldValidationRange | null
  /**
   * This machine's own state condition — allowed in BOTH modes, like the option severities and
   * for the same reason: it says *when* a threshold is judged, which is part of the threshold.
   *
   * `null` means «this machine has no condition», which drops the class's gate rather than
   * inheriting it. Replaced whole, never merged: a condition list is an ordered first-match
   * statement and merging two would produce an order nobody wrote.
   */
  conditions?: FieldStateCondition[] | null
  /**
   * This machine's own rate-of-change limit (backend V41), in both modes — the server reads it
   * through `AssetFieldResolver.PER_ASSET_KEYS`. `null` means «no rate limit on this machine».
   * The app only shows it (the info mark); the server judges the jump.
   */
  rateOfChange?: { maxDelta?: number } | null
  /** FULL only: this field does not apply to this asset. */
  removed?: boolean
  label?: string
  unit?: string
  dataType?: string
  /*
   * The three below are FULL-only too, and the web panel's form does not yet post any of them —
   * but the server's override sanitiser allows all three and `AssetFieldResolver` reads all
   * three, so a value reaching the database by any other route (the integration API, a hand
   * edit) WOULD change the form the web renders. A client that ignored them would then show a
   * different form from the one the server validates against, on the same asset. Mirrored here
   * so the two cannot diverge rather than because something writes them today.
   */
  required?: boolean
  sortOrder?: number | string
  options?: Array<{ value: string; label: string }> | null
  /**
   * This asset's own alerting options, replacing the class's list wholesale.
   *
   * Carried under `RANGES_ONLY` as well as `FULL`: which choices mean trouble on a
   * particular machine is a threshold, not structure, so the class keeps owning the
   * vocabulary. An explicit empty array means "this machine has no such list", which is a
   * decision and not the same as inheriting the class's.
   */
  warningOptions?: string[] | null
  dangerOptions?: string[] | null
  /**
   * What can be entered at all on THIS machine (backend roadmap §40) — allowed in both modes,
   * because the bound so often belongs to the asset: an 8-lamp and a 32-lamp panel of one class.
   * `null` means «no limit on this asset», which drops the class's rather than inheriting it.
   * `integerOnly` is never here: it stays on the class.
   */
  entryRange?: FieldValidationRange | null
  /**
   * Which reference list a FULL-added `lookup` / `lookupmulti` draws from — the list's code.
   * Structure, not a threshold: only meaningful on a field this asset invented (the class's
   * own lookup already carries the list on its definition). Mirrored from the server's
   * override so `sheetFieldDefinitions.added` can build a picker that actually has a list.
   */
  lookupFilterByParent?: boolean
  lookupParentList?: string
  dateTimeRange?: { min?: number; max?: number }
  dateTimeRelative?: { beforeMinutes?: number; afterMinutes?: number }
  lookupList?: string
  /** Whether the picker offers «use this code» when search finds nothing (roadmap §31). */
  lookupAcceptsUnlistedCode?: boolean
}

// ---------------------------------------------------------------------------
// Attributes
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Outbox
// ---------------------------------------------------------------------------


// ---------------------------------------------------------------------------
// Sync metadata
// ---------------------------------------------------------------------------

/**
 * Key-value store for sync engine state.
 * Primary entry: key='lastSeq', value=<last sequence received from server>.
 *
 * // SYNC ENGINE HOOK — src/services/sync/pull.ts will:
 *   1. Read lastSeq from this table.
 *   2. GET /api/sync/changes?since=<lastSeq>.
 *   3. Apply changes locally, then update lastSeq.
 */
export interface SyncMeta {
  key: string
  value: unknown
}
