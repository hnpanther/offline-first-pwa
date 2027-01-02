# Synchronisation

How data moves between the tablet and the server, in what order, and what happens when each
step fails.

**Code:** [`src/services/sync/`](../src/services/sync/) — `index.ts` (the manager),
`pullBootstrap.ts`, `pullInbox.ts`, `logSheetSync.ts`, `attachmentSync.ts`,
`formDraftSync.ts`, `formSubmitSync.ts`, `formCatalogSync.ts`, `formHistorySync.ts`,
`mergeLogSheetBundle.ts`, `cleanupLogSheets.ts`, `cleanupFormSubmissions.ts`

---

## The shape of it

```
        PULL (server → device)                 PUSH (device → server), in order

  GET /api/bootstrap                         1. POST /api/log-sheets/progress
      units + the FILL-able form lease           open rounds, best-effort
  GET /api/log-sheets/inbox                  2. POST /api/forms/drafts
  GET /api/log-sheets/{id}/bundle                best-effort; log sheets do not wait
  GET /api/forms                             3. POST /api/log-sheets/batch
  GET /api/form-submissions/changes          4. POST /api/nfc-fault-reports/batch
                                             5. POST /api/attachments
                                                this form's files, while the row is DRAFT
                                             6. POST /api/forms/submit
                                             7. POST /api/attachments
                                                a round's files; shared pass, after the batch
```

Log-sheet push order is the same as before forms existed: progress, then the batch, then fault
reports, then the shared attachment pass. Form drafts sit with progress, outside that try. A
form's own files are uploaded inside the final lane, while the server row is still a draft, and
that lane does not carry a round's photos. The lookup download after the inbox merge is one call,
and the set is only the assigned rounds' lists union the FILL-able forms' lists.

Two rules hold the whole design together:

1. **The device is the source of truth for work it performed.** A reading taken in the field
   exists whether or not the server has heard of it. Sync is delivery, not authorisation.
2. **Every push is idempotent.** Each item carries a `clientActionId` the device mints. A
   request that times out and is retried is applied once. Without this, a flaky link produces
   duplicate history, which is unrecoverable.

---

## Per-asset warning and danger bands

A band belongs to a machine as often as to a class — one pump's ampere range is not another's.
The bundle also carries `entries[].previousReadings`: the previous accepted value of each
number, select or multiselect, already formatted (`value · jalali time`). It is display only.
The fill screen keeps it behind a small info mark under the field. On a finished round that
mark also shows the frozen warning and danger band. A number with a rate-of-change limit
(`validation.rateOfChange.maxDelta`, backend V40) shows it in the same mark in both views —
`rateOfChangeSummaryFa`, the panel's own words — because no hint under the field says it and it is
read against the previous reading beside it. An asset's own limit (backend V41) is applied by
`overrideValidation` like a band; before 2026-12-13 it was dropped there (backend AGENTS.md #285).
The upload
does not send it back. A value recorded after this bundle was downloaded stays as it was until
the next sync. Opening the field offline uses what the last bundle brought; if none was ever
fetched, the line is absent. An equipment catalogue (a description and pictures of the asset)
is not part of this map — when it exists it belongs in the asset header, and these lines stay
on the parameter.

The bundle carries that as `sheet.fieldOverridesSnapshot`, beside the field definitions and
frozen at the same moment:

```json
{ "4711": { "source": "RANGES_ONLY", "fields": { "Ampere": { "warning": { "min": 18, "max": 42 } } } } }
```

Keyed by **asset id as a string**, then by field key. It is a **delta**: only the fields that
actually differ from the class appear, and an asset that overrides nothing is absent entirely,
as is the whole key on a sheet where nobody overrides anything. Carrying whole definitions per
asset would put ~135 KB on a 47-entry sheet instead of ~11 KB, on every fetch.

`source` is the asset's mode when the sheet was raised. `RANGES_ONLY` may only replace
`warning` and `danger`; `FULL` may additionally add a field, drop one with `"removed": true`,
or relabel it. It is stored rather than inferred because the two are not distinguishable from
the keys alone.

**This is for display.** The server recomputes `max_severity` and `breached_fields` from its own
copy of the same snapshot on every write — the mobile batch merge and the web fill both — and
it never reads severity, or even `classId`, from what the client posts. So a build of this app
that ignores the key stores exactly the same data; it simply colours a field by its class's
range instead of its own. Apply it through `sheetFieldDefinitions(sheet, classId, fallback,
assetId)` and nowhere else.

**Sub-classes change nothing here.** An asset class may have a parent; the asset points at the
leaf through its ordinary `classId`, and the server flattens the inheritance before freezing
the snapshot, so `fd.classId === entry.classId` keeps matching.

### Storing it is a separate step from applying it

`applyLogSheetBundle` does **not** spread the server's sheet onto the stored record — it copies
a named list of fields, across four branches (new sheet, plain refresh, `reset-draft`,
`mark-synced`). `fieldOverridesSnapshot` has to be in all four, and for a long time it was in
none: the column was correct in the database, correct on the wire, and absent on the tablet,
so every asset resolved to its class's bands no matter what the panel said.

It is patched only when the payload actually carries entries, on the same rule as
`fieldDefinitions`: an absent or empty key means *this payload says nothing*, and a sheet's
snapshot is written once at generation and never cleared, so keeping what the device already
holds is never the stale answer.

### A choice field's threshold is its options, not a range

A `select` or `multiselect` definition may carry `warningOptions` and `dangerOptions` beside
`options` — the choices that *are* the alert:

```json
{ "options": ["OF", "ON", "Idle"], "warningOptions": ["Idle"], "dangerOptions": ["OF"] }
```

The polarity is the opposite of `warning`/`danger`: a number must stay *inside* its band, an
option raises the alert by being chosen. Resolve severity through
`evaluateFieldSeverity(dataType, value, validation)` and nowhere else — it dispatches on the
type, and the numeric-only function it replaced answers `ok` for every select.

Three things must match the backend exactly. The server recomputes `max_severity` from its own
copy on every write, so a looser rule here does not corrupt data — it tells an operator a
reading is fine that comes back as a danger, which costs a second trip to the equipment:

| Rule | Why |
|---|---|
| A `multiselect` takes the **worst** chosen option | one dangerous tick among five safe ones is a danger |
| Matching is trimmed but **case-sensitive** | the server's submit-time allow-list is, so a looser match would accept a reading the server then rejects |
| No severities means never an alert | adding a vocabulary must not raise one on its own |

Both keys also arrive in a **per-asset** override, under `RANGES_ONLY` as well as `FULL`: which
choices mean trouble on one machine is a threshold, not structure, so the class keeps owning the
vocabulary. An explicit `null` or empty array means "this machine marks nothing", which is a
decision and not the same as inheriting.

The fill form colours a `select` by outlining the control and a `multiselect` by colouring
**each checkbox according to its own option**, which is the more useful answer when several
choices are visible at once.

### A threshold may apply only in one state of the asset

A `number`, `select` or `multiselect` definition may carry a `conditions` list: thresholds judged
only while **another answer on the same entry** says so.

```json
{
  "danger": { "min": 4.5, "max": 34.8 },
  "conditions": [ { "when": { "field": "status", "op": "in", "values": ["روشن"] } } ]
}
```

«جریان کمتر از ۴٫۵ خطر است» is true of a running pump and meaningless for a stopped one, and no
band can say it: a minimum of zero never fires (the interval is closed, `0 < 0` is false) and a
real threshold alerts on every standby machine. ISA-18.2 calls the result *suppressed by design*.

The evaluation order, which `utils/fieldValidation.ts` mirrors from the server's
`FieldValidationSupport` **exactly**:

| Stored shape | Verdict |
|---|---|
| no `conditions` key, or one that is not a list of objects | judged exactly as before this key existed |
| the first condition whose `when` holds | judged by **that** condition's thresholds; one declaring none of the four threshold keys gates the field's own bands, which is what the panel writes |
| no condition holds | `ok`, suppressed — the value is still **stored and synced**, so nothing has to be left blank |

`when` is a closed operator set: `in` / `notIn` take `values`, `gt` / `gte` / `lt` / `lte` take
`value`, `answered` / `notAnswered` take neither. An operator this build does not know, a
malformed gate, or a sibling with no answer each mean «does not hold» — which falls through to
the next condition and, failing that, suppresses the field. **Never an alert.**

Two rules that must match the backend, for the same reason as the option severities above:

| Rule | Why |
|---|---|
| The gate's **field key** is matched case-insensitively | the server's key uniqueness is already case-folded, and a case-sensitive lookup would make a correct gate never match — a danger band that judges nothing |
| The gate's compared **values** are trimmed and case-**sensitive** | the submit-time allow-list is, so a looser match would gate on a spelling the server refuses to store |

`conditions` also arrives in a **per-asset** override, under `RANGES_ONLY` as well as `FULL`, and
is **replaced whole** rather than merged — it is an ordered first-match statement. An explicit
`null` means «this machine has no condition», which drops the class's gate instead of inheriting
it.

Unlike the bands, this one is **not** display-only in effect: a build that ignored it would paint
a stopped pump red while the server records `ok`, on the same reading. The device half therefore
ships with the panel half.

It costs no extra subscription. `DynamicFormField` already watched its own value to colour it, and
the gate's parameters ride in that same watch — `name: [field.name, ...gateSources]`, with the
field's own value first. Only the one or two parameters a gate names are watched, never the whole
entry, and `forms/gateSources.ts` resolves which those are (case-insensitively, since the server's
keys are case-folded). The hint line under the field states the condition («فقط وقتی …»), because
a band shown without it reads as the whole rule.

### What `FULL` changes beyond colour

`RANGES_ONLY` really is display only. `FULL` is not: it adds and removes fields, so it changes
**which inputs the form has** and therefore the N-of-M completion badge. Both the fill dialog
and the badge resolve through `sheetFieldDefinitions(sheet, classId, fallback, assetId)` so
they cannot disagree — a badge reading «۲ از ۲» over a form with three inputs is a badge
telling the operator to submit an unfinished round.

The merge also honours `required`, `sortOrder` and `options` on a `FULL` override. Nothing
writes them today — the web panel's form does not post them — but the server's override
sanitiser allows them and `AssetFieldResolver` reads them, so a value arriving by any other
route must not produce one form on the web and another on the tablet.

### A field may wait for another answer (backend roadmap §84, 2026-12-31)

`validation.dependsOn` arrives inside the frozen definition of the round or the form, so it needs no store and no pull of its own.
`fieldDependencies.ts` decides which fields are asked. What is not asked is left out of the saved answers, so neither the progress
report nor the final submission carries it, and the server removes it again if an older build sends it. A photograph already taken
for such a field is removed with its answer.

**The client must say it knows.** `X-Client-Features` carries `conditional-v1`. A server answers a build without it with
`CLIENT_UPGRADE_REQUIRED` before the work starts; what that build had already started is still accepted. Update every tablet
before the first such field is used.

<a id="unit-field"></a>
### A field that names an operational unit (backend V92)

The type `unit` exists on forms only. The names arrive with the form (`units` of the field), so it is chosen offline; `unitValue.ts` reads and writes the answer and
`fieldDependencies.ts` compares its **id** (six shared cases in `field-rule-vectors.json`). The server writes the code and the name again. `X-Client-Features` carries
`unit-field-v1`; a build without it cannot start such a form and delivers what it already holds.

<a id="form-asset-card"></a>
### The equipment's state under a form field (backend V92)

When the form asks for it, `FormAssetCardSlot` fetches the card of the chosen equipment and draws it with the round's `AssetCardPanel`. It is never stored: no Dexie table, no
answer, no signature, no sync. Offline it says so in one line, and a late answer for equipment that is no longer chosen is dropped.

<a id="need-result"></a>
### What became of a report (backend V92)

A filing in the person's own history carries `needs`: the type, state and time of each maintenance need it raised, and the closing note when whoever wrote it was told that the
reporter reads it. They come with `GET /api/form-submissions/changes`, whose place moves when a need moves, are kept on the filing (`LocalFormSubmission.needs`, not indexed) and
are read offline. They are the server's: an edit here never sends them. A filing already removed from the tablet does not return for its result.

## The round's own questions

A round can carry questions of its own — «آیا همه لوله‌ها بازدید شد؟», asked once per sheet
rather than once per asset. They are field definitions with a different owner, so
`DynamicClassForm` renders them unchanged; what is new is how they travel.

**Downward, the questions come from `context.sheetFieldDefinitions` first.** The bundle
serialises the whole sheet entity, so `sheetFieldDefinitionsSnapshot` and `sheetFormData` have
always been in the payload — but a **custom** sheet's snapshot is null until its first answer, so a
round set up with questions after it was created arrived here empty. The server now sends the list
its own fill page shows, resolved, in the bundle's context; `applyLogSheetBundle` prefers it and
falls back to the sheet's column for an older server. Declaring
them on `ServerLogSheet` is what lets `applyLogSheetBundle` copy them onto the stored row, as
`sheetFieldDefinitions` and `sheetFormData`. Both are **plain, non-indexed properties — no Dexie
version bump**, the same as `fieldDefinitions` and `fieldOverridesSnapshot` beside them.

**The schema and the answers are merged by opposite rules, and that is the point.** The frozen
questions follow the definitions: an empty or absent list means "this payload says nothing",
so a thin refresh never blanks a working form. The *answers* are values the device may hold a
newer version of, so they follow the entries:

```
sheetFormLocalWins = preserveLocal && localEditsPending && existing?.sheetFormLocallyEditedAt != null
```

`sheetFormLocallyEditedAt` is stamped by the save itself and cleared when the server accepts the
answers. **No question asked of `sheetFormData` can replace it**, for the reason
`mapServerEntryToLocal` sets out at length: after any sync the local answers *are* the server's
answers, so both key presence and value presence are permanently true and the server side of the
merge stops existing. Those two predicates were tried at entry level and each lost real readings.

**Upward it is one additive field**, `sheetFormData`, on the submit payload and on the progress
push. Omitted entirely when the device has no opinion — an absent key means "not carried", never
"cleared", which is what lets an older build keep submitting without wiping what the panel
stored.

**A round can be reported with no asset touched at all.** The operator answers the round-level
questions first, so `getLogSheetsPendingProgress` and the queue loop both read
`hasDirtySheetForm` beside `dirtyEntriesForProgress`. Counting entries alone left that answer on
the device with nothing to say it had never been delivered — and the server, reading the same
way, replied `NO_CHANGE`. Both sides were fixed together.

**The marker is forgotten only if the answer the server accepted is still the one on the
device.** An operator who answers again while the request is in flight keeps their marker and
the next pass delivers it — the same rule, and the same reason, as
`clearMarkersForAcceptedEntries`.

### Media answering a round-level question

A round-level question may be an image, a video, a voice note or a coordinate. The control is the
one an asset's media field uses; what changes is the owner.

**`LocalAttachment.assetId` is optional, and absent is an owner rather than a missing value** —
the media belongs to the round. It mirrors the server's `attachments.asset_id`, nullable since
V10: inside a log sheet there are exactly two owners media can have, `logSheetLocalId` is set
either way, so absence carries the one bit that tells them apart. It stays a plain Dexie index
and needed **no version bump**: an index does not list a row whose property is undefined, and
nothing queries `where('assetId')` — every read starts from the sheet and filters in memory.

`getAttachmentsForEntry` takes `assetId` as `string | undefined` and compares both sides through
`toIdString`, so absent matches absent and nothing else (an asset id is a database id and can
never be the empty string). The two owners therefore do not see each other's files, which is what
keeps the per-field ceiling from counting one against the other. **Per-operator ownership still
applies unchanged** — `createdByUserId`, the invariant that AGENTS.md says must be applied to
every outbound-syncable table separately.

**The upload omits the field rather than sending `"undefined"`.** `uploadAttachment` appends
`assetId` only when it is present; the server reads an absent one as "this answers the round's own
question", while the literal string would fail to parse as a Long and park the row as a permanent
failure — an operator's evidence refused for a client bug.

### Where a required question is enforced

`SheetQuestionsCard` has its own `useForm`, so `handleSubmit` refuses to call `onSave` while a
required question is unanswered. On an ordinary round **that is the only place it is enforced**: the
final submission does not ask.

**Since backend V79 a round may insist.** `requireRoundAnswers` arrives in its bundle, frozen when the round was
raised («بدون پاسخ پرسش‌های اجباری، لاگ شیت تکمیل نشود»). «ثبت نهایی» then names the unanswered questions and keeps the round
open. `roundQuestionProblems` (`utils/roundQuestions.ts`) asks this on the device, offline too, because the
server refuses the same submission and the operator would learn it after walking away. Answers typed and not yet
saved are read from the card, so neither the check nor the submission works on an older copy of them.
«پایان ناتمام با دلیل» may leave a question open; a number outside its entry limit stops every submission.
An asset without a reading never stops one.

## When sync runs

Two different things run, on different triggers, and confusing them is how this page once claimed
something the code never did.

**The push pass** (`syncManager.sync()` — progress, submissions, attachments, fault reports):

| Trigger | Where |
|---|---|
| On an interval | `settings.syncIntervalMs` (default 30 s, clamped 10 s–1 h) |
| When the browser comes back online | `handleOnline` — the `online` event |
| On demand | The sync button |

**The inbox pull** (`pullAndMergeInbox` — `GET /api/log-sheets/inbox`, the bundle merge, and the
reference lists right after it) does **not** run on that interval. It runs only:

| Trigger | Where |
|---|---|
| Signing in, or opening the app already signed in | `useInboxSync` — its effect on `isAuthenticated` |
| The connection coming back (and the server becoming reachable again) | the same effect, on `isOnline` / `serverReachable` — and on an idle tablet the flag comes back on its own: `useServerReachabilityRecovery` asks `/api/health` at 15 s, 30 s, then every minute while it is false (backend roadmap §62, issue S-01) |
| The refresh button, and claim / release / assign on the list page | `LogSheetListPage` → `refreshInbox` |
| After the operator submits a round from the fill page | `LogSheetFillPage` → `refreshInbox` |
| After a push pass that **delivered something** (`syncedCount > 0`) | `useSync` — the `complete` event |

**Everything else that runs on its own** — none of it on the push timer:

| What | When |
|---|---|
| Bootstrap (units, ceilings, policies, `deviceRetention`, `offlineSession`, `tabletVisibility`, the clock) | at sign-in (forced), with the inbox pull, and when the app comes online — each time only if the last one is an hour old (`pullBootstrapIfStale`, on the server's clock) |
| The «ارسال‌نشده» report to the panel | at the end of a push pass that reached the server — only when the count changed, an hour passed, or the session is another one |
| The local round purge, the file-bytes purge | at the end of a push pass, and when the app comes online with a session («How long a round stays on this device») |
| Reference-list expiry | at start-up with a session and at sign-in, online or not |
| The wipe-order check (backend V28) | when the login page finds the server reachable; inside every sign-in; before the device key would be discarded; and its signed confirmation at every start until it lands |
| The device-status check while signed in (backend V28) | at start, on reconnection, on returning to the foreground and on a 5-minute tick — each time only if the last check is 30 minutes old; one at a time (`useDeviceStatusWatch`) |
| The offline-session check (backend V28) | at start, on every navigation, every 60 s, and when the app returns to the foreground — never interrupting the asset form |

So a tablet left open and online, delivering nothing, does **not** learn of a newly assigned round,
a cancellation or a change to a reference list until one of these happens. That is the behaviour
today, not a guarantee anybody chose: `git log` shows the push timer never pulled the inbox, and
the post-sync pull was added in `5953a36`. A periodic pull would be a decision with a server-side
cost — see the backend's `docs/roadmap.md` §3 before adding one.

```ts
private intervalMs = 30_000
private handleOnline = (): void => { … }
```

`syncInFlight` and `isSyncing` guard re-entry: a tick that arrives while the previous one is
still running is dropped rather than queued. Two concurrent passes would push the same items
twice, and idempotency should be the safety net, not the mechanism.

> **The interval is stored in milliseconds and displayed in seconds.** Convert on exactly one
> side. See [`services/settings/syncInterval.ts`](../src/services/settings/syncInterval.ts) —
> converting twice silently multiplied the stored value by 1000 on every save.

> **A round in progress is visible to a supervisor within one interval.** The progress push runs
> on this same timer, so «N از M دارایی» on the panel lags by at most `syncIntervalMs`. Saving an
> asset deliberately does *not* fire an immediate sync: one request per asset save would multiply
> the push traffic by the size of a round.

> **What an inbox pull costs the server.** Each pull rebuilds a **full bundle per assigned sheet**
> — roughly a dozen queries each, with no conditional GET, because the inbox is what
> pre-provisions a tablet to work offline rather than a listing. It is **not** paid on every push
> tick (above), only on the triggers listed — most often after a pass that delivered something.
> Making the pull periodic, or tying it to the push interval, would make the load
> `tablets × assigned sheets × ~12 queries ÷ interval`; the arithmetic and the three ways to cheapen
> a pull are in the backend's `docs/roadmap.md` § 3. Read it before adding a timer.

### Where a pass sends its requests

Every request of a pass — the batch, progress, fault reports, attachment uploads and downloads,
the inbox and the bootstrap — takes its base address from `getSettings().serverUrl`, read again
for each request (`getBaseUrl()` in `services/api/client.ts`). Which address that is depends on
the delivery (`services/settings/deliveryServerUrl.ts`):

- **A production bundle in a browser:** always the page's own origin, sent as relative `/api/...`.
  The stored value and `VITE_SERVER_URL` are ignored, so the same `dist/` keeps syncing when the
  site is reached under a new name or IP.
- **The APK and `npm run dev`:** the stored address, seeded from `VITE_SERVER_URL`. Changed only
  through Settings, which refuses an address that does not answer and ends the session before the
  new one is written — so a pass never carries an old token to a new host.

> **Unsynced work belongs to an origin, not to a tablet.** IndexedDB is per origin, so work queued
> under `https://abc.com` is only pushed by the app opened at `https://abc.com`. Moving a browser
> fleet to a new name therefore means letting every tablet sync on the old name first — README,
> "Moving the server to a new address". `serverAddressFollowsPage.test.ts` runs a real pass in
> both deliveries and checks every URL it puts on the wire.

---

## The push sequence

From `executeSync()`:

### 1. A session, or nothing

```ts
const session = await getAuthSession()
if (!session) return
```

### 2. A session user id, or nothing

```ts
const sessionUserId = await ensureSessionUserId()
if (!sessionUserId) return
```

**This is the main place the binding heals**, because sync ticks on a timer and on every
reconnect. Without an id nothing below can be attributed — the outbound queue would come back
empty anyway, so returning here is the same outcome stated honestly. Continuing would show a
zero pending badge, which reads as "everything is sent."

### 3. No local expiry of queued work (backend V25, issue P-02)

This step used to be `markExpiredSheets()`: a queued completion finished after its deadline was
marked `failed`/EXPIRED here, **before it was sent**, "so the device does not queue work the
server is certain to refuse". But the server's answer to such work is to **keep** it as a void
submission (backend B-01), so not sending it removed the one chance it had. The step is gone; the
inbox merge no longer does the same thing by a second route either (it re-labels only a row the
server has already answered). A late completion goes out once, and the device records the answer
— see «Submission outcomes» and «Deadlines, offline». Drafts are still marked EXPIRED for display
by `expireStaleLocalDrafts`; that changes nothing about what is sent.

### 3b. Report how far the open rounds have got

```ts
if (hasPermission(session, PERM_LOG_SHEET_PROGRESS)) {
  await this.pushProgress()
}
```

### 3c. Ad-hoc form draft upserts (carrier 3)

```ts
if (hasPermission(session, PERM_FORMS_DRAFT)) {
  await this.pushFormDrafts()
}
```

**Separate carrier from log sheets.** `POST /api/forms/drafts` upserts open form drafts
(`formSubmissions` with `status: 'draft'`). Like progress:

- Never writes `syncStatus` / `syncError` / final `status` — those belong to the final-submit lane.
- Not counted in the pending badge (a draft being filled always has work in flight).
- Ownership is `createdByUserId` (shared tablet).
- Once the server answers `OK` with a `submissionId`, `bindAttachmentsToServerForm` stamps
  form-owned media so the attachment queue can upload.
- لغو پیش‌نویس deletes the author's draft on the server as well. It does not submit the filing.
  The tablet marks `pendingDiscard` and keeps the local row until the draft lane runs, including
  when the device looks offline. Deleting a never-sent row at once would lose the server id an
  in-flight save can still return. The draft lane discards first. A row with a server id calls
  `POST /api/forms/drafts/discard` for that id. A row that still has none calls the same endpoint
  with its `localId`, and deletes the local copy only when the server reports the draft gone or
  never stored. A transport failure keeps the row. A save that returns while the flag is set
  discards the id it just created and does not leave the filing for the final-submit lane. The body of a draft upsert is the row re-read at send
  time, so an edit made while an earlier draft in the same pass is in flight is the body that
  is marked synced. A local final that has not reached the server is turned back into that
  discard. A filing the server already accepted stays submitted. A final whose submit is on the
  wire (`syncStatus: 'syncing'`) is not turned into a discard: `queueFormDraftDiscard` answers
  `'busy'`, and the page says «ارسال نهایی این فرم در جریان است…» ("the final submit of this form
  is in progress…"). Dropping its action id would make the device ignore the server's acceptance
  of a filing the operator was told was cancelled (issue P-15).

Final submit (`POST /api/forms/submit`) runs later in the same pass, after fault reports and
the log-sheet batch — idempotent via `clientActionId` (`DUPLICATE` = accepted). It does **not**
run while that form still has unsent media. Schema freeze is server-side on first draft save;
the device keeps `fieldDefinitionsSnapshot` on the local row from create time.

**Attachments before final submit.** The server accepts a file on a form only while it is a
`DRAFT` (a later upload is `409 Submitted form cannot be edited` unless the stored answers
already name that id). The final lane therefore upserts a draft if the server does not have
one yet, uploads pending form files — signature included — and only then calls
`POST /api/forms/submit`. A file that is still pending holds that form back; the pass does not
mark the signature lost (the row, its bytes and the ids in `formData` stay). This lane does
not upload log-sheet photos and does not move the shared attachment pass, which still runs
after the log-sheet batch. A transport failure inside the form lane does not cancel that
pass or the log-sheet purge.

**Lookup lease:** login stores bootstrap's `requiredFormLookups` before the session is
published. The inbox path then **unions** that lease with the assigned rounds'
`requiredLookups` and passes only that set to `syncRequiredLookups`. The helper set-diffs, so
calling it with only one source would drop the other's lists, and handing it any wider catalog
would download lists nobody's open round or fillable form uses. Offline fill of a form stays
closed until that form's own lists are on the device. Sign-out deletes those copies with
`clearAllLookups` — form lists and round lists are the same `lookupLists` / `lookupItems`
stores — and deletes the `requiredFormLookups` key. Drafts, queued finals and signature bytes
stay.

**Asset directory:** after that lookup pass **and after the inbox is published** (since
2026-12-13), `pullDirectoriesInBackground` starts `pullAssetDirectories`, which reads cached form
definitions and downloads a directory only for an asset field whose capture is `OFFLINE`. The
inbox does not wait for it: a unit's hierarchy can be thousands of assets, sign-out clears the
directory, and every sign-in used to show no round until all of it had arrived (k.sadeghi on the
backend's test plant: 7,316 assets, 74 sequential pages). One download runs per session; a refresh
while it runs joins it, and one for an older session fails its own scope check. A form's asset
field says when its directory has not arrived yet, and a directory is stored only once complete.
Each page asks for `ASSET_DIRECTORY_PAGE_SIZE` (500) assets; a server from before 2026-12-13
answers 100 and the cursor carries on.
It is a separate request (`GET /api/forms/{id}/fields/{key}/assets`) and a separate Dexie
store (`formAssetDirectory`, version 6). When the author included definitions, each page's
parameter briefs are kept on that row, keyed by class id (no schema version change).
An asset whose bands differ is stored beside them in `assetDefinitions`, keyed by asset id,
so a shared number cannot overwrite the class brief. A choice keeps its options. A number
keeps its warning and danger band, its state gate and its entry limit. The chosen asset
uses its own list when one was sent, and otherwise its class. Search and that parameter list
use the directory at once. A network that is not the site server must not hide it. It does not page
`GET /api/lookups/{code}/items` and it does not call `syncRequiredLookups`. A failure is
logged and swallowed, **per field** (issue P-13). A field whose download fails keeps its last
complete copy, and the other fields still refresh. Only a session change or an abort stops
the whole pass. A directory may take at most `MAX_DIRECTORY_PAGES` (2,000 pages, which is
200,000 assets even at an older server's 100 a page). A server that keeps answering `hasMore` past that keeps the previous copy.
Offline search folds text with `utils/persianSearch`, the same as every other search on the
tablet: «ي/ی», «ك/ک», ZWNJ, harakat, and Persian or Arabic-Indic digits. The folded text is built
once per directory revision. It is not read from IndexedDB on each keystroke, because the row
also carries every parameter list. Sign-out clears the store with `clearAssetDirectories`. While the
device is offline, a field that is not online-only searches that directory immediately.
An online-only asset or lookup field searches live and, when the site server cannot be
reached, says so instead of inventing an answer. A scan on those fields is a code or a tag. On a form, the fill page hands the NFC read to
the field that asked for it; without that hand-off the button keeps spinning after a
successful read. QR and barcode write the field directly. An asset scan stores the one
exact match. Several matches are not guessed. It does not check a chip serial and it does
not use the round's asset matcher.

**Plant-wide search (backend V56).** A field (or line column) whose `validation.onlineAssetSearchScope`
is `ALL_ACTIVE` (`searchesWholePlant` in `utils/assetValue.ts`) searches every active asset in the
plant **while the site server answers**, from two characters (`PLANT_WIDE_MIN_LENGTH`); one character
keeps the field's own coverage. Its offline directory is **not** wider: `pullAssetDirectories` still
downloads only the field's coverage, so the plant is never stored on the tablet. Offline, an
`OFFLINE`-capture field searches that directory and the hint says so; a code of an asset outside it
can still be recorded and is identified across the plant when it syncs. An online-only field says the
site server is needed. A miss reads «تجهیز فعالی با این شناسه در کارخانه پیدا نشد» ("no active asset
with this code in the plant") rather than the field-coverage message. The server decides acceptance on
every write; nothing here widens what it accepts.

**Line groups:** a form field of type `lines` is a list of rows. A lookup or asset column
uses the same `capture` flag as a header field. An offline asset column is another
directory, keyed `formId:groupKey:columnKey`, from the same assets URL with `column`.
Parameters of an asset-parameter group are
`GET /api/forms/{id}/fields/{key}/parameters?assetId=`. Offline, that list is the brief
kept with the header asset's directory, and a key already chosen on another row is not
offered again. A stored lookup, asset or file is shown as its label or a count. A photo on a row uploads with
`lineRowId` and `lineColumnKey` beside `fieldKey`. Lookup item paging is unchanged.

**History:** The PWA merges pages from `GET /api/form-submissions/changes` and commits each page with its per-user checkpoint. Submitted, approved and voided filings, and a final the server refused, are listed under سوابق فرم‌ها (`/forms/history`),
separate from open drafts. A draft with unsynced edits, and a final the server has not accepted,
are not overwritten by that merge. The name on the card and on the fill page is
`persianFormTitle`: the Persian segment of the stored title, with the code and any English
segment removed. An English-only title falls back to the generic Persian label. The code is not
shown.

**The fill page scrolls the window**, unlike the asset dialog. At the bottom of the form a
combobox, a lookup hint, or the signature pad used to change the document height and the
browser's scroll anchoring jumped the view. The combobox popper is `fixed`, the absent-list
hint waits until the lease read answers, the signature bitmap stays inside an aspect-ratio box,
and `overflow-anchor` is off on the document for as long as that page is mounted. Log-sheet fill
does not set it.

**Fillable catalog list:** `getAllFormDefinitions` reads with `toArray()` and sorts by title in
memory. Dexie v5 indexes only `id, code` — `orderBy('title')` throws a SchemaError, and
`FormListPage`'s catch left the `/forms` catalog empty while `get(id)` deep-links still worked.

**Unit isolation on the tablet list:** `getFormSubmissionsForUser` keeps only the signed-in
operator's rows whose `reporterUnitId` or `subjectUnitId` intersects bootstrap
`accessibleUnitIds` (plant-wide scope skips the unit filter). Cross-unit filing is allowed; a
third unit on a shared tablet must not see the row. Deep-links use the same predicate.

**Signatures on forms:** `SignatureFieldInput` writes attachment owner keys with
`formSubmissionLocalId` / `formSubmissionId` (XOR with log-sheet keys) — never aliases the form
local id into `logSheetLocalId`. `FormFillPage` passes `signatureContext={{ owner: FORM_OWNER }}`
so the soft “out of date” warning runs when covered answers change after signing (same as log
sheets; never blocks draft or final submit).

**Local retention:** after a successful sync pass (and when coming online with a session),
`cleanupLocalFormSubmissions` applies the same `deviceRetention` windows as rounds. Open drafts
and pending finals are never purged. Synced `SUBMITTED` / `APPROVED` (and synced `VOIDED`) age
out after `syncedRetentionHours`. A validation refusal awaiting correction is kept. All failed finals remain on the device until delivery or explicit operator action.

**An expired draft with edits is reported too, once (backend V25, issue P-01).** It used to be
excluded — «a progress report is about a round still being walked» — and an operator who walked
most of a round offline and reconnected after the deadline then had no route left: no progress,
no completion, readings only on the tablet. Now the push goes out; the server answers `EXPIRED`
with `kept: true` and stores the readings without applying them. The device records
`lateProgressSentMarker` (the newest marker the push covered, kept or not) and, when kept,
`lateProgressKeptMarker` / `lateProgressKeptAt`; the row is not pushed again until something newer
is edited or the round is reopened. **The edit markers stay** — see «Deadlines, offline» for why.
`RETRY_LATER` (a passing fault on the server, R-65) is the one answer that records nothing: the same
push goes out on the next pass (S-38).

**A separate queue from the submissions, and the separation is the whole design.** A submit
delivers work the operator has finished and must never be lost; a progress report is a live
statement about work in progress, and losing one costs nothing. Its own try/catch, its own
permission, its own fields on the row (`progressSyncStatus`, `progressSyncedAt`,
`progressError`) — **nothing in this path writes `status`, `syncStatus` or `syncError`.** Those
belong to the submit queue, and a refused progress push writing them is how real, undelivered
readings would end up marked failed.

Gated on the permission for the same reason fault reports are: queuing items the server will
refuse leaves a queue that never drains. It is a distinct permission server-side, so holding
`POST:/api/log-sheets/batch` does not imply it.

**Only what changed is sent.** `dirtyEntriesForProgress` filters on `locallyEditedAt` — the only
marker that means "somebody edited this *on this device*" (see the bundle-merge section for why no
question about `formData` can answer that). Since an accepted push clears the marker, "has a
marker" is exactly "changed since the last accepted report". A cleared answer is dirty too: an
emptying save stamps the marker, so a deliberate clear is reported like any other edit and the
server's `wouldBlankUnseenAnswer` decides whether to honour it.

**«بازگشت به پیش‌نویس» keeps the markers of a completion the server never applied** (S-36), and
queues the readings as progress. Only a delivered round that was reopened loses them. Without its
marker a reading loses to the server's copy, and the server's copy of that round is empty.

**The marker is cleared conditionally**, and both simplifications fail:

| | What breaks |
|---|---|
| Clear every marker | An edit made while the request was in flight is lost — the row takes the server's older value on the next merge |
| Clear none | The device wins those entries on every future merge, so a supervisor's correction in the browser never reaches the tablet — log sheet 85 by a third route |

So the payload build snapshots each entry's marker, and only entries still holding that exact
value are cleared. The row is re-read after the response rather than reused, for the same reason.

**Not counted in the pending badge.** The badge means "work not yet on the server"; a round being
walked always has some, so counting it would show a number that reads as broken sync for the whole
shift. The fill page shows «آخرین ارسال پیشرفت به سرور» instead.

Shared tablets: `isLogSheetProgressOwnedByUser` mirrors `isLogSheetOutboundOwnedByUser` with
`status` inverted — open work rather than delivered work — and refuses unprovable ownership, a
revoked or superseded row, and an expired or cancelled round. Pushing a colleague's draft under
the signed-in operator's token would publish one person's readings under another's name and earn
the 403 that once cost a round's photographs.

Outcomes: `SAVED` / `NO_CHANGE` are accepted; `SUPERSEDED`, `CANCELLED`, `EXPIRED`,
`VALIDATION_ERROR`, `ERROR` are recorded on `progressSyncStatus` and nowhere else. There is no
`DUPLICATE` — progress carries no `clientActionId`, because it is *meant* to be re-sent.

Regression: [`progressSync.test.ts`](../src/services/sync/progressSync.test.ts).

#### «نتوانستم انجام دهم» has a lane of its own (backend V79)

`excuseSync.ts` sends the reason a round was not done to `POST /api/log-sheets/excuses`, after progress and before
the submissions, so the readings taken before giving up are already there when the supervisor reads the reason.
It works offline and waits on the round as `excuseRequest`.

- **It never holds back or fails anything else.** A refusal is written on the request (`state: 'refused'`), not on the round.
- **A refused reason is not finished until its author has seen it** (issue S-28). It counts as refused work in the header, it
  keeps the round on the tablet whatever the retention says (`hasRefusedExcuse`), and «متوجه شدم» on the round's page removes it.
- **It belongs to its author.** On a shared tablet a colleague neither sees nor sends it.
- **The table is read for it only after local work changed** (`localWorkVersion`, issue S-30), not on every 30-second tick.
- **It is undelivered work** to the age ceiling and the pre-wipe inventory (`holdsUndeliveredWork`), and is removed by a wipe.
- **A repeat is harmless.** Every attempt carries one `clientActionId`; `DUPLICATE` counts as delivered, `RETRY_LATER` waits.
- **An older bundle cannot take it back.** `excuseDeliveredAfterRead` ignores what a bundle read before the delivery says about the reason; the rest
  of that bundle is merged as usual.

«پایان ناتمام با دلیل» is different: the round *is* submitted, and `unfinishedReason` travels inside that submission as
`excuse`, so the two cannot arrive apart. The reasons come from bootstrap (`excuseReasons`); without them, or without the permission,
neither button is shown. Regression: [`excuseSync.test.ts`](../src/services/sync/excuseSync.test.ts).

#### The round's own answers are pushed when they are saved

Reported from the field: online, the first «ذخیره پرسش‌ها» reached the panel and the second and
third did not, until the final submit. Three causes, each enough on its own, all fixed:

1. **They waited for the timer.** An asset save is reported on the next tick on purpose — one
   request per asset save would multiply the fleet's cost by the size of a round (backend roadmap
   §3). The round-level answers are saved with a button, once or a few times a round, and the
   supervisor reads them live; waiting up to the sync interval (30 s by default, up to an hour on
   a tablet whose interval was raised) looked exactly like «not sent». **«ذخیره پرسش‌ها» now calls
   `syncManager.pushProgressNow()`**: the progress pass only — no inbox pull, no submit — gated on
   the same permission and session as the timer's, never throwing, and the next tick retries it if
   it fails. Both passes run in one serial lane (`progressLane`), so they never build payloads from
   the same markers at once.
2. **A bundle merge could overwrite a save that landed during it** — see «Decided inside the write»
   under the bundle merge.
3. **A bundle older than what the device had delivered put the previous answers back.** A bundle
   fetched a moment before a push landed and merged a moment after it — the push having already
   cleared the marker — carried the server's previous answers, and the merge let the server win.
   Now an accepted push that carried the answers records the server's `savedAt` as
   `sheetFormDeliveredAt`, and the merge keeps the device's answers while the bundle's
   `sheetFormUpdatedAt` is **older** than that. Server clock on both sides; a supervisor's later
   correction in the panel is newer and still wins.

The card says where the saved answers are — «روی دستگاه ذخیره شد؛ در صف ارسال», «به سرور رسیده‌اند»
or the server's refusal — from `sheetFormDelivery` (`utils/sheetFormDelivery.ts`), so «ذخیره شد»
is never read as «the supervisor can see it». Regression:
[`sheetFormDelivery.test.ts`](../src/services/sync/sheetFormDelivery.test.ts).

### 4. Collect what is pending

Log sheets and fault reports in parallel. Fault reports are collected **only if the session
holds the permission**:

```ts
const canSyncFaultReports = hasPermission(session, 'POST:/api/nfc-fault-reports/batch')
```

Queuing items the server will refuse would leave a pending count that never drains.

### 5. Nothing to submit is not nothing to do

```ts
if (totalPending === 0) {
  await this.syncAttachments()   // attachments queue independently
  await this.refreshPendingCount()
  return
}
```

**Attachments are a separate queue.** A sheet that synced on an earlier pass can still be
waiting on its photos, and a 20 MB video must never block a 2 KB set of readings. This is the
single most important structural decision in sync.

### 6. Push the sheets, then bind the attachments

```ts
if (result.outcome === 'SUBMITTED') {
  await updateLogSheet(ls.localId, { syncStatus: 'synced', serverId: …, serverStatus: 'SUBMITTED' })
  if (serverId) {
    await bindAttachmentsToServerSheet(ls.localId, serverId)
  }
}
```

**The sheet now exists on the server, so its attachments finally have somewhere to go.** Until
that stamp lands the upload queue skips them by design — an attachment referencing a sheet the
server has never seen would be rejected, and retried forever.

### 6b. In requests of twenty, and a refusal is not a blip (issue P-04)

The queue used to go out as **one** request under one `catch` that called every failure a network
blip: a body over nginx's 32 MB (`413`), more than 500 items (`400`) or any server fault that repeats
for this payload was re-sent every thirty seconds for ever, nothing marked, nothing shown — and one
oversized round held back every round behind it. `submitChunks.ts` now:

| | |
|---|---|
| **Chunks** | at most **20 items and ~8 MB of UTF-8 JSON** per request (`DEFAULT_SUBMIT_LIMITS`), in queue order; an item over the byte budget gets a request of its own |
| **Applies each answer as it arrives** | so a later failure can never lose an earlier request's outcomes |
| Local deadline, HTTP 408 or 504 | Split the group with its original IDs. Keep stalled singletons pending and report repeated stalls. |
| Connection failure, cancellation, 429, 502, 503 or no API answer | **transient** — the pass stops; everything unsent stays exactly as it was; no error is flashed |
| `400` with the code `BATCH_TOO_LARGE` (the site's own item limit, issue S-49) | everything left goes in requests of half the size, with the same action ids. A 400 without the code is a refusal |
| `413` | the request is **halved** and both halves go next; a single item still too large is marked `failed` with `SYNC_OUTCOME_MESSAGES.TOO_LARGE` (kept on the device, counted «ارسال‌نشده», never purged) |
| any other status | **refused** — the items stay `pending`, the *other* requests still go; after `REFUSED_PASSES_BEFORE_SHOWING` (**3**) such passes in a row the sync indicator shows the server's message (`error` event with `transient: false`). One clean pass resets the count |

Fault reports go through the same function. Results are keyed by `localId`, so nothing else in the
result handling had to change; it now lives in named steps (`applyLogSheetResult`,
`markLogSheetDelivered`, `markLogSheetRefused`, `markLogSheetTooLarge`). Tests:
`submitChunks.test.ts` (pure), `submitBatchFailures.test.ts` (through `SyncManager`).

**What a status means is decided in one place** (`services/sync/failureClassifier.ts`, issue SA-04): `unreachable`,
`server-fault`, `session`, `too-large`, `payload`, `upgrade`, `forbidden`, `missing`, `conflict`, `refused`, `unknown`. Every
push lane asks it and then decides for itself what to do. Before, each lane had a list of its own, and the one that uploads a
form's draft and files before its final submit had no branch for 403, 404 and 409: such a form was tried again every thirty
seconds without a word (issue S-25). It is now marked refused, with the server's message.

**What ends a pass is narrower than what fails an item** (`stopsThePass`, issue S-31): only `unreachable` and `session`. A form,
a draft, a discard or a file removal the server answers with a fault stays queued and the ones behind it are still sent. The
form lane reports it as a refusal without marking the form: after three passes in a row the header shows it, and the form goes by
itself once the server can take it.

**Files follow the same rule since issue S-33 (2026-12-27).** An upload answered 408, 425, 429, 502, 503 or 504 ends the run of files:
the next one would meet the same answer, and each may be 25 MB. The reason stays on that file and it is tried again. Two things keep it
from holding back anything else:

- **The files the server has refused least often go first** (`failedUploads` on the row). A heavy file that times out every time would
  otherwise be met first on every pass, and no file behind it would ever leave.
- **In the form lane only that filing waits.** With the file store down every upload answers 503, and a filing without files is still
  accepted. If the whole server is down, the next filing's own request says so and ends the pass.

**An upload this tablet gives up on is counted in the same way (issue S-35).** `UPLOAD_TIMEOUT_MS` is 120 seconds, and the client reports
that with status 0 and the code `CLIENT_TIMEOUT`. `isClientTimeout` tells it from a dead link. In the form lane each filing whose file
runs out of time costs that pass up to two minutes. A file too heavy for the link stays on the tablet, last in the queue, until the link
is faster: 25 MB needs about 1.7 Mbit/s.

No link (0 without that code), a cancelled pass and an ended session (401) end the pass and leave the file unmarked.

### 6c. One read of the table per pass (issue P-08)

The queue reads `getLogSheetsByStatus('submitted')` and the progress lane
`getLogSheetsByStatus('draft')` — the existing `status` index, no Dexie version bump — instead of
deserialising every round (each with up to 300 entries) several times every thirty seconds. The
pass reads the whole table **once**, after the submit, for the purge (`purgeLocalLogSheets`) and
hands the survivors to the backlog report; that read must be fresh, because deciding to delete from a
stale copy could remove a round re-opened meanwhile.

---

## Submission outcomes

The batch endpoint returns an outcome per item, and each means something different to the
device:

| Outcome | Meaning | Device does |
|---|---|---|
| `SUBMITTED` | Accepted | Mark synced, stamp `serverId`, release attachments. (The *outcome* name; the sheet's later `APPROVED` status is a separate thing — see below) |
| `DUPLICATE` | Already delivered (a retry of a **delivered** submission) | Treat as success — this is idempotency working. Since backend V25 a retry of a *refused* submission is never `DUPLICATE` (B-03 / P-03): it is answered with the refusal again |
| `EXPIRED` | Deadline passed server-side | Keep the data, surface the state; **not** an error |
| `CANCELLED` | The round was called off | Same |
| `SUPERSEDED` | Somebody else completed it, or it is no longer assigned to you | Same |
| `VALIDATION_ERROR` / `ERROR` | Server refused | Keep the data, show why |
| *(none — the request itself failed)* | the network, a 5xx, 408 or 429 | Nothing changes; the round stays `pending` for the next pass (§6b) |
| *(none — the request was too large)* | `413` | Halved and re-sent; a round still too large on its own is marked `failed` with «بیش از حد بزرگ» and kept (§6b) |
| *(none — refused as a whole)* | any other status on the batch request | The rounds stay `pending`; the server's message is shown after three such passes in a row (§6b) |
| *(none — the session ended)* | `401` | The session is dropped and the login page opens («نشست شما به پایان رسیده است»); the round stays `pending` and is sent after the next sign-in. On a revoked device this is also where a **wipe order** is found (below) |

**The server may store a different completion time than the device sent (backend V28, B-17).** A
`completedAt` more than five minutes in the server's future is stored as the server's receipt time.
The answer does not say so and the device keeps its own copy as it was; the round's page in the panel
shows what happened. With this app's server clock the case only arises when the device has never
measured since its clock went wrong.

**`kept: true` (backend V25).** On `EXPIRED`, `CANCELLED` and `SUPERSEDED` the server says
whether it stored the submission as a void row for a supervisor. The device records it as
`serverKeptAt`; the row stays `failed` either way (the round was not applied), but a kept row is
no longer «ارسال‌نشده» — the server holds its readings. A server older than V25 never says it,
and an `EXPIRED` from one is counted as undelivered (it really is).

**`kept: false` (backend V26).** The one case where the server answers `SUPERSEDED` or `CANCELLED`
*without* keeping the submission: this operator already has five different refused submissions
on the round. Recorded as `serverKeepRefusedAt`, which overrides the outcome's usual meaning — the
round is «ارسال‌نشده» and is never purged. `kept: true` and `kept: false` each clear the other; an
answer saying neither leaves both as they were (`keptFieldsOf`, `isRefusalHeldByServer`).

> **A refused submission is never discarded.** The operator did the work. The server stores the
> payload in `log_sheet_void_submissions` — the per-asset readings and, since backend V14, the
> round's own answers (`sheetFormData`), which before it were discarded on that path; since backend
> V15 the photographs those name follow as the void's evidence (`isVoidedSubmission`), and one the
> server still refuses is parked with its bytes kept rather than retried for ever — and the
> device keeps its copy, so a supervisor can
> un-void it and nothing is lost to a timing problem. See `docs/log-sheets.md` in the backend
> repository.
>
> **The void may live in the archive** (S-06, 2026-12-13). When the round comes back completed by
> the person it was reassigned to, the merge archives this operator's work and releases the live
> row, so the live row is no longer theirs. The upload queue then asks the archive as well
> (`isArchivedVoidEvidence`): this operator's archived copy, voided by the server, naming the file
> under the same asset (or the round's own answers) and field — exactly what the server checks
> before it takes the file as the void's evidence. Without it the photo stayed «در صف ارسال» on the
> tablet for ever.

**Archived sheets take a different path.** `parseArchivedLogSheetViewId` detects a sheet that
was completed and archived, and `applyArchivedLogSheetOutcome` records the result against the
archive rather than the live store — a resubmission of history must not resurrect it as active
work.

---

## Deadlines, offline

**A deadline is judged on when the work was done, not when it reached the server.** An operator
who finishes at 17:55 against an 18:00 deadline and only finds signal at 19:30 keeps their
round. This is `isLogSheetExpiredForSync` on the device and `submitIfStillCompletable` on the
server, and both sides have to agree or offline work is lost to the clock:

| | Device (`isLogSheetExpiredForSync`) | Server (`submitIfStillCompletable`) |
|---|---|---|
| Submitted locally, `completedAt ≤ dueAt` | Still queued, however late the link returns | Accepted — **even if the sheet is already `EXPIRED`** |
| Submitted locally, `completedAt > dueAt` | **Sent once** (since V25; it used to be refused before it was queued) | Refused **and kept** → void submission, `kept: true` (B-01) |
| Still a draft, with edits, deadline passed | **Sent once as late progress** (P-01) | Not applied, **kept** as the round's late-progress row (B-02), `kept: true` |
| Still a draft, no edits | Judged on the wall clock — there is no completion to date it by | n/a |

**After `kept`, what makes the work stand is the supervisor extending the deadline.** The inbox
merge sees the round open again and: re-queues a refused completion with a **new**
`clientActionId` (the server accepts it on its own `completedAt`); and clears a draft's
`lateProgressSentMarker`, so its readings go out again as ordinary progress and are applied. Their
edit markers were deliberately never cleared on `kept` — kept is not applied, and the markers are
what make this device's values win the merge against the server's older ones. If the supervisor
hands the round to somebody else instead, the first operator's readings stay in the server's kept
row and, on a shared tablet, in their local archive; the new holder starts from what the round
holds. All of this was walked live on 2026-11-17 (backend issue.md B-02).

**With a photo, walked again on 2026-12-17.** A reading and a photo filled with the server cut
off, the final submit stored as «تکمیل شده — در انتظار ارسال», the deadline passed before the
completion time, and the server back: the reading was refused and kept, the photo arrived as a live
file that only the kept row names, and the round showed «خطا در ارسال — مهلت تکمیل این کار گذشته
است». The supervisor extended it; on the next inbox pull the device re-sent on its own and the
round became `SUBMITTED` with the reading and its one photo, which the operator's dialog then
showed. Until a reading names it, the server keeps that photo out of the bundle and never adopts it
into somebody else's reading after a handover (backend log-sheets.md «A photo whose reading was
kept, not stored»). One cosmetic gap seen: an open fill page did not refresh its sync label until
it was reopened.

A `serverStatus` of `EXPIRED` overrides the stamps in both directions: the server said so, and
the device does not argue with it except through the completion time above.

## The server's clock, on this device (roadmap §7, backend B-17)

**Every deadline above is the server's time, and so is `completedAt`.** Since 2026-11-18 neither is
read from `Date.now()`. `services/clock/serverClock.ts` keeps one offset, `server − device`,
measured on every answer that carries the server's time — `POST /api/auth/login` (from backend V28),
`GET /api/bootstrap` and the inbox — as `serverTime − (sentAt + receivedAt) / 2`; a sample whose
round trip exceeds 30 s, or that has no plausible server time, is refused. The newest accepted sample
wins (after a clock change the old offset is the wrong one), and it is persisted in `syncMeta`
(`serverClock`) and read back before the first render, so it holds offline and across a restart.

`serverNow()` is the device clock plus the offset, **never earlier than the server time last
seen**: time does not run backwards, so a clock set back after the last sync — a flat battery, or
somebody hiding a late round — cannot take the app before it. `rawServerNow()` is the same without
that floor, for the one check that must *notice* a clock set back (the offline-session ceiling,
below). Before the first measurement the offset is 0 and there is no floor: exactly the old
behaviour.

| On the server's clock (`serverNow()`) | On the device's clock (`Date.now()`) |
|---|---|
| `completedAt` / `submittedAt` stamped at submit, and the fallback in `toBatchPayload` | durations: a recording's length, a timer, the request timeouts |
| every deadline helper in `utils/logSheetStatus.ts`, `canContinueReopenedLogSheet`, `isUndeliveredRound` | the retention **ages** in `cleanupLogSheets.ts` — `syncedAt` and `submittedAt` are device stamps |
| `mergeInboxIntoLocalSheets` («extended»), `expireStaleLocalDrafts` | `locallyEditedAt`, `sheetFormLocallyEditedAt`, an entry's `createdAt`/`updatedAt` — the server echoes the last two back as a concurrency base, and moving them would make it refuse the very clear they protect |
| `isSessionValid` (a token's `expiresAt` is server time — a fast clock caused a sign-out loop) | the backlog report's resend throttle |
| `pullBootstrapIfStale` (`lastBootstrapAt` is the server's `serverTime`) | the reference-list lease, which was already offset-free (`leaseUntil − serverTime` from the page) |

The purge takes a device `now` and converts it for its deadline guards (`serverNow(now)` for
«reopened», «undelivered», an expired draft's age from `dueAt`) while its retention ages stay on the
device clock — never compare a device stamp with a server time.

**The correction travels with the round.** `completionClockOffsetMs` is stamped with `completedAt`
and sent as `clientClockOffsetMs`; the server keeps it beside the round as evidence and recomputes
nothing from it. The server also refuses a `completedAt` more than 5 minutes in its own future and
stores its receipt time instead (backend B-17) — the backstop for a tablet that has not measured
since its clock went wrong. Settings shows the measured difference («اختلاف ساعت این دستگاه با
سرور»).

**A clock behind the last contact says so (backend V81).** A tablet whose battery went flat may come back with an old date. Offline,
`serverNow()` then stands still at the last server time seen: safe for deadlines, but not the true time. When the clock is more than
five minutes behind that contact (`clockBehindMs`), `ClockNotice` shows a red line on every page and on the login page, with the time
the app is using, until the clock is set or the server is reached. **It stops nothing.** A round or a form finished meanwhile is
stamped, kept and delivered as always, and carries `clientClockBehindMs`, so the server can mark its time as not certain and an
administrator can find it. A form's final submit now sends `clientClockOffsetMs` too. Both values are taken when the work is
finished, not when it is sent. A wrong time zone alone shows nothing: every value compared is an instant.

**What it does not settle:** a clock set back by less than the time since the last sync is still
believed (the floor stops it at the last server time seen, not at the truth).

## Wipe on revoke (backend V28)

**One of the two places this app deletes readings that exist nowhere else — on purpose, and never on
its own decision** (the other is the [age ceiling](#data-age-ceiling)). An administrator who revokes this device on `/devices` may also order it to delete
everything the app holds, on a page that showed how many rounds the tablet last reported it had not
delivered. `services/device/deviceWipe.ts` is the device half.

**How the order arrives.** In the answer to `POST /api/auth/challenge` — `{wipe: true,
wipeOrderedAt}`, given even with enrolment switched off (`enforced: false`) — which this device asks:
when the login page finds the server reachable (a revoked device lands there: its session answers
401); inside every sign-in (`deviceAuth.prepareProof`, which looks for an order **before** routing on
`enforced`, or `enforced: false` would walk past it into a plain login); and before it would ever throw
its key away (`startEnrollment` on `DEVICE_REVOKED`, `restartEnrollment`), because a discarded key can
no longer be told anything; **and, while a session is open, on its own** — `useDeviceStatusWatch`
(mounted in `AppLayout`) asks at start, on reconnection, on returning to the foreground and on a
five-minute tick, each time only if the last check is 30 minutes old (`deviceStatusWatch.ts`,
`syncMeta.deviceStatusCheckedAt`, device clock — a clock set back reads as due). That last one exists
because a revoke reaches a tablet through 401 only when its session is **tied to the device**, which
a session opened while enrolment was off is not. Without an enrolled identity nothing is asked. Only
`wipe === true` with a numeric `wipeOrderedAt` counts.

**A revoke without a wipe, found by the same check** (`checkDeviceStatus` answering `revoked` —
enrolment enforced, device revoked, no order): the operator is signed out with «مجوز این دستگاه لغو
شده است و از حساب خارج شدید…», every round kept, and the next sign-in shows the enrolment card. Never
over the asset form on the timer or a return to the app — like the offline lock it waits for the next
navigation. With enrolment **off**, a plain revoke stops no login, so the check deliberately does
nothing (the server answers `{enforced: false}` and says nothing about the device). The wipe itself
proceeds even over an open form: everything on the device was ordered destroyed, typed values
included.

**How it is carried out.**

1. The order is written to `localStorage` (`mfdcs.deviceWipe`, stage `wiping`), other open copies of
   the app are told (`BroadcastChannel('mfdcs-device-wipe')`, they reload), and the app reloads.
2. `main.tsx` runs `resumeDeviceWipe()` **before `openDatabase()` and before anything renders** — so
   no screen, sync tick or live query holds the database or writes into it halfway. It moves the
   device key aside (identity row `wipe-ack`), reads the server address out of the old database, and
   deletes `offline-pwa-db` whole — rounds, readings, the archive of other users' rounds, photos,
   audio, video, signatures, NFC fault reports, reference lists, the inbox snapshot, the session —
   then every `localStorage` and `sessionStorage` key but the marker. The marker becomes
   `confirming`. A database another copy will not let go of within 15 s stops the start with a
   plain-DOM message («… در پنجرهٔ دیگری باز است …»), the marker still `wiping`, and the next start
   finishes. Killed halfway, the next start finishes too.
3. The fresh database is opened and given the server address back, and the login page says what
   happened («به دستور مدیر سامانه، همهٔ داده‌های این برنامه … پاک شد»).
4. `confirmPendingWipe()` signs `mfdcs-wipe\n<deviceId>\n<wipeOrderedAt>` with the set-aside key and
   posts it to `/api/devices/enrollment-requests/wipe-confirm`; at every start and whenever the login
   page finds the server, until it lands. The key and the marker are let go when the server records
   it **or** refuses it for good (any 4xx but 408 and 429); a network failure, a 5xx, a 408 or a 429
   keeps them for the next try.

**One order is carried out once.** An order the marker says was already carried out only has its
confirmation retried — by then the tablet may have been enrolled again and hold new work. And since
the live key was moved aside, the tablet is unenrolled at once: a new enrolment makes a new key while
the old one still owes its confirmation, and nothing is asked with an identity that is not enrolled.

**Without `localStorage`** (none survives a reload) the deletion runs at once instead, with the
database closed by the deletion itself; the confirmation is then not sent.

**What it cannot reach:** a tablet that never connects to the server again, and a tablet that was
never enrolled (no device row to order). **With enrolment switched off on the server** a session
opened while it was off is not tied to the device, so the revoke does not end it and no 401 sends the
tablet to the login page; the signed-in check above finds the order instead — **within 30 minutes of
the tablet being online**. Walked live on 2026-11-18 with the switch off: the revoke left the
session running, and the tablet's next check delivered, carried out and confirmed the wipe in about a
second. A second walk, with the session opened while off and the switch then turned on, confirmed
the plain-revoke sign-out is held back while the form is open and lands on the next navigation, with
both local rounds kept. Walked live on 2026-11-18: enrolled, a failed round, a
pending photo and an NFC fault report planted, revoked with wipe in the panel; the tablet's next
request answered 401, the login page asked the challenge, the order was delivered and confirmed a
second later, and every store but the settings row was empty, with no key left.

## The offline-session ceiling (backend V28)

**Offline, a session never expires on this device** — `isSessionValid` keeps it while the server is
unreachable, so an operator in a dead zone is not thrown out mid-round. From backend V28 the plant
can bound that (Settings in the panel, «قفل نشست آفلاین روی تبلت», off by default, 8–720 hours),
delivered on bootstrap as `offlineSession` and stored as `settings.offlineSessionLimit`
(`normalizeOfflineSessionLimit`: absent keeps what the device has — a device never told never locks;
a switch that is not exactly `true` is off; hours clamped, nonsense is 72).

`services/auth/offlineSession.ts` records the **last authenticated answer** — every 2xx to a request
that carried the token, and the sign-in itself — on the server's clock (`syncMeta`
`sessionLastContactAt`, written at most once a minute; cleared at sign-out and on a 401). The session
**locks** once `rawServerNow()` is `hours` past it, or reads more than 5 minutes **before** it (a clock
set back). A session from an older build with nothing recorded starts its count at the first check.

`useOfflineSessionGuard` (mounted in `AppLayout`) checks at start, on every navigation, every 60 s and
when the app returns to the foreground. **The timer and the return-to-foreground checks never
interrupt the asset form** (`/logsheets/:localId`), whose typed-but-unsaved values exist only in
memory: there the lock waits for the next navigation or start. A lock is the ordinary sign-out
(`signOut({ offlineLocked })`) — the session, the inbox snapshot and the reference lists go, **every
round, reading and unsent submission stays** and is sent after the next sign-in, which needs the
network. The login page says why («برنامه قفل شد: …»). Within 12 hours of the lock — or a quarter of
the ceiling, if less — `OfflineSessionNotice` says when it will happen. Walked live on 2026-11-18 with
the backend stopped: 62 h without contact showed the warning, 73 h locked with the unsent round kept,
and a clock 2 h behind the last contact locked with the clock message.

### The second rule: the sign-in token's expiry (backend V55, issue R-13)

The ceiling counts from the last answer, so a tablet that synced an hour ago never locks — even when
the operator who signed in has gone home and the next shift records readings under their name. Backend
V55 adds two fields to the same `offlineSession` block: `endAtTokenExpiry` (off by default) and
`tokenGraceMinutes` (default 60, clamped to 0–720; `TOKEN_GRACE_MINUTES_BOUNDS`). Switched on, the
session also locks `tokenGraceMinutes` after the token's `expiresAt` (server time), **online or not**.
Online an expired token already ends the session; offline this is what ends it.

`evaluateOfflineSession` takes both rules and the **earlier lock wins**; either may be on alone. The
clock guard, the held-back lock over an open asset form and the sign-out that deletes nothing are the
same. The warning appears 30 minutes before (`TOKEN_WARNING_WINDOW_MS`), «نشست شما ساعت … به پایان
می‌رسد» ("your session ends at …"), and the login page says «زمان نشست شما به پایان رسید»
("your session has ended") with the reason `offlineLockedToken`. A device that never received the
fields never applies the rule.

## What an inbox pull does to offline work

`mergeInboxIntoLocalSheets` is where every server-side lifecycle decision lands on the device.
It runs on every pass, against rows that may hold hours of work nobody else has a copy of, so
its rule is narrow: **update what the server owns, never destroy what the operator did.**

| While the tablet was offline | On the next pull |
|---|---|
| The deadline passed | The draft is marked `EXPIRED` locally (`expireStaleLocalDrafts`) — the operator learns it before a round trip, and the readings stay |
| A supervisor **extended** an expired round | New `dueAt`, status back to `IN_PROGRESS`, failure banner cleared, readings intact, submittable again |
| A supervisor **cancelled** the round | The sheet leaves the inbox and the draft is blocked. The readings stay — a cancel is reopenable |
| A cancelled round was later **extended** | Same as the extension row: it comes back editable, with the work still in it |
| A completion was rejected as `EXPIRED` but finished **in time** | Re-queued with a **fresh `clientActionId`** — the old one was already answered, so reusing it would read as a replay |
| A completion is **still queued**, and the bundle names another assignee or an open round | Nothing in the row changes (`isQueuedCompletion`, issue S-24): only the submission's own answer decides it. Who may send it is its owner, so a hand-over on the server cannot strand it |
| A completion genuinely finished **late** | Left refused. Reviving it would push work the server has already ruled on, on every pass, forever |
| A completion was submitted but never sent, and the deadline passed | Marked failed/`EXPIRED`, data kept, available as a void submission when it is pushed |
| A supervisor **approved** the completed round | The local row takes `serverStatus: 'APPROVED'` and stays delivered. Nothing else changes: the readings are the record of what happened at the equipment, and a review is not a reason to touch them |
| Nothing changed | Nothing changes — the merge is idempotent across passes |
| The server sent one round whose issued parameter dictionary (`entrySchema`) is incomplete | That round is skipped and its local copy stays as it was. It still counts as assigned, so it is not marked revoked. Every other round, the form catalogue, the lookup lease and the asset directories still refresh. Opening the round shows «تعریف صادرشدهٔ پارامترهای این لاگ‌شیت ناقص است» ("the issued parameter definition of this log sheet is incomplete") (issue P-11) |

**Units of writes.** The inbox pull passes `commit: work => commitPull(scope, work)`. Each round
is its own session-checked transaction, and so is the closing revocation and expiry pass. A
session change still stops the merge at the next unit, before any write for the new session.
An operator's save waits for one round's merge, not for the whole inbox (issue P-11). Only
`InvalidLogSheetBundleError`, thrown before any write, is skipped. Every other error still fails
the pull.

> **Absence is not a reason.** The inbox says only that a sheet is no longer assigned, never
> why: released, reassigned or cancelled all look identical. `shouldMarkDraftRevokedForMissingInbox`
> therefore blocks the draft either way but only ever *adds* the vaguer «واگذار شده» wording —
> once the row already knows it was `CANCELLED`, from opening the sheet online or from a
> `CANCELLED` submit outcome, a later pull must not talk it back down to a guess.

**A read older than a delivery does not undo it (issue S-08).** A pull can ask the server, and
the batch that delivers a round can reach the server, in either order: when the answer was read
first it still says `IN_PROGRESS`, and merging it after `markLogSheetDelivered` would turn the
round into a synced `IN_PROGRESS` row — a «reopened» round to `isReopenedAfterSync`.
`services/sync/deliveryOrder.ts` orders them without a clock: every reader takes a mark *before*
it asks (`markBeforeServerRead`), every delivery records the sequence for its round
(`noteRoundDelivered`), and a merge skips a round delivered after its own mark
(`deliveredAfterRead`). The inbox pull (`useInboxSync`), `fetchAndApplyBundle` and the fill page's
open-refresh pass their mark; a caller with none merges as before. The sequence lives in memory, per
page: a delivery made by another tab is not seen, which is the same reach as the batch itself.
A supervisor's real reopen is read after the delivery, so it still lands.

**The same holds for one reading, and for the round's answers, delivered as progress (issue S-55).** The accepted push clears
`locallyEditedAt`, and a bundle asked for before it would put back what the reading replaced. The merge keeps what was delivered after
its mark (`readingDeliveredAfterRead`); the next bundle speaks for the server again. What memory cannot see, the server refuses
(backend `docs/log-sheets.md`, *Who wins when two people have touched the same sheet*, rule 4). Regression:
[`lateBundleAfterProgress.test.ts`](../src/services/sync/lateBundleAfterProgress.test.ts).

**A mark only goes up (issue S-59).** `locallyEditedAt` is the clock's time, or one more than the highest mark of the round when the clock was
set back (`nextEditMarker`). It orders edits; the time of a reading is `updatedAt`.

Regression tests: [`logSheetLifecycle.test.ts`](../src/services/sync/logSheetLifecycle.test.ts),
[`deliveryOrder.test.ts`](../src/services/sync/deliveryOrder.test.ts).

---

## `APPROVED`: a status this device must treat as ordinary

The server gained an `APPROVED` status — a supervisor's sign-off laid on top of `SUBMITTED`. On
this device it means **exactly** what `SUBMITTED` means: the round is delivered, the server owns
it, and nothing here behaves differently.

That sounds like it needs no work, and that is the trap.

**An unhandled status is not inert.** Every branch of `alignLocalWorkflowWithServer` ends in
`return null`, which means *nothing to do*. A status it does not recognise therefore falls all the
way through and leaves the stale local draft **alive and editable** for a round the server has
closed. The operator edits it, submits, the server voids it as superseded — and from their side
the work simply vanished, with no error anywhere on either machine.

So the completed test is a named function rather than a comparison, and every check that read
`serverStatus === 'SUBMITTED'` now goes through it:

```ts
// src/types
export function isCompletedServerStatus(status?: LogSheetServerStatus | null): boolean {
  return status === 'SUBMITTED' || status === 'APPROVED'
}
```

| Reader | Why it has to accept both |
|---|---|
| `alignLocalWorkflowWithServer` | Resolves the local copy — `'mark-synced'`. The failure above |
| `canContinueReopenedLogSheet` | Refuses «ادامه‌ی کار» on a closed round. An approved round is *further* from reopenable than a completed one |
| `canSubmitLogSheet` | Blocks a second submit of work the server already holds |
| `isSupersededSyncError` | Recognises "somebody else's completion beat mine" |
| `loadLogSheetsForSessionUser` | Decides whether an archived row was this operator's own completed work |

Two writes are worth knowing about:

- **`applyLogSheetBundle` stores the server's own status**, `serverSheet.status ?? 'SUBMITTED'`,
  where it used to hard-code `'SUBMITTED'` on the completed branch. That was harmless while
  `SUBMITTED` was the only completed status and became a lie the day `APPROVED` existed — the row
  would disagree with the server about a value the list chip and the reopen detection both read.
- **The batch-submit outcomes still write `'SUBMITTED'`**, because that is genuinely what the
  response tells us: an outcome of `SUBMITTED` means this device just delivered it, and a
  `DUPLICATE` or `SUPERSEDED` carries no status at all. The next bundle refresh corrects a round
  that had already been approved. Nothing reads the difference — both go through
  `isCompletedServerStatus`.

**An approved sheet is never in the inbox** (the server's inbox is `ASSIGNED` and `IN_PROGRESS`
only), and `shouldMarkDraftRevokedForMissingInbox` has an allow-list of `ASSIGNED` /
`IN_PROGRESS` / `PENDING` — so its absence is not read as a revocation.

Regression tests: [`approvedLogSheet.test.ts`](../src/services/sync/approvedLogSheet.test.ts) and
the `APPROVED` cases in [`logSheetWorkflow.test.ts`](../src/utils/logSheetWorkflow.test.ts).

---

## How long a round stays on this device

This section is the whole answer to «how long does X stay on this tablet», for every kind of thing
the app stores and every state it can be in. Nothing is deleted anywhere else; if a case is not in
these tables, it is kept.

`cleanupLocalLogSheets` (`cleanupLogSheets.ts`) deletes local rounds the device no longer needs —
from `logSheets` only, never anything on the server. **How long each kind stays is the server's
decision** (backend roadmap §41, V24): three settings in the panel's «تنظیمات», delivered on
bootstrap as `deviceRetention`, stored in `settings.deviceRetention`, and turned into windows by
`resolveRetentionWindows` (`deviceRetention.ts`). The decision for one row is
`isEligibleForLocalPurge`, which is pure.

### When the purge runs — and when it does not

| Trigger | What runs |
|---|---|
| The end of every sync pass that reached the server | the round purge (`purgeLocalLogSheets`, over the one read of the table the pass makes), then the form-submission purge (`cleanupLocalFormSubmissions`, same `deviceRetention` windows), then the attachment queue, which ends by dropping the bytes of files uploaded more than 7 days ago (`purgeSyncedAttachmentBlobs`) |
| The app comes online (or starts online) **with a session** | the round purge (`useSyncManager` → `cleanupLocalLogSheets`) then the form purge (`cleanupLocalFormSubmissions`) |
| Start-up with a session, and sign-in — **online or not** | reference lists whose lease ended (`expireLookups`) — the only expiry that runs offline |
| Opening a lookup field | that one list, if its lease ended |

**So offline, and without a session, nothing about rounds or files is ever deleted by time** — unless
the server switched on the [hard age ceiling](#data-age-ceiling), which runs at app start and ends
every «never» in these tables. A
window that passed while the tablet was offline is acted on at its next sync. The settings arrive
on bootstrap — always at sign-in; otherwise when the app opens, comes back online or pulls the inbox,
and only if the last bootstrap is an hour old (there is no timer of its own) — and an offline tablet
runs on the last values it saw.

**Which clock.** A retention **age** is measured on this device's clock against this device's own
stamps (`syncedAt`, `submittedAt`, `uploadedAt` are written with `Date.now()`), so a wrong clock
shifts it but cannot mix two clocks. Anything compared with a **server** time — the deadline guards
(«reopened», «undelivered») and an expired draft's age, which counts from `dueAt` — is converted to
the server's clock first (`serverNow(now)`, see «The server's clock, on this device»).

**Which settings.** Below, «synced window» is `syncedRetentionHours` (1–720, default **24**), «the
switch» is `unsyncedPurgeEnabled` (default **off**) and «unsynced window» is
`unsyncedRetentionHours` (72–8760, default **168**). A tablet that has never received the block runs
on the constants it shipped with (24 h / 7 days / 24 h — last column).

### Rounds (`logSheets`), state by state

| Local round | With the server's settings | Never received any (an older server) |
|---|---|---|
| **Draft, being worked on** (deadline not passed, not cancelled or taken away) | never | never |
| **Draft whose deadline passed, with edits the server has not kept** — undelivered | **never, whatever the settings** (issue P-05) | never |
| Draft whose deadline passed, **with no edits** of its own, or whose edits the server kept as late progress (`lateProgressKeptMarker`) | never — or, with the switch on, the unsynced window after `dueAt` | 24 h after `dueAt` |
| Draft **cancelled** by a supervisor, or **taken away** (released, reassigned, taken over — `REVOKED`) | never **while its deadline stands** — it is still a draft. Once the deadline has passed the device marks it expired (`expireStaleLocalDrafts`) and the two rows above apply: kept for ever if it holds unkept edits | the same, with 24 h for the case without edits |
| **Submitted, waiting to sync** (`pending` / `syncing`) | never | never |
| **Synced** — accepted (`SUBMITTED`, `DUPLICATE`) | the synced window after `syncedAt` → `submittedAt` → `updatedAt` → `createdAt` | 24 h |
| Synced, then **reopened** by a supervisor (`isReopenedAfterSync`) | never while the new deadline stands; then the synced window | the same |
| **Refused but held by the server** — `SUPERSEDED`, `CANCELLED`, or `EXPIRED` answered `kept: true` (late work, backend V25) | never — or, with the switch on, the unsynced window after `submittedAt` → `updatedAt` → `createdAt` | 7 days |
| **Refused and held nowhere else** — `VALIDATION_ERROR` (waiting for the operator's correction), `ERROR`, too large to send, an `EXPIRED` an older server did not keep, any answer with `kept: false` | **never, whatever the settings** (issue P-05) | never |

«Undelivered» is one definition, `isUndeliveredRound` (`undelivered.ts`) — the same one the
dashboard's «ارسال‌نشده» card and the report to the panel count — and the purge asks it **before**
any window, so no setting, legacy constant or clock can delete the only copy of a reading. Such a
round leaves the tablet only by being delivered, or by a wipe an administrator ordered (below).

**Archived snapshots** (`logSheetUserArchives` — another operator's round, kept when a shared tablet
changed hands) are **never removed by time**. One goes when its owner's live copy of that round is
delivered (synced) — on that owner's next sync or sign-in on this tablet — or when the owner restores
it into the live round. Until the owner comes back, it stays.

### Everything else the app keeps

| What | When it goes |
|---|---|
| **A file waiting to upload** (`pending`, or `failed` and still retried) | pins the round until delivery; older orphan rows require a matching capture owner and a server sheet ID |
| A file **uploaded** (`synced`) | its **bytes** are dropped 7 days after upload, at the end of a sync pass; the row stays, so the form still shows it and fetches it from the server when online. The row goes with its round |
| A file **parked** (refused for good, not retried) | with its round, when that round is purged — **except** one parked by a 403 (a voided round's evidence the server would not take): kept even then, being the only copy |
| A file the operator removed | at once if it never reached the server; otherwise kept as «to delete» until the server confirms the delete |
| **NFC fault reports** | **never** — sent ones stay too; only a wipe or clearing the app's data removes them |
| **Reference lists** (lookup, backend §31) | when the lease runs out — per list, `device_lease_hours` (default 24) counted from the last sync that refreshed it, checked at every start and sign-in **even offline**; when the device clock reads earlier than the server time it last saw for that list; when no assigned round **and** no FILL-able form needs the list any more (next `syncRequiredLookups`); when the server answers 403/404 for it; and at sign-out (`clearAllLookups`, form lists and round lists together) plus the `requiredFormLookups` key, the offline-session lock and a wipe — personal data. Drafts, queued finals and signature blobs are not in these stores |
| **Ad-hoc form submissions** (`formSubmissions`) | open drafts and pending or syncing finals: never. Synced `SUBMITTED` / `APPROVED` / synced `VOIDED`: the synced window, same `deviceRetention` as a delivered round (`cleanupLocalFormSubmissions`). Finals awaiting validation correction: never. Conflicted rows stay on the device. Failed finals remain on the device under every retention policy. A dirty draft and an unsynced final are also kept when history is merged |
| Plant reference data from round bundles (assets, classes, field definitions, locations, templates, units) | never removed; each bundle overwrites what it carries |
| The inbox snapshot | replaced by every inbox pull; cleared at sign-out, the offline-session lock, a user switch and a wipe |
| The session (`authSession`) | online: when the server says it ended (401), when its expiry passes on the server's clock, or when the device-status check finds this device revoked with enrolment on; offline: kept — until the offline-session lock, if the plant switched it on; sign-out and a wipe |
| The last server contact (`sessionLastContactAt`) | at sign-out, the lock, a 401 and a wipe |
| The measured server clock (`serverClock`) | never; each new measurement replaces it. A wipe removes it |
| Settings (server address, sync interval, orientation, the server-owned policies) | never — a wipe keeps only the server address |
| The device key (`mfdcs-device-identity`) | when its device is revoked and this device asks to enrol again («درخواست ثبت تازه»), or once a wipe's confirmation has reached the server; never at sign-out |

### What sign-out does to a pass under way

`SyncManager.stop()` aborts the session's signal, and every pass and immediate push carries the signal it
began with (S-39). A request takes the token stored when it leaves, so a lane without that signal
would send the rest of one operator's queue as the next operator's. A new lane takes the signal as a
parameter and never reads it from the manager.

### Whose unsent work is said to whom (backend roadmap §81, 2026-12-31)

**A warning is about the person reading it. A fact about the device is said as a fact about the device.** Work is sent only under its owner's session, so
nobody else can do anything about it. `services/sync/unsentByOwner.ts` counts once and gives the numbers for each owner; `wipeInventory()` is their sum, so the
two cannot disagree.

| Where | What it says |
|---|---|
| Sign-out | The person's own work. If others' work waits too, one quiet line says it is not theirs. **Only others' work: no question** |
| Sign-in page | How many people have work here. No names, no titles |
| Dashboard, «ارسال‌نشده» | The person's own, for an administrator too |
| Settings, «کارهای ارسال‌نشدهٔ این تبلت» | Owner, kind and count, for a person with plant-wide access |
| The report to the panel, the wipe report, the age ceiling, the purge | **The whole device**, as before |

The count reads each table in one piece and keeps no remembered number: another tab may have written since (issue S-60).

Work with no recorded owner counts as the present person's, and when the person's id is not known yet the dialog speaks about the device: a warning too many is better
than work forgotten.

Two false counts were found by the live test and are fixed. A draft made on another tablet and pulled from the feed arrives **delivered** (issue S-53). When the server takes a
person's edits, the same edits in their archived copy are settled too (`settleArchivedEdits`, issue S-54); a reading that exists only in the copy still counts.

### What removes everything at once

| Event | What goes | What stays |
|---|---|---|
| Sign-out | the session, the bound user id, the inbox snapshot, reference lists (`clearAllLookups` — form lists and round lists), the `requiredFormLookups` lease key, the last server contact | every round, form draft, queued final, signature blob, other file, report, archive and setting — a shared tablet's next operator must not destroy the last one's unsent work |
| **The offline-session lock** (backend V28) | the same as sign-out | the same as sign-out |
| **A revoke found by the device-status check** (backend V28, enrolment on) | the same as sign-out | the same as sign-out — and the device key, which a new enrolment replaces |
| **A wipe ordered by the server** (backend V28) | everything above, **unsent rounds included** | the server address; the device key only until the confirmation lands |
| Clearing the app's data, uninstalling, a factory reset | everything, the key included | nothing |
| A database from a **newer** build (a rollback) | if it holds anything unsent: nothing — the app refuses to start and says why; otherwise the whole database is deleted and recreated, which loses only what the server already has (synced rounds, reference data) and the settings row | the device key (its own database) |

<a id="data-age-ceiling"></a>

### The hard age ceiling (backend V77, roadmap §42)

`services/sync/dataAgeCeiling.ts`. **The other purges never delete the only copy of anything; this one
does, on purpose**, when an administrator switched it on: `deviceRetention.maxDataAgeEnabled` (exactly
`true`) and `maxDataAgeDays` (7–365). Absent, unreadable or off, it deletes nothing.

**When it runs.** In `main.tsx`, after the server clock is loaded and **before the first render** — no
network, no session. Then every hour (`startDataAgeCeiling`), and at the end of every sync pass, after
that pass has tried to deliver. An error is logged and changes nothing: it can neither stop the app nor
a sync.

**What ages, and goes, as one item**

| Item | Holds |
|---|---|
| a round | its row, the files its owner captured, its unsaved editor input |
| a file of somebody else, or whose round is gone | itself — the new holder's work must not keep it alive |
| an archived copy (`logSheetUserArchives`) | itself |
| a form draft or filing | its row, files, unsaved edits |
| an NFC fault report | itself |
| input of a form never saved once (`form-editor:… "new"`) | itself |

**How age is counted.** Not from the stamps on the rows: they are this device's clock at the time, and a
tablet that believed it was 2001 would lose last week's round today. `syncMeta['dataAgeLedger']` keeps,
per item, a `marker` of its latest activity and `seenAt`, the corrected time (`serverNow()`) this device
first saw that marker. New activity gives a new marker and a new count. `updatedAt` and `syncError` are
not in the marker, because a sync that changes nothing must not keep an item alive. No ledger, an
unreadable one, a first run: the count starts now.

**When an item goes**

1. `seenAt + N days`. For open work **the server holds** (an untouched round, a draft filing saved
   there), the later of that and the last server contact: it would only be downloaded again.
2. Shortening N adds three days (`graceUntil`) before the new value can delete anything.
3. **At risk** — deleting it would lose something: `holdsUndeliveredReadings` / `holdsUndeliveredAnswers`
   (`undelivered.ts`, shared with the pre-wipe inventory), an unsent file, unsaved input, or a file the operator
   removed and the server has not been told about (issue S-27). Such an item is
   announced from three days before, and goes no sooner than 24 hours after `warnedAt`, the first
   announcement. New activity withdraws the announcement.
4. A row being sent right now is skipped, except at app start, where «syncing» means a killed app.

A stamp in the future (a clock that ran fast and was corrected) is read as now, so the correction gives
time back. `serverNow()` never runs below the last server time seen, so setting the clock back gains
little.

**One transaction** holds the read, the decision, the deletion and the note of what was deleted. The
decision has no `await` in it: one that asks the database nothing lets IndexedDB commit early, and Dexie
then refuses the pass (`PrematureCommitError`, found by the tests).

**Telling people.** `DataAgeNotice` on the dashboard and on the login page, from `store.dataAgeNotice`.
Undelivered items removed wait in `syncMeta['dataPurgeReports']` (at most 500, newest kept) and go to
`POST /api/sync/purges` at the end of a sync pass, 100 at a time; a row is forgotten only after the
server has answered, and its `clientId` makes a second delivery harmless. After a failure it waits ten
minutes. Each row says what the work was and whose. **Never put a reading in it.**

**What stays**: equipment names, templates, form definitions, settings. And a tablet never opened again
keeps everything, because nothing runs on it.

Tests: `dataAgeCeiling.test.ts`, `deviceRetention.test.ts`.

### Who may delete operator work (backend roadmap §62)

The tables above say *when* each store empties. This one lists every code path that deletes a row
from a work store, and the condition that guards it — the inventory §62 starts from. A new deletion
belongs here, with its condition, or it is a finding.

| Store | Path | Deletes only when |
|---|---|---|
| `logSheets` | `purgeLocalLogSheets` (`cleanupLogSheets.ts`) | `isEligibleForLocalPurge` holds, re-checked inside the transaction: never an active draft, a round waiting to sync, a reopened round inside its deadline, or a round the server does not hold (P-05) |
| `logSheets`, `logSheetUserArchives`, `formSubmissions`, `attachments`, `nfcFaultReports`, `form-editor:*` | `applyDataAgeCeiling` (`dataAgeCeiling.ts`) | an administrator switched the ceiling on, nobody touched the item for N days, and — when it is undelivered — it was announced at least 24 hours before. **The one deletion by age that takes undelivered work**, and the only one that reports it |
| `logSheets`, every store | `deviceWipe` | the server ordered a wipe of this device (V28); confirmed with the device key |
| every store | `openDatabase` reset | the database is from a newer build **and** `countUnsyncedWork()` is 0 |
| `logSheetUserArchives` | restore, or the delivery of the round it shadows | the archived work was restored or reached the server (archives are kept otherwise, by design) |
| `attachments` | `removeAttachment` | the operator deleted the file and it never reached a server owner; otherwise it is only marked `pendingDelete` |
| `attachments` | `drainPendingDeletes` | marked by the operator, and the server confirmed the delete or answered 404 — or the owner is already delivered, when only the local copy goes |
| `attachments` | `deleteSynced…For…` with a purge | `synced`, or parked by anything but a 403 |
| `attachments` (bytes only) | `purgeSyncedAttachmentBlobs` | `synced` for 7 days; the row stays |
| `formSubmissions` | `deleteLocalFormDraft` (`formDraftSync.ts`) | the operator cancelled the draft **and** the server answered `OK` or `NOT_FOUND` to the discard |
| `formSubmissions` | `purgeLocalFormSubmissions` | `isEligibleForFormLocalPurge`, re-checked in the transaction, and none of its files is unsynced or waiting for a delete |
| `attachments` | `remintTakenAttachment` | inside one transaction with the copy under a new id and the answer rewritten to name it (P-06) |
| `syncMeta` `form-editor:*` (unsaved keystrokes) | the editors' `clearRecovery` / `forget` | the values were just saved into the round or the filing, the draft was discarded, or the operator closed the entry dialog without saving |
| `syncMeta` `form-editor:*` | `purgeOrphanEditorRecovery` (`editorRecovery.ts`) | the round or filing it belongs to is gone — or, for a filing never saved even once, its last keystroke is older than 30 days (`NEW_FORM_RECOVERY_MAX_AGE_MS`, P-12). Deliberate and documented in P-12. While the age ceiling is on it leaves these to the ceiling, which warns first |
| reference lists, the inbox snapshot, the session | sign-out, the lock, lease expiry | always — these hold no operator work |

There is no other delete. Three unguarded deletes with no caller — `deleteLogSheet` /
`removeLogSheet`, `deleteFormSubmission` and `deleteAttachmentsForLogSheet` — were removed on
2026-12-12 (issue S-02); clearing a round by hand is backend roadmap §42, not built.

### What the server deletes (backend roadmap §62, the server half — 2026-12-17)

Read from the backend's code and its foreign keys (every `ON DELETE CASCADE` in `docs/schema.md`'s
appendix). Once the server holds operator work, these are the only paths that remove it:

| Store (backend) | Path | Deletes only when |
|---|---|---|
| `log_sheets`, `log_sheet_entries`, revisions, void submissions, `log_sheet_action_log` | — | **never.** No code path deletes a round; every table that hangs off one by `ON DELETE CASCADE` is therefore never cascaded either. A round leaves the record only by being `CANCELLED` or `EXPIRED`, which keeps its rows |
| `attachments` of a round, and the file | `DELETE /api/attachments/{id}` (`AttachmentService.delete`) | the caller may write the round (its holder, or `LOGSHEET_COMPLETE_WEB_ANY`), the file is not a void's evidence (V15), and the round is not `APPROVED`. **Deliberately allowed on a `SUBMITTED` round and for a file a reading still names** (`AttachmentApiIntegrationTest.everyOtherStatusStillAllowsDeletion`, `aReferenceLeftDanglingByADeleteDoesNotWedgeTheField`): a refusal there would wedge the tablet's delete queue. The tablet itself never asks once its copy of the round is delivered (`drainPendingDeletes`). The file goes only after the row's transaction commits (B-05) |
| `attachments` of a round, and the file | reclaim (`AttachmentService.reviewExpiredAttachment`, from the sweep) | the row was a leftover replaced by a newer capture **and** nothing names it — not the reading, not a revision, not a void submission — re-checked under the round's lock after `app.attachments.reclaim-grace-days` (7) |
| a stored file with no row | `AttachmentSweepService` | no row names it and it is older than `app.attachments.sweep.grace-hours` (24) — an upload whose row never committed, or a file whose row was deleted above |
| `attachments` of a filing | `DELETE /api/attachments/forms/{submissionId}/{id}` | the filing is a `DRAFT` the caller may edit, and `expectedUpdatedAt` matches when the tablet sends it (409 otherwise) |
| `form_submissions` (and, by cascade, its revisions, action log, attachment rows and `form_parameter_readings`) | `FormSubmissionService` discard | a `DRAFT`, discarded by its own author, at the version they saw (or with the draft's own action id), **never reopened** — a filing with review history is never deleted |
| `form_parameter_readings` | `FormParameterReadingService.replace` | a projection of a filing's lines, rebuilt from the filing itself; a retired pair is kept inactive for the alarm evaluation |
| `nfc_fault_reports` | panel delete (`POST /nfc-fault-reports/{id}/delete`) | an administrator's explicit action under its own permission |
| an asset's form readings, alarms, condition events (`ON DELETE CASCADE` from `asset_entries`) | asset delete (`MasterDataDeleteService`) | **since 2026-12-17, never while any exist**: an asset read only through forms had no log-sheet entry, passed the old guard, and its form readings, alarms and condition history went with it (backend `MasterDataDeleteIntegrationTest.anAssetWithARecordFromFieldDataIsNotDeletedWithIt`). An asset on any round, any status or activation history or any maintenance need is kept too; it is deactivated instead |
| a user | `UserService` delete | every table of operator work names users `ON DELETE RESTRICT`, so a user who did anything cannot be deleted; only their sessions and form-history counters cascade |
| everything | backups and restores | operator procedure, `docs/backup.md` |

What is **not** operator work and is deleted freely: expired device challenges, evaluated alarm
evaluation requests, import jobs and their files, reference-list import files, sessions. A
reference list or item is deleted only while no answer or device names it (backend V23's guards).

### Three examples, on the default settings

- A round synced at 10:00 Monday is in History until the first sync after 10:00 Tuesday. Its photos'
  bytes went a week after their upload at the latest — or with the round, whichever comes first.
- A round refused as `VALIDATION_ERROR` stays until the operator corrects and sends it, however long
  that takes and whatever the switch says. Refused as `SUPERSEDED` (kept on the server), it stays for
  ever with the switch off; with the switch on and 168 h, until the first sync a week after it was
  submitted.
- A draft whose deadline passed with three readings in it stays for ever (undelivered) — unless the
  server keeps those readings as late progress, after which it is an expired draft whose readings the
  server holds: kept for ever with the switch off, a week after `dueAt` with it on.

**Before V24 these windows were constants** — 24 h synced, **7 days refused, 24 h past the
deadline** — and the last two deleted rounds whose readings had never reached the server
([issue P-01](issue.md#p-01)). The server default now keeps them.

**And the switch on never deletes the only copy ([issue P-05](issue.md#p-05), 2026-11-18).** The
first version of §41 purged every failed row and expired draft alike once `unsyncedRetentionHours`
had passed. `isEligibleForLocalPurge` now asks `isUndeliveredRound` first — the same question the
«ارسال‌نشده» count asks — and keeps everything it covers: a `VALIDATION_ERROR` waiting for the
operator's correction, an `ERROR`, an `EXPIRED` an older server did not keep, a refusal answered
`kept: false`, a draft with unkept edits. Such a round leaves the tablet only by being delivered —
or by a **wipe an administrator ordered** (backend V28, «Wipe on revoke» above). Clearing one by hand,
is not built (backend roadmap §42). A ceiling that removes even the only copy after N days is, since
backend V77 — separately, in the next section.

Four rules, all in `deviceRetention.ts`, that make sure a value nobody chose never deletes work:

1. **Never received → the shipped constants.** `settings.deviceRetention` is optional and has no
   entry in `DEFAULT_SETTINGS`; its absence is the signal. A tablet talking to an older server
   therefore behaves exactly as before. Do not add a default object: it would be
   indistinguishable from a value the server chose.
2. **Received but unreadable → server defaults, purge off.** A block that is not an object, an
   hour that is not a positive finite number (zero included — it would mean «now»), a switch that
   is anything but exactly `true`. Each field is read on its own, so one bad value costs nothing
   else.
3. **Clamped twice** — when `pullBootstrap` stores the block and again when the purge reads it, so
   a record corrupted in IndexedDB is held to the same bounds as one corrupted on the wire.
4. **A settings row that cannot be read purges nothing that pass.** The pass runs again after the
   next sync; guessing a window could delete what an administrator chose to keep.

A server that sends no block (or `null`) leaves the stored values alone, like `attachmentLimits`
and `mobilePolicy`; an offline tablet keeps the last values it saw. Regression tests:
[`deviceRetention.test.ts`](../src/services/sync/deviceRetention.test.ts),
[`cleanupRetention.test.ts`](../src/services/sync/cleanupRetention.test.ts),
[`retentionRoundTrip.test.ts`](../src/services/sync/retentionRoundTrip.test.ts) and the
«device retention» block of [`bootstrapLimits.test.ts`](../src/services/sync/bootstrapLimits.test.ts).

---

## Rounds the server has received in no form — «ارسال‌نشده» (backend V25)

`services/sync/undelivered.ts` is the **one** definition, read by the dashboard card
«ارسال‌نشده», the device-check page and the report to the panel:

| Counted | Not counted |
|---|---|
| A submitted round refused with nothing kept: `failed` with no `serverKeptAt` and an outcome other than `SUPERSEDED` / `CANCELLED` (`EXPIRED` from an older server, `VALIDATION_ERROR`, `ERROR`, too large to send, or a row an older app failed locally) — **or any outcome answered `kept: false`** (`serverKeepRefusedAt`, backend V26) | `synced`; still queued (`pending` / `syncing` — that is «در انتظار ارسال»); refused but kept (`serverKeptAt`, or `SUPERSEDED` / `CANCELLED` without `kept: false`, kept since backend V14) |
| A draft with edits of its own that can no longer travel as progress — expired, cancelled, revoked — unless the server kept those edits (`lateProgressKeptMarker` ≥ the newest marker) | An open draft (ordinary progress); a draft with no edits; an archived snapshot (its own store) |

**A refused form is not in this number, and is not silent either.** A final submission of a form that the server refused
was visible only inside «سوابق فرم‌ها»: the header said nothing and the dashboard counted rounds. `isRefusedForm` now
decides it, the header's count includes it, and the dashboard shows «… فرم به سرور نرسیده» with a way to it. Regression:
[`refusedCount.test.ts`](../src/services/sync/refusedCount.test.ts).

**The header's numbers come from one list of work** (`services/sync/localWork.ts`, issue SA-01): rounds, files, forms, NFC
fault reports and reasons for missed rounds, each with what is waiting, what was refused and which permission it needs. Work
whose permission the user no longer has is neither: the pass skips it, and the header says «… مورد بدون مجوز ارسال» instead of
«همگام‌سازی شد» (issue S-25). A new kind of local work is added there, or nobody counts it. `localWorkProtection.test.ts`
checks every kind against everything that deletes or counts local work: the inventory before a wipe or sign-out, both ordinary
purges, the age limit with its warning and report, and the guard on a database that cannot be opened.

The dashboard counts the viewer's rounds. The device-check page and legacy report count undelivered rounds across the tablet. The separate `inventory` object reports live rounds, archives, forms, NFC reports, files and editor recovery records at risk in a wipe. A reported zero describes the observation time. A missing inventory means the client supplied only the legacy metric.

**The report** (`services/sync/backlogReport.ts`) is `POST /api/sync/backlog` with the count and
the oldest, sent after a sync pass **only when** a count, inventory category or oldest timestamp changed, an hour has passed, or the
signed-in session is a different one (the server keeps it on the session's row — found live: a
second operator signing in with the count unchanged was otherwise never reported). The last report
is `syncMeta.lastBacklogReport`. Best-effort: its own try/catch, and a 403/404 from an older server
is swallowed. It is what lets a supervisor see a tablet holding work nobody has seen — and,
since issue P-05, exactly the rounds the local purge will never touch, whatever the switch says.

**It is not rebuilt on a tick that changed nothing (issue R-21).** Building it reads every round
and counts six stores for the pre-wipe inventory, and the sync tick runs every 30 s. A Dexie
middleware (`services/storage/localWorkVersion.ts`) counts this tab's writes to rounds, archives,
filings, files, NFC reports and unsaved editor input; bookkeeping in `syncMeta` does not count.
The report is rebuilt only when that count moved, the session changed, or `recheckAt` passed.
`recheckAt` is the earliest local deadline still ahead or the hourly resend, whichever comes
first, because a draft with edits becomes undelivered when its deadline passes without any write.
The memo is in memory only, so a restart rebuilds once.

**It names the build (backend V52).** The body carries `appVersion`, the build this tablet runs
(`services/pwa/appVersion.ts`, set at build time from `VITE_APP_VERSION` or the package version
and the build minute). A new build reports once even with nothing else changed. The panel shows
it on «نشست‌های اپ موبایل» ("mobile app sessions").

---

## Pull

### `pullBootstrap`

Master data plus server-owned settings (the attachment ceilings, the scanning policies, since
backend V24 `deviceRetention` — see «How long a round stays on this device» above — and since V28
`offlineSession`, which gained `endAtTokenExpiry` and `tokenGraceMinutes` in V55). All three
blocks land in one settings write. Staleness-gated:

```ts
pullBootstrapIfStale(maxAgeMs)
```

> The comparison is `elapsed >= maxAge`, not `>`. With `maxAgeMs = 0` — "pull now" — a strict
> `>` is false when no time has passed, so a forced pull did nothing. A test caught this; the
> code was wrong, not the test.

The attachment limits arriving here are what let the device refuse an oversized file **before**
the operator records it rather than after.

### `pullInbox`

The operator's sheets: assigned plus claimable pool.

**A round that has not changed is not sent again (backend issue R-68).** The app keeps the rounds of the last inbox exactly as they arrived
(`services/storage/inboxBundles.ts`) and names them in `X-Held-Bundles`, at most 100. The server answers `{unchangedId, version}` for an unchanged one, and the kept
round is **merged as if it had just arrived**: the merge depends on what the operator did meanwhile, so «unchanged on the server» does not mean there is nothing to do. The
copy belongs to one session on one site, goes with the inbox snapshot, and losing it costs one full download.

### Reference lists (backend roadmap §31 Phase 2)

Right after the inbox merge — which does not wait for this — `syncRequiredLookups` is called
with `loginLookupLease(requiredFromBundles(assigned), requiredFormLookups)`. That is the
assigned rounds' `context.requiredLookups` **union** the bootstrap lease of lists FILL-able
forms use. Nothing else: not every catalog on the server, and not a list no open round and no
fillable form named. The helper set-diffs, so passing only the rounds would drop the form
lists, and passing only the form lease would drop the rounds. It never throws: a list problem
must not stop the inbox, and a lookup field always has code-only entry to fall back on. Login
writes `requiredFormLookups` before the session is published; the inbox waits for that
in-flight bootstrap only when it is about to read the lease.

| Situation | What it does |
|---|---|
| A list no assigned round and no FILL-able form needs | dropped (set difference) |
| Never fetched, a pass unfinished, a revision behind the lease, or past half its lease | fetched page by page (500) from the stored `(updatedAt, id)` cursor — so an interrupted pass resumes and a held list fetches only what changed. The revision recorded is the **first** page's (backend AGENTS.md #217) |
| Current and within half its lease | nothing — each page is a row in the server's download log |
| 403 / 404 | the grant is gone: dropped |
| Network failure | kept as it is; tried again at the next pull |

Sign-out deletes every copy with `clearAllLookups` — form lists and round lists are the same
`lookupLists` / `lookupItems` stores — and deletes the `requiredFormLookups` key. The next
sign-in does not treat a previous operator's lease as already downloaded. Drafts, queued finals
and signature bytes stay; a recorded answer keeps its own `{code, label}`.

A copy is searched only while **usable** — a full pass reached the end, the lease runs, and the
device clock is not behind the last server time seen (`lookupStore.isUsable`). Otherwise the field
says why («not on this device», «still syncing», «lease ended») and takes a code.

Because the inbox is not pulled on the push tick, a list can lag behind the server while the
operator works. The field's **«به‌روزرسانی فهرست»** button (`refreshLookup`) fetches that one list
now: from its cursor, renewing its lease, dropped on 403 / 404, no other list touched. A field whose
definition sets `lookupAcceptsUnlistedCode` also offers «use this code» when a search finds nothing.

### The local-work archive, and the round trip that broke it

There is **one local row per server sheet**, and a tablet is shared. So when a sheet's ownership
moves, the row has to be cleared — otherwise the next operator opens it and finds the previous
one's readings. `alignLocalWorkflowWithServer` returns `reset-draft`, and `applyLogSheetBundle`
calls `archiveLocalWorkBeforeClear` **before** clearing: the operator's values are copied into
`logSheetUserArchives`, keyed by `(serverId, userId)`.

A round can be taken from the same operator twice. The second archive is **merged into the first**
(S-37): what only the earlier one holds is kept, this device's later reading of an asset wins, and a
completion still waiting for the server's answer stays a completion. Never go back to a plain `put`.

`loadLogSheetsForSessionUser` then merges those archives back into what the operator sees, as
read-only cards with a synthetic `archive:{serverId}:{userId}` id.

#### The rule that decides whether an archive is shown

```ts
if (
  liveRow &&
  resolveLocalWorkOwner(liveRow) === userId &&
  sheetHasLocalEntryData(liveRow) &&
  !archiveHoldsWorkTheLiveRowLacks(archived, liveRow)
) {
  continue          // the live row is the real copy; the archive is noise
}
```

Both of the last two clauses are fixes for bugs that were reproduced end to end, and the
reasoning is worth keeping.

**`sheetHasLocalEntryData` — ownership comes back, the work does not.**

- **A false revoke during sync** leaves the live row still holding the operator's values. Two
  cards for one sheet would be confusing and the archive adds nothing — hide it.
- **A reassignment** clears the live row. If the sheet is later assigned **back**, the same user
  owns that now-empty row again — so an ownership-only rule skipped the archive as stale and the
  readings became unreachable. They were still on disk and shown nowhere.

**`archiveHoldsWorkTheLiveRowLacks` — a partial restore is not a finished one.** Restore one of
two archived assets and the live row now holds work, so the sheet-level check above hid the card
— taking the restore button with it and stranding the second asset exactly the way the original
bug stranded everything. The question is therefore asked per asset: does the archive still hold
an answered asset the live row has nothing for? Found by running a two-pass restore in a browser
after a green suite; `restoreRoundTrip.test.ts` § *a restore finished in two passes* is the
regression, including the counterweight that a **complete** restore still drops the card.

#### Showing it is automatic; copying it back never is

Nothing is copied into the live sheet on its own, deliberately. The archive carries
`locallyEditedAt` markers, so restored values **win the next merge** — and while the sheet
belonged to somebody else, that somebody may have recorded their own readings, which an automatic
restore would bury with no trace. That is the log sheet 85 failure by another route.

So the copy back is an action the operator takes, having seen what it would replace. That is the
next section.

#### When the archive is removed

Two ways. Either the sheet is `submitted` + `synced` for that user — the work reached the server,
so there is nothing to recover and a permanent duplicate of their own round would be noise — or
the operator restored **everything** the archive still had to offer. A partial restore keeps it,
so the rest stays reachable rather than being stranded the way the original bug stranded it.

There is no time-based purge: an archive whose sheet never completes stays until it does.

Covered by `reassignRoundTrip.test.ts` (14 cases, including the neighbouring states the rule
must not have broken) and `liveReassignRoundTrip.test.ts` (the same sequence over bundles
captured from a running server).

### Restoring an archived round

**The round's own answers are part of all of this.** Archiving, resetting a reassigned draft,
archiving before a server overwrite and keeping the archived card visible all used to ask only
about answered *assets*; a round answered only at round level (every asset-less round) was then
cleared on reassignment with no archive at all. `sheetHasLocalWork` — an answered asset **or** an
answered round question — is the one definition now. In a restore the round appears as one more
unit, «پرسش‌های این کار», under the reserved id `ROUND_RESTORE_ID`, offered first, with the same
conflict and attachment rules as an asset; restoring it stamps `sheetFormLocallyEditedAt` and queues
a progress report, exactly as the questions card's own save does.

`restoreArchivedWork.ts` — `buildRestorePlan` and `restoreArchivedEntries`. The operator taps
**بازگرداندن مقادیر** on the archived History card, ticks the assets they want, and those are
written into the live sheet, which they then review and submit as normal.

#### Why per asset, and why conflicts start unticked

An asset the live sheet already answers is a **conflict**: somebody recorded a reading there
while they held the sheet. Both versions are shown, field by field with the class's own labels,
and the checkbox starts **off**. Assets nobody touched start on, because for those there is no
real decision. Nothing about the archive is destroyed by declining.

#### What a restore writes

Per chosen asset, starting from the live entry so a field the archive says nothing about is left
alone:

| | |
|---|---|
| A filled archived value | overwrites the live value |
| A **blank** archived value | is skipped — the operator's own blank is not a reading, and restoring it over somebody else's value would be a deletion dressed as a restore |
| `locallyEditedAt` | stamped **now**, not carried from the archive. The opinion is being formed at this moment by an operator who has just compared both versions; carrying the old timestamp would claim the edit predates values the server has since sent |
| `createdAt` / `updatedAt` | **not** restored. Those are the version of the entry this device last saw, echoed back on submit and checked by the server's `wouldBlankUnseenAnswer`. The live row's are current; the archive's are stale |
| `filledVia` | carried from the archive — the server never sends it back, so losing it would relabel a hand-entered row as NFC-scanned |
| `filledByName` | cleared, exactly as an ordinary save clears it. Attribution is the server's to re-stamp |

#### The attachment rule

Media is not in `formData`: the bytes live in `db.attachments`, and the form value holds only a
list of ids. Clearing the live row dropped those ids and left every file on the device — so the
field renders empty while the files are still there, and no amount of retyping brings a
photograph back. This is the half of the bug that had no workaround.

The invariant, which is what the tests assert directly:

> For every (asset, field) a restore writes, the ids in `formData` are **exactly** the ids of the
> attachment rows this device holds for that (sheet, asset, field), excluding rows already queued
> for deletion — deduplicated, and never an id that resolves to nothing.

Three consequences, each deliberate:

- **Nothing missing.** A file on the device is referenced even if the archive never knew about it
  — another operator may have captured it on this tablet. Dropping a reference does not delete
  the file, it hides it, and hiding somebody's photograph is a failure this codebase has already
  paid for once.
- **Nothing extra.** An id whose row is gone is not written. A dangling reference renders as a
  broken slot and misleads the field's counter. Those ids are counted and **shown** to the
  operator instead, so the loss is not silent.
- **Never an empty reference.** A field with no surviving rows is omitted from the restored
  `formData` entirely, rather than written as `{type:'attachment', ids:[]}` — a key that means
  "nothing" is exactly the contamination gotcha #87 is about.

No blob is read, moved, re-encoded or deleted. A restore is a reference-level operation, and
`restoreRoundTrip.test.ts` asserts the attachment table is byte-for-byte identical afterwards.

The per-field ceiling is **not** re-checked here. The server enforces it per
(sheet, asset, field, kind) at upload, as a 409 that frees itself; referencing files that already
exist on the device cannot make that worse, and dropping one to fit would be "missing".

#### When it refuses

`restoreArchivedEntries` rebuilds the plan internally, so a sync that landed between the dialog
opening and the operator confirming cannot make it write something they were never shown:

| Refusal | Means |
|---|---|
| `no-archive` | the archive is gone (submitted and synced, or already fully restored) |
| `no-live-sheet` | no local row for that server id |
| `not-your-work` | the sheet has been handed to somebody else again |
| `sheet-not-editable` | the live sheet is no longer a draft |

Each maps to its own Persian message, because "try again" and "this is not yours any more" call
for different things from the operator.

#### Two things a design for this got wrong, worth not re-proposing

This was designed on paper first (it was §7 of the server repo's `docs/roadmap.md`, now removed
because it is built). Two parts of that design were changed on contact with the code:

- **"Offer it only when the live row is empty."** That hides the action in precisely the case
  where the operator most needs it — the other operator did part of the round, and somebody has
  to decide which version stands. Those assets are shown as conflicts instead, both values
  visible, unticked.
- **"Record *why* a snapshot was archived, and offer the restore only for the reassignment
  case."** The built version never asks why. It asks whether there is anything to restore and
  whether the live sheet is this user's and still a draft — which are the conditions that
  actually decide whether the write is safe, are already knowable, and stay true whatever new
  archiving reason gets added later. A reason field would have been a second source of truth
  about the same question.

The paper design also did not mention attachments at all, which turned out to be the harder half
and the only part with no manual workaround.

#### Tests

`restoreArchivedWork.test.ts` (51) covers the plan, the readings, the attachment invariant, the
archive lifecycle and every refusal. `restoreRoundTrip.test.ts` (17) drives the whole reported
sequence through `applyLogSheetBundle` — so the archive it restores from is one the shipping sync
path produced — and includes the two-pass case. `liveReassignRoundTrip.test.ts` (10) repeats the
round trip and the restore over bundles captured from a running server.

### Capturing media: one recording, one row, one reference

Two rules hold this together, and both were learned from the same field report — *record a clip,
delete it, and the field is full forever*.

**One recording is saved once.** Every ending resolves the recorder's `finished` promise and the
component deliberately routes all of them — operator, duration cap, byte cap — through one stop
handler. A *manual* stop resolves `finished` from inside that handler, so the effect watching it
re-entered in the same tick, past a guard reading the stale recorder from its closure, and the
already-finished recorder returned the same blob again. `createCaptureGuard()` admits exactly one
save per recording; it is a closure in a ref because React state cannot see a second call in the
same tick.

**The reference is what the answer names plus what the device holds, less what was deleted here.**
`fieldReferenceFor(deviceRows, currentIds, deleted)` builds a field's id list from the answer and
`getAttachmentsForEntry` rather than adding to or subtracting from the `ids`
the render closed over. Two writes in one tick otherwise read the same stale list and one row ends
up named by nothing — and such a row is *invisible and countable at the same time*, because the
item list is built from the reference while the ceiling is counted from the device. That is what
turned a duplicated clip into a dead end: full field, empty screen, no button to press.

It also **adopts** an unreferenced row instead of ignoring it. That is deliberate and is the only
way a tablet already carrying an orphan can be freed: opening the field repairs the reference, the
row appears, and the operator can delete it. Narrow by construction — only rows for exactly this
(sheet, asset, field), which are that field's own captures. Nothing is invented, nothing deleted.

**A file with no row here is kept** (issue S-41): it came from another tablet, the panel, or a round this
device purged and a supervisor reopened. It is shown from the server while there is a connection. Removing
it writes a row that carries only the deletion, which `drainPendingDeletes` delivers. An id replaced by
`attachmentIdTaken.ts` is not kept: the fresh row names it in `idRemintedFrom`.

Both rules are exercised by `attachmentCapture.test.ts` and were verified in a browser against a
real draft sheet, for audio and for video.

### Bundle merge

`mergeLogSheetBundle` merges a server bundle into local state **without clobbering unsynced
local edits**. A sheet the operator has been filling must not be overwritten by the server's
older copy of it. This is the most delicate code in the sync layer and has the most tests.

The merge is **per entry**, keyed on `assetId`, and per entry it is all-or-nothing — there is no
field-level merging, so two people editing different fields of the same asset is last-writer-wins
by design.

Per entry, one question decides everything: **did somebody edit this asset on this device?** —
which is not the same as "does this device hold a value for it".

```ts
const localWins = preserveLocal && localEditsPending && existing?.locallyEditedAt != null
```

`locallyEditedAt` is stamped by `applyOperatorEntrySave` on every operator save, including one
that **empties** the entry — emptying it is an opinion too. Nothing that receives from the server
ever sets it. That is the entire property the rule rests on, and it is why the expression is a
single condition rather than a disjunction.

`localEditsPending` is false once the row is `submitted` + `synced`: everything it holds then came
from the server, so a marker still standing describes an opinion that no longer exists. Markers
are also cleared outright when the server accepts the work. Both, not one — the reopen-and-continue
path turns a delivered row back into a draft, which re-arms the gate for anything left behind.

#### A supervisor's decision about a reading (backend V87)

On a finished round a supervisor may choose another recorded reading, correct one or reject it, and then open the
round again for anybody (backend `docs/log-sheets.md` §6, *A supervisor decides which reading of one asset stands*). Nothing
here merges it specially: the round comes back as server work, no entry carries `locallyEditedAt`, and the server's entry
wins with its real author.

- **A rejected asset arrives empty with `rejection {at, byName, reason}`.** The asset's card shows «ثبت قبلی رد شد» and its
  dialog the reason (`RejectedReadingNote`), offline too. `rejectedReading` hides it as soon as anything is recorded here; the
  next bundle drops it. An older server sends none and nothing is shown. It is never sent back.
- **An old copy on this tablet does not undo the decision.** An operator whose own unsent copy is still marked as local
  work sends it, and the server ignores an entry equal to a reading that was set aside and not newer than it. The next pull
  brings the reading that stands. A new reading of the same equipment stands, even with the same numbers.

`readingDecisionReachesTablet.test.ts`, and against a running server «continued after a supervisor chose one reading and
rejected another shows what they decided» in `liveSyncScenarios.test.ts`.

#### The asset card is the server's, whoever wins the answers (backend V57–V58)

Each bundle entry carries an `assetCard`: criticality, operational status, live alarms, live
maintenance needs, the condition and the last accepted rounds, with `asOf` — the server time it was
read (backend `docs/log-sheets.md` §3, *The asset card beside each asset*). The merge copies it from
the server's entry **even when the local answers win**, because it describes the asset, not this
device's work; and drops it when the server sends none (an older server, or an asset deleted since).
It is never sent back: `assetCard` is not in the sync payload (`logSheetSync.test.ts`). Offline the
card is exactly as old as `asOf` says, and the card shows it as «به‌روز تا …» ("up to date as of …").

On the fill page `AssetCardPanel` sits above the asset form, and `AssetAlarmChip` beside the asset in
the list. `alarmedFields` marks each parameter with a live alarm — a restricted one from another unit
included — with a warning icon beside the field. The condition is shown only when it is not `NORMAL`
(`shownCondition`).

**More history is online only.** «سوابق بیشتر» calls `GET /api/log-sheets/{id}/assets/{assetId}/history`
with a keyset cursor and appends each page in memory; nothing of it is stored. `historyAvailability`
answers `ready`, `offline` (the site server is unreachable — the panel says so) or `unsynced` (a
round the server has not given an id yet, so there is no URL to ask). It is not offered when the card's
`recentRounds` is an empty list — the server found nothing older — and still offered when the list is
absent, because then the administrator set the count to 0 and the history is still there. A 403 (the
round no longer names the asset, or is no longer the caller's) is shown as a refusal, not as an empty
history.

**How far back it reaches is a setting (backend V66, 2026-12-12).** The card carries
`historyMaxRounds`: how many rounds, counted from the newest and the card's own included, «سوابق
بیشتر» may reach («حداکثر سوابق یک تجهیز با «سوابق بیشتر»» in the panel's settings, default 10,
0–100, never below the card's count). The server stops there whatever cursor it is sent, and each
page says `maxRounds` and, when older rounds exist beyond it, `limitReached: true`. The tablet does
not offer the button when `historyMaxRounds` is no higher than the rounds the card already holds
(`offersMoreHistory`), and at the end tells a ceiling apart from an asset with nothing older
(`historyEndNote`): «سوابق تا N دور اخیر نمایش داده می‌شود؛ دورهای قدیمی‌تر در گزارش‌های پنل است.»
versus «دور قدیمی‌تری ثبت نشده است.». A server before V66 sends neither field and pages to the first
round, as before.

**The history is drawn one row per parameter (2026-12-08).** The first version drew one row per round
and one column per parameter, so on a phone-width card only the first parameter fitted and the others
were off-screen with no visible scroll (reported with a screenshot where only `Discharge-Pressure` showed).
`historyGrid(rounds, fields, card)` in `utils/assetCard.ts` now transposes it: one row per
`cardColumns` entry — the parameter label, with a warning icon when `alarmedFields` names it — and one
column per round, headed by its Jalali date, a dot for the round’s worst severity and its time of day
(`formatJalaliDate` / `formatTimeOfDay`). The parameter column is sticky on the inline start
(`insetInlineStart`, so it stays on the right in RTL); a breached reading is bold red on a light
background (`data-breached`), an empty one is «—», and each value sits in `<bdi dir="ltr">` so a
negative number is not reordered by the RTL paragraph. Pages from «سوابق بیشتر» add columns, not rows.
The panel’s card (backend `fragments/asset-card.html`) has the same shape; `assetCard.test.ts`
covers the grid.

**Every reading parameter has a row, and the history folds (2026-12-08).** The server leaves blank and
media answers out of a round’s `values`, and `cardColumns` used to list only the keys answered in the
rounds shown — so when the last three rounds had answered only «وضعیت», the card showed one row and
the rest of the form looked history-less (reported with a screenshot of P-0101A). `cardColumns(rounds,
fields)` now takes `CardField`s (`key`, `label`, `dataType`) and lists every field whose type is a
reading — `image`, `audio`, `video`, `signature`, `location` and `lines` are left out unless an older
answer under that key is present — then any answered key the form no longer names; a blank is «—».
No rounds means no grid. Above the table «بستن سوابق» / «نمایش سوابق» (`aria-expanded`) hides the
table, «سوابق بیشتر» and its notes together; the choice is one per device
(`readHistoryCollapsed` / `writeHistoryCollapsed`, `localStorage` key `assetCard.historyCollapsed`,
open when the store is missing or throws), so an operator who finds it crowded closes it once.

**Form filings beside rounds, and the source (backend V67, 2026-12-13).** The card also carries
`recentFilings` — the asset's last accepted form filings that recorded readings on it, in the rounds'
shape (`formSubmissionId`, `readAt`, `formTitle`, `maxSeverity`, `breachedFields`, `values`) — and the
history page answers `filings` beside `rounds` when asked with `source=ALL` or `FORM`. `utils/assetCard.ts`
turns both into `HistoryOccasion`s (`kind` `round` or `filing`) in the server's order
(`compareOccasions`: newest first, a round before a filing at one instant, then the larger id), and
`historyGrid` reads either. A filing's column is headed with a «فرم» chip and the form's title as its
tooltip (`data-history-source="filing"`). «همه / لاگ‌شیت / فرم» above the table chooses the source,
one choice per device (`readHistorySource` / `writeHistorySource`, `localStorage` key
`assetCard.historySource`, «همه» when missing, unknown or unreadable); a new choice aborts any request,
drops what was fetched for the other one and starts its own cursor. `fetchAssetHistory` always sends
`source` (the server's default is `ROUND`, for older builds) and a cursor naming either
`beforeSheetId` or `beforeFilingId`. Two rules worth knowing:

- **The first page in «همه» starts after the newer of the card's last round and last filing**
  (`historyStart(card, 'ALL')`). The card holds the newest N of each list, not the newest 2N of the
  merged order; starting after the older of the two would skip every round between them. What the page
  repeats of the other list is dropped by kind and id (`appendOccasions`).
- **`occasionsOf` never shows a round as «فرم»**: a server before V67 ignores `source` and answers
  rounds, so with «فرم» chosen a page's `rounds` are left out, and with «لاگ‌شیت» its `filings`.

Nothing here is stored beyond the bundle, and nothing is sent back. `assetCard.test.ts` covers the
order, the cursor, the dedupe, the stored choice and the end-of-history wording per source.

#### Read-only texts arrive frozen, and never move a field (backend V62–V63)

Every JSON call through `apiClient` sends `X-Client-Features: layout-v1,otp-v1,captcha-v1` (`buildHeaders`; the second says this app can ask for a one-time code, the third that its login page can show a picture). A form's schema version carries `layout`, and a
round's bundle carries `layout` (`questions`, `classes` keyed by class id, `assets` keyed by asset id
— an asset's copy already includes its class's texts, so `layoutForAsset` reads one or the other).
Both are frozen by the server: a text edited later does not reach a round or a filing already
raised. A server refuses a new filing, a bundle or a claim with `409 CLIENT_UPGRADE_REQUIRED` to a
build that does not send the token, so an older app is never given texts it cannot show.

`formLayoutSlots` keeps the fields in their own order and puts each text immediately before the
next field the layout names that this form has; a text with no such field closes the list. It used
to rebuild the order from the layout and append the rest, which pushed every parameter an asset
adds of its own to the end as soon as its class had one text (backend AGENTS.md #282,
`formLayout.test.ts`). A text has no key: it is never an answer, never required, never counted.

#### Reference documents are the server's list, replaced whole (backend V60)

A bundle carries `referenceDocuments`: the published PDFs of the round's template, of each of its
assets and of each asset's frozen class — id, title, file name, size, revision, owner type and id,
and since backend V64 `mimeType` (`application/pdf`, `image/jpeg`, `image/png`) — never the bytes. `applyLogSheetBundle` writes it as a sheet-level property in all four write paths
(handed to someone else, delivered, ordinary refresh, new round), **outside** the per-entry decision:
it describes what the server publishes, not this device's work, so it is taken from the server even
when the local answers win, and it can never move a reading, a marker or `syncStatus`
(`referenceDocumentsMerge.test.ts`, «a refreshed list never takes an unsynced reading with it").
An absent or `null` list (an older server) keeps what the device holds; an empty list means every
document was withdrawn and is written. It is not in `toBatchPayload`. A form's list comes the same
way with the catalogue (`formCatalogSync.ts`) into `formDefinitions`.

<a id="tablet-visibility"></a>
#### What this user's tablet shows (backend V83)

Bootstrap carries `tabletVisibility` `{assetHistory, documents}`: the site's switch and the user's role, already combined by
the server (backend `docs/security.md`, «What a tablet shows»). It is stored in the settings row **with the user it was given
to**, because the next operator of a shared tablet may have another role. `utils/tabletVisibility.ts` reads it:

- never received (a server older than V83) → both show, as before;
- received for the signed-in user → that answer;
- received for somebody else → the capabilities of this sign-in, `CAP:TABLET_ASSET_HISTORY` and `CAP:TABLET_DOCUMENTS`, until
  the user's own answer arrives.

The server also withholds the data, so a refreshed bundle has none. What is already stored is removed in the same transaction
that stores the answer (`removeHiddenTabletData`): past rounds, filings and previous readings, or the documents list, from
**this user's** rounds and archives. Answers, markers, `updatedAt` and the sync state are not touched, so a round waiting to be
sent goes out as it was. A form's document list is replaced with the next catalogue. The pages check the rule as well when they
draw. Open alarms, needs and the condition are never hidden. Tests: `services/sync/tabletVisibility.test.ts`.

Opening a document is **online only** and stores nothing: `PdfViewerDialog` asks pdf.js to read
`/api/log-sheets/{id}/documents/{docId}` (or `/api/forms/{id}/documents/{docId}`) with the session's
bearer header through `apiClient.authorizedSource`, in 256 KB ranges, and `reportStatus` gives the
answer the same meaning as every other call — a 401 ends the session, any answer marks the server
reachable, and no answer at all (`isPdfNetworkFailure`: pdf.js 6 wraps a refused fetch as
`UnknownErrorException` «Failed to fetch» with no status) marks it unreachable.

A JPG or PNG (backend V64) opens in `ImageViewerDialog` instead: `apiClient.fetchBlob` downloads it
whole with the bearer header (an `<img src>` cannot carry one), which reports reachability and a 401
like every other call, and the picture is shown from an object URL revoked on close. Which viewer is
the type the server proved at upload; an absent or unknown type is a PDF (`documentMimeType`), so an
older server and a listing stored before V64 behave as before. A store the server cannot reach is
`503` and says «فضای ذخیره‌سازی فایل در دسترس نیست…» in both viewers — the document still exists.

`ReferenceDocumentList` separates two «cannot»s. No network (`isOnline` false), or a round the
server has not given an id yet, leaves nothing to try: the buttons are disabled. A server only
*believed* unreachable (`serverReachable` false) keeps them enabled beside
«این سند فقط با اتصال به سرور باز می‌شود». Until 2026-12-12 nothing probed the server on an idle
tablet, so that flag stayed false until some request succeeded; tested live on 2026-12-08, buttons
disabled on it stayed disabled after the site server was back. The recovery probe (issue S-01) now
turns it back within a minute, but a tap is still quicker than waiting for it: enabled, a tap tries,
and a success flips the flag for the whole app.

#### Decided inside the write

The ordinary refresh of a round being walked reads the stored row, then awaits — the context
merge, the session user — and only then writes. An operator can save an asset or the round's
questions in that gap, and a write built from the earlier read put back the values the save had
just replaced **and cleared its marker**, so the save vanished without ever being pushed. The
ordinary branch now writes through `updateLogSheetFrom(localId, current => …)`: the row is re-read
**inside one `rw` transaction**, and `mergeValuesFromRow` — the pure half of the merge that decides
entries, round answers and signature baselines — runs against it there. A save is either before
the transaction, and seen by the decision, or after it, and untouched. The builder must be
synchronous: an IndexedDB transaction commits as soon as nothing is pending on it. The
reset-draft and mark-synced branches hand the row to the server's version on purpose (with an
archive first when work would be lost) and keep their single read.

#### Signature verdicts (backend roadmap §32)

The bundle carries `signatureStates` — the server's verdict (`VALID`, `STALE`, `NOT_BOUND`) for
every signature on the round, keyed by owner and field — and the merge stores it with
`signatureBaselines`: for each `VALID` signature, this device's fingerprint of the answers it
covers **as this merge delivered them**. The field then shows «امضا پیش از تغییر …» when the
answers on screen no longer match that baseline, before anything is saved; a drawing not yet
delivered is judged against the `localFingerprint` taken when it was drawn. A device fingerprint
is only ever compared with another device fingerprint, never with the server's hash.

#### Why nothing about `formData` can answer this

Three predicates have stood here, and the two that read the data both lost real readings.

**Key presence** — `Object.keys(localForm).length > 0`. The server's web fill form posts every
field of every entry on every save, so one supervisor save wrote `{"Bar": "", "Status": ""}` onto
assets nobody had opened. The device then counted every asset in that sheet as its own work and
never accepted a server value for it again; an operator handed a reopened sheet could not see what
a supervisor had just entered, and their next submit sent the blanks back. Log sheet 85.

**Value presence** — `hasEntryFormData(localForm)`. It fixed the blanks and failed twice more. It
reads a *deliberate clear* as no opinion, so the next periodic sync restored the value the
operator had just removed. And — the failure that removed it from this expression entirely — **it
cannot tell a value this device entered from a value this device was sent.** After any sync the
local copy holds the server's own readings, so value presence is true for every filled entry on
the device from then on, whoever filled it. A supervisor correcting a reading in the browser
reached a device that had already decided it owned the entry: the correction never appeared, and
the device's next submit wrote the stale value back over it.

Both predicates are sound; both are the wrong question. The data looks identical whichever way it
arrived, so the answer has to be recorded when it is formed rather than inferred afterwards.

`hasEntryFormData` is still used — by the submit path, the progress UI and the `version(2)`
migration — and still asks about **values**, not keys. The predicate is `isValueFilled` in
[`entryTimestamps.ts`](../src/utils/entryTimestamps.ts), and it must keep meaning exactly what the
server's `FormDataValidationSupport.isAnswered` means:

| Value | Answer? |
|---|---|
| `undefined`, `null`, `''`, `'   '` | no |
| `[]` | no |
| `{ type: 'attachment', ids: [] }` | **no** — a non-empty object meaning *nothing attached* |
| `0`, `false`, `'0'` | **yes** — a reading of zero is a reading |
| any other object (a location coordinate) | yes |

#### Entries written before the marker existed

They hold real work and carry no proof of it, so under the rule above the server would win them.
The `version(2)` migration in [`db.ts`](../src/services/storage/db.ts) stamps them once, at
upgrade — every entry that holds data, in a sheet that is not already `submitted` + `synced` — so
they keep the old behaviour for exactly as long as they exist, which is until each sheet is
submitted and its markers are cleared.

Deliberately a bounded migration and **not** a permanent `|| hasEntryFormData(...)` in the merge:
an OR arm that only matters for old rows still runs on every merge, on every device, forever, and
carries the correction-losing failure with it — to protect rows that stop existing after the first
submit.

See AGENTS.md § Log sheet merge, and the server's `docs/log-sheets.md` § Who wins when two people
have touched the same sheet for the other halves of the fix. Regression coverage:
[`serverCorrectionWins.test.ts`](../src/services/sync/serverCorrectionWins.test.ts) drives the
whole sequence — sync, edit elsewhere, sync, submit — end to end.

#### Checking the merge against a real server

Every other test here builds its bundle by hand, which is the right way to cover behaviour and
shares one blind spot with the code under test: if the DTO the server actually sends has drifted
from the shape the fixtures assume, all of them stay green and none is about production any more.

[`liveBundleMerge.test.ts`](../src/services/sync/liveBundleMerge.test.ts) closes that. It runs the
shipping path — `applyLogSheetBundle`, a real Dexie database — over two bundles captured from a
running backend, and **skips itself** unless pointed at them, so it can never be mistaken for
coverage it did not provide.

To use it: fetch `GET /api/log-sheets/{id}/bundle` for an **open** sheet (`IN_PROGRESS`, assigned
to the user you authenticate as) into one file, change one entry from the web panel, fetch it
again into a second, then:

```bash
LIVE_BUNDLE_BEFORE=before.json LIVE_BUNDLE_AFTER=after.json LIVE_BUNDLE_ASSET=48   npx vitest run src/services/sync/liveBundleMerge.test.ts
```

The sheet has to be open. On a completed one — `SUBMITTED` **or** `APPROVED` — the device
correctly gives up its local copy, so the "operator's edit survives" case does not apply and will
fail. That is the merge being right, not the test.

---

## Attachment upload

**Code:** [`attachmentSync.ts`](../src/services/sync/attachmentSync.ts)

- **Only this operator's own work.** See below — on a shared tablet this is the difference
  between delivering evidence and destroying it.
- **One file at a time.** Concurrent large uploads on plant Wi-Fi finish nothing.
- **Only for sheets that exist on the server** — gated on `logSheetServerId`.
- **`syncStatus` is the queue**, and it is indexed.
- **Failure is retried, not dropped.** The blob stays until the server confirms it.
- **Deleted after confirmation**, and only then — the device's copy is the only copy until the
  server has it.
- **Deletions drain first**, before any upload in the same pass.

### An id somebody else already used (issue P-06, backend B-10)

The id is minted here and reaches the server inside the round's answers **before** the bytes do,
and anyone who may read the round may read it — so a colleague could upload their own file under it
first. The server now answers that `409` with `code: ATTACHMENT_ID_TAKEN` (`ApiError.code`), and
[`attachmentIdTaken.ts`](../src/services/sync/attachmentIdTaken.ts) re-mints:

1. **Only while the round can still carry a changed answer to the server** — a draft (its next
   progress or late-progress push carries it) or a completion not yet sent (its submit carries
   it). A delivered or refused round's answers are final on the server, so a re-mint there would
   upload a file nothing names: the row is **parked** instead, bytes kept, with
   `ATTACHMENT_ID_TAKEN_MESSAGE` and status 409 (never revived by sign-in).
2. **In one Dexie transaction**: the attachment row moves to a fresh UUID (`idRemintedFrom` = the
   old id), and the reference in the entry's `formData` — or the round's own `sheetFormData` for
   media with no asset, or a filing's `formData` — is rewritten in place and marked edited
   (`locallyEditedAt` / `sheetFormLocallyEditedAt`) so the next push carries it and later merges
   keep it. A crash can never leave an answer naming an id no row holds. The rewrite keeps the
   answer's shape (`utils/attachmentReference.ts`, issue R-25). A signature keeps its signer, time
   and hashes; an earlier rewrite rebuilt it as a plain attachment. In a repeating group
   (`lines`) only the row and column the file was captured in (`lineRowId`, `lineColumnKey`)
   change; an earlier rewrite handled only a top-level reference and left the row naming the old
   id. Legacy lists and scalars are kept as they are. **When no answer names the file any more**,
   it is parked with `ATTACHMENT_REFERENCE_NOT_FOUND_MESSAGE`, bytes kept, instead of uploading
   a file nothing names.
3. **Uploaded again at once** — the one retry. `idRemintedFrom` is also the rule: a second
   collision parks the row.

A plain `409` (the field is full) is unchanged: retried, never re-minted. Tests:
`attachmentIdTaken.test.ts`, `utils/attachmentReference.test.ts`.

### Deleting is sync work too

A pass runs `drainPendingDeletes()` and only then the uploads. Both halves exist because the
server enforces the per-field ceiling over **its own** attachments: a deletion that never
reached it leaves a file nobody can see holding a slot, and the operator's replacement is
refused for a field that looks half empty.

| Situation | What happens |
|---|---|
| Delete, sheet not submitted | Marked `pendingDelete`, hidden everywhere at once, `DELETE /api/attachments/{id}` on the next pass, then the row goes |
| Delete, sheet submitted | Local row goes; the server keeps its copy — delivered evidence |
| Delete while offline | Marked and queued; delivered when the link returns |
| Sheet submitted before the queued delete drains | The deletion is dropped, not applied |
| File never uploaded | Row deleted outright — there is nothing on the server to remove |
| Server answers 404 | Treated as done; the end state is what mattered |

Deletions run first so a replacement captured after one is accepted on the **same** pass rather
than being refused and waiting for the next tick. And a "field is full" refusal is a **409**,
which `isPermanentFailure` deliberately excludes: unlike a rejected file type, it stops being
true as soon as a slot frees, so the file stays queued instead of being parked forever.

### Whose files these are

A tablet is shared; captured media is not. **Signing out removes the session key and nothing
else** — every sheet, blob and queue row stays, because on an offline round it is the only copy
of the work.

So "queued on this device" and "this operator may send it" are different sets, and treating them
as one cost a round of evidence in the plant:

> Operator 1 of unit 1 took a round offline, photographed the equipment, and signed out still
> offline. Operator 2 of unit 2 picked the tablet up, connected and signed in. The pass pushed
> operator 1's files under operator 2's token; the server refused each with **403**, correctly;
> the refusal was read as permanent, so the files were **parked** — and when operator 1 signed
> back in, the queue no longer offered them at all.

**The file's own owner is the fact; the sheet is context.** `LocalAttachment.createdByUserId` is
stamped at capture, and it has to be, because the sheet cannot answer the question after a
reassignment — see *A round that changes hands* below.

`isAttachmentUploadableByUser` is the gate, on uploads and on server-side deletions alike:

| Situation | Sent? |
|---|---|
| The sheet is this operator's work, and they captured the file | Yes |
| Assigned to them, nothing saved locally yet | Yes |
| **A colleague captured the file**, whatever the sheet now says | No — checked first, and it vetoes the sheet |
| The file carries no owner (captured before the field existed) | Yes — falls back rather than stranding it; the `version(3)` backfill keeps this rare |
| Belongs to another operator | No — left untouched for them |
| No sheet row to prove ownership by | No — uploading on a guess is what caused the defect |
| Sheet already delivered (`synced`) but photos still queued | Judged by ownership like any other; this is the case shared-tablet isolation deliberately leaves alone, and it is what leaked |
| Sheet revoked or superseded | No — the server would refuse it on every pass forever |

**403 is not a permanent failure**, for the same reason 409 is not: it describes who was signed
in, not the file. The status is recorded on the row (`failedStatus`) because `syncError` holds
the backend's own translated sentence and cannot be classified later. Signing in gives the owner
back any row parked with 403 — or with no recorded status at all, which means a build that
predates the field and is exactly the stranded population.

The pending badge counts the same filtered set. A shared tablet must never show a number that
cannot reach zero: it reads as broken sync, and invites someone to "fix" it by clearing the
device, which is how the evidence would actually be lost.

### A round that changes hands

The failure this cost, reported from the plant:

> Operator A takes a round, goes offline, photographs the equipment and hits final submit — all
> without a link. Still offline, they sign out. A supervisor reassigns the round to operator B,
> who signs in on the **same tablet**. B opens the fill page and sees A's photographs as if they
> had taken them. And when the round goes back to A, A's own media appears to be gone.

**Why.** One local row per server sheet, reused across operators: reassignment takes the
`reset-draft` path, which empties the readings but leaves `localId` alone and never touches
`db.attachments`. So A's rows were still "this field's attachments" for B — counted against B's
ceiling, and **adopted** into B's own reading by `AttachmentFieldInput`'s orphan repair, which
had no notion of whose orphan it was. B would then submit them as their own evidence, and
deleting one would queue a server-side delete of A's.

Meanwhile A's work is archived under a synthetic `archive:<serverId>:<userId>` route id, which is
not a stored `logSheetLocalId` — so looking it up as one found nothing and A's own media appeared
to have vanished.

**The fix is at the data level, not a special case in `reset-draft`.** With an owner on the row:

- `getAttachmentsForEntry` is scoped to the signed-in operator, so the counter, the list and the
  adoption repair all see only their own — adoption still rescues an operator's own duplicated
  capture, which is the reason it exists;
- an archived view is resolved through the snapshot's own key (`logSheetServerId` + that
  snapshot's user), so A sees their media again;
- the upload and delete queues judge the row, not the sheet.

Nothing is deleted and no row moves: a colleague's media stays on the device, owned by them,
until their own sync or the ordinary cleanup pass. Regression tests:
[`attachmentHandover.test.ts`](../src/services/sync/attachmentHandover.test.ts).

---

## Testing against a running server

`src/services/sync/liveSyncScenarios.test.ts` runs the shipping delivery code against a real server and its PostgreSQL, over a link that breaks where it is told to: no link, an answer that is
lost after the server stored the work, and a proxy that answers for a server that is down. It is skipped unless it is given a server. **Use a disposable one: it writes to it.**

1. Start an empty PostgreSQL 16 in a container, and the backend on it, so that Flyway builds the schema. Give it its own storage directories.
2. Load `liveSyncScenarios.seed.sql` with `psql -v pw=<a throw-away password>`. It makes a small plant, three operators and `new_round()`.
3. Run it. It takes about a minute.

```bash
LIVE_API=http://127.0.0.1:8081 LIVE_DB=<container> LIVE_DB_USER=<user and database> LIVE_PASSWORD=<the throw-away password> \
npx vitest run src/services/sync/liveSyncScenarios.test.ts
```

It has 35 cases (2027-01-02) and takes about two minutes. One of them takes a real `pg_dump`, delivers more work, restores the dump, twice, and expects everything back
once. It drops and creates the database named by `LIVE_DB_USER` in that container: never point it at one that matters.

<a id="restored-server"></a>
## The server came back from a backup (issue S-61, backend V91)

Every inbox and bundle names the life of the database (`databaseLife`). The tablet keeps the last one it saw for each site (`syncMeta`, `server-life:…`). When it is another
one, `restoredServer.ts` queues again what this tablet delivered and still has, **in one transaction and before the new inbox is merged**:

| Here | Sent again as |
|---|---|
| A delivered completion, or one the server kept for a supervisor | The same completion under the same `clientActionId`, marked `redelivery`. A server that has it answers `DUPLICATE` |
| The readings and answers of an open round | This device's edits. Where the server holds the same or a newer reading, the server's stays (`restoredMarker`) |
| Another person's delivered round in the archive | The same, when that person signs in here |
| Photographs, voices and videos whose bytes are still here, **also those of a completion still waiting and of a filing the server still has** (S-63) | The same id; the server stores it once |
| An answer the person had cleared and the server had accepted | Said again as cleared, so an older answer that came back does not stand (S-64) |
| Tag reports | Again, under their own id |
| Reference lists | Read again from the start, **whole**: the old items stay usable until the last page, which removes what no page named (S-65) |

Form filings have their own answer to a restore, [below](#concurrent-edits-and-incremental-form-history-v36v37): the author decides.

<a id="round-key"></a>
**An id given twice (backend V92).** Every round has a `roundKey` that no restore repeats. The tablet keeps it with the round and sends it with everything that names one. When
the server shows another round under an id this tablet holds, `otherRound.ts` gives the one held here an id of its own (`500~1f0c2a9b`) before anything is merged: the two are never
mixed, and nothing is deleted. Work sent for a round the server does not have is answered «not found» and stays here. A row from before V92 has no key and is taken for the same
round, as until now.

**What does not come back by itself:**

- Work already removed from the tablet. The delivered-work window (24 hours at first) must be at least the time between two backups.
- A file whose bytes were dropped after delivery.
- A round made after the backup. The server does not know it, so its work stays here as «ارسال‌نشده».
- A round the restored server shows as given to somebody else, or finished on the panel. It stays here as it was.
- «نتوانستم انجام دهم» for a round: it has to be said again.
- A reading another person took and this tablet only held is recorded under whoever delivers it.
- Everything, if the tablet never had contact with a server of V91 before the restore: there is nothing to compare with.

## Conflict rules

| Situation | Resolution |
|---|---|
| Server changed master data | Server wins — it is reference data |
| Device has an unsynced draft | Device wins — the server has no competing version |
| Device has a draft it has already **reported** | Server wins for anything it has not edited since. The report clears `locallyEditedAt`, so a supervisor's correction in the browser reaches the tablet instead of being overwritten at submit |
| Device submits an expired sheet | Server records it as a void submission; nothing is lost |
| Same sheet submitted twice | `clientActionId` makes the second a `DUPLICATE` |
| Two operators on one pool sheet | The server's claim guard settles it; the loser gets a refusal outcome and keeps their data |
| Server reopened a completion the device already delivered | Server wins — but only the operator may act on it, through the fill page's continue action (below) |

---

## Reopening a delivered completion

Once a completion syncs, the server owns it: the device has no way back to a draft, and that is
deliberate — otherwise an operator could reopen work a supervisor considers final. The way back
is a supervisor **reopening** the sheet (`POST /log-sheets/{id}/reopen`, new deadline), which
returns it to `IN_PROGRESS` with the readings intact.

The device handles that in two separate halves, and the separation is the design:

**Detection is passive.** The reopened sheet is back in the operator's assigned inbox, so the
ordinary merge writes the fresh `serverStatus` and `dueAt` onto the local row and changes
nothing else. The row stays `submitted`/`synced` — a combination that cannot arise any other
way, which is what `isReopenedAfterSync` reads. `alignLocalWorkflowWithServer` is untouched by
this feature and still returns `null` for a synced row whose assignee has not changed.

**Resuming is explicit and server-verified.** The fill page's «ادامه‌ی کار» re-fetches the
bundle and runs `canContinueReopenedLogSheet` against it before any local change:

```ts
await resetLogSheetToOpenDraft(localId)   // keeps entries, drops clientActionId
await applyLogSheetBundle(bundle)         // now takes the plain draft path
```

> **The order is load-bearing.** Reversed, the bundle apply hits the `synced` short-circuit and
> does nothing at all — a button that silently fails.

Why re-fetch when the merge already used a fresh bundle: that inbox response may have been read
from the server *moments before* this device's own submission landed, which would make a
just-completed sheet look reopened. A fetch issued while the row is already `synced` cannot see
that state, because the `synced` stamp is only written after the server committed the completion.

`cleanupLogSheets` holds a reopened row back from the synced purge (24 hours by default, the
server's `device.synced_retention_hours`) while its new deadline stands — it is live work, and it
is also the only place `filledVia` survives.

**An approved round cannot be reopened at all** until the supervisor withdraws the approval:
`reopen`, `void` and `extend` all refuse `APPROVED` on the server. The device does not need to
know that rule — it only needs `canContinueReopenedLogSheet` to refuse the status, which it does
through `isCompletedServerStatus`, so «ادامه‌ی کار» is never offered on a round the server would
turn down.

---

## A sync pass must not disturb the screen

Sync runs on a timer and on every reconnect, while an operator is mid-round with a form open. So
a pass is only allowed to *update* what is on screen — never to rebuild it.

The line that matters is **`loading`**. A page that renders a blocking loader unmounts its whole
subtree, and React destroys the state of everything in it, including react-hook-form's values in
an open asset dialog. The dialog then comes back still open, rebuilt from stored data, with
everything typed or captured since silently gone.

`LogSheetFillPage` therefore keeps two separate paths:

| Effect | Trigger | Sets `loading`? |
|---|---|---|
| Load | route id, or the session identity behind it | **Yes** — but `shouldShowFullPageLoader` blocks only while the sheet on screen is not the one being asked for |
| Inbox refresh | `inboxLastSyncAt` — every pass | **No.** Re-reads the row and re-renders, nothing more |

> **Identity churn is not a reason to reload.** The load effect used to depend on a callback that
> closed over `inboxAssignedIds`, which is rebuilt from a new array on every inbox pull — so each
> pass triggered a full reload, bundle fetch included, and took the open form with it. The check
> is read through a ref now, and the effect depends on `hasAuthSession` rather than the session
> object.

Unsaved values are additionally mirrored into a `FormDraftCache` held by the page, so an unmount
from any *other* cause restores rather than loses. See `AGENTS.md` for the full rule.

## Debugging

| Symptom | Look at |
|---|---|
| Pending count never drops | Is `ensureSessionUserId()` returning null? Sync returns early. |
| Attachments stuck | Does the sheet have a `serverId` yet? The queue skips unbound files by design. |
| Sync never fires | `settings.syncIntervalMs` — if it was corrupted to an enormous value, `clampSyncInterval` now catches it. |
| Duplicate history on the server | A missing or regenerated `clientActionId`. |
| A draft was overwritten | `mergeLogSheetBundle` — start from its tests. |
| An open form emptied itself mid-round | Something set the page's `loading` again. See the section above. |

## Related

- **[storage.md](storage.md)** — what is stored locally
- **[device-features.md](device-features.md)** — NFC, camera, GPS, orientation
- **[../AGENTS.md](../AGENTS.md)** — the traps
- **Backend repo → `docs/log-sheets.md`** — the endpoints on the other end


## Form delivery hardening checkpoint (2026-11-24)

Form saves, finalization and delivery acknowledgements perform their read/modify/write
inside Dexie read-write transactions. Dirty stamps advance monotonically even when the
wall clock stalls or moves backwards, so a save cannot share a previously acknowledged
stamp. History merges use a per-submission read-write transaction too; this is not a cross-tab network lock.

The serialized final lane also selects persisted `syncing` forms for their original owner,
using the original action id. Closing the app during a request no longer strands that row.
After uploads, the lane reloads the form's answers as well as its server id: attachment id
collision recovery can rewrite references during upload. Parked failures or missing local
bytes are still unconfirmed media and block final delivery; upload retry eligibility is
not proof of delivery. See the F-05 correction and reference reconciliation contract below.
No external assets or runtime internet dependency was added.

Tests: `formSync.test.ts`, `formMediaOrder.test.ts`; review status: `docs/issue.md` F-01/F-03/F-05.


### Filing unit and undelivered retention (2026-11-24)

The form fill page uses one searchable filing-unit picker, entirely from cached units.
Eligible units are form links intersected with caller scope; plant-wide users still need
form links. The observation-unit picker is removed because the server mirrors subject to
reporter. The preferred unit must be eligible. Start explicitly creates a local draft before
media controls mount, preventing files without an owner and allowing a different eligible
unit to be chosen. Saving an existing draft can correct its unit and mirrors subject too.

Forms awaiting validation correction are kept even with unsynced purge enabled or a missing
policy. All failed finals remain on the device. Successfully
delivered forms retain their configured cleanup window. See F-04/F-11 in `docs/issue.md`.


## Pinned form schemas and correction (2026-11-24, backend V34)

Deploy backend V34 before this PWA. Catalog entries carry server-issued schemaVersionId;
new local drafts copy it once and draft/final requests send it. Catalog refresh never changes
an existing draft's identity or frozen fields. The backend retains published versions and
checks form ownership and snapshot consistency. Legacy unversioned drafts remain supported
but cannot recover old same-key semantics automatically; unknown keys now cause a refusal.

History pulls now accept DRAFT: fresh-device server drafts and reopened delivered submissions
become editable. Dirty local drafts and unsynced finals stay intact. Older known server
updatedAt values and another author's rows are ignored. A reopened draft clears the old submit
action and dirty markers: viewing it must not push an empty/stale payload. A saved/mirrored
draft may accept server updates; a newer local edit may not.

A failed VALIDATION_ERROR offers explicit correction. It keeps answers, files and pinned schema,
clears the old final action, and waits for a deliberate save before sending again. Network and
other ambiguous failures are never treated as safe-to-correct acknowledgements. Server-side
replay receipts across reopen remain open (F-08), while the F-05 correction flow is documented below.


## Form parent lookups and recording-time date windows (2026-11-25)

Deploy the matching backend before this PWA. Lookup item pages now carry optional parentCode.
A dependent field stores `lookupFilterByParent` and `lookupParentList` in its frozen validation.
The local picker offers children of the union of selected codes in matching sibling fields.
No matching parent field means independent selection; an unanswered matching parent offers no
children. Changing the parent clears the child and cancels stale searches. Existing saved values
survive initial display. Filtering happens locally before the result limit. Unknown-code fallback
and server verdicts retain their existing policy: this is a choice filter, not an access boundary.
Titles and codes are separated with isolated parentheses in options/chips and `کد:` in plain text.

Datetime validation supports inclusive fixed min/max epoch limits and relative before/after
minutes. Both constraints apply when present. Draft/final handlers capture serverNow() once,
use that instant to validate, and persist it as deviceTimeAt. Delivery retries reuse it: recording
at 10:00 and syncing at 14:00 does not move the window. A deliberate later edit/finalization is
revalidated at the new recording time. The clock uses the existing learned server offset when
available; deviceTimeAt is client-claimed and is not proof for security/audit purposes. Required
fields remain a final-submit rule; an answered out-of-window date is also blocked on draft save.

New definitions use these settings after catalog sync. Existing drafts retain their pinned schema.
No external UI asset or new dependency was introduced. All selectors and date feedback work from
bundled code and cached definitions/lists while offline, subject to the existing list lease policy.

## Offline form recovery (F-02 and F-05)

A new PWA filing normally carries the server-issued `schemaVersionId`. When a stored draft
predates version IDs, the updated PWA sends `legacyFields` from the draft's own frozen fields
on draft upsert and final submission. The server compares the complete definition, including
field identity, label, units, validation, order and version. An existing filing uses its frozen
snapshot. A first filing must match the current or a published definition of that same form.
The server stores its own matching definition. Missing or unverifiable evidence on first mobile
delivery produces a validation refusal. For example, a severity of 3 recorded on a five-point
scale cannot silently become 3 on a ten-point scale. If the old definition was never published
and has changed, open a new form and review the original answers manually. The original remains
available on the device. Older apps without either version or evidence must upgrade for first delivery.

The updated PWA requests `requireUploadedMedia: true` on final submission. The server checks
each referenced image, recording, video and signature against stored uploads for the same
filing, field and media kind before changing the filing to SUBMITTED. Existing API clients
that omit this flag retain the late-upload contract. Deploy the backend before the PWA.
An upload rejected as permanently invalid leaves the filing available for correction.
Transient upload failures stay queued. Saving an explicit replacement records the answer and
queues removal of the previous file in the same IndexedDB transaction. A file reference can
survive a reload even when its bytes are only on the server.

The form queue sends `DELETE /api/attachments/forms/{submissionId}/{id}?fieldKey=...` before
uploading the replacement. It reuses the existing attachment-delete permission and draft edit
scope. Missing files or a mismatched form or field are idempotent no-ops. Unreferenced local
captures can be selected explicitly. Accepted finals follow the existing retention policy.
A final awaiting correction after VALIDATION_ERROR stays on the device until the operator acts.

## Date clearing, validation and last answer saver

The Jalali date/time control offers a clear action for a populated editable value. It writes
the existing null representation. Drafts may still be saved with required fields empty.
A blocked save shows the summary beside the action buttons and marks the affected fields.
The operator can correct the values in place. Date ranges are checked against recording time.

Successful draft and final answer saves record the authenticated saver separately from the
original reporter and approver. The panel detail header displays the saved name. The PWA stores
the local saver with an offline edit and accepts the server's name with an imported filing.
Review, void and reopen operations preserve the last answer saver. V35 recovers historical
savers from submit actions and edits that superseded draft answers. Older records without an
attributable save display an unknown saver in the panel.

## Concurrent edits and incremental form history (V36–V37)

The panel and tablet send the last acknowledged server `updatedAt` as `expectedUpdatedAt`.
Zero identifies a first delivery. The server locks the filing, checks that version and stamps
the next accepted edit or review with a strictly increasing value. A retry of the same draft
save can recover its acknowledgement. At a conflict, the tablet keeps the operator's answers
and pauses delivery, attachment removal and retention for that filing. After comparing the
current server draft, the operator can explicitly save their answers against its version.
**An answer that was lost is not a conflict.** A save whose answer never came may still have been stored, and the next save would
carry the version from before it. Such action ids are kept in `unansweredDraftIds` (the newest few) and sent as
`unansweredActionIds`; if the filing's last writer was one of them, the server accepts the version. An answer that arrives clears the list.
Regression: [`formLostAnswer.test.ts`](../src/services/sync/formLostAnswer.test.ts).
A concurrent change during that comparison produces another conflict. A completed server
filing remains visible for comparison and requires a supervisor to reopen it before editing.
Older clients that omit the version retain their old draft-write contract.

Each accepted final records its action key on the immutable SUBMIT entry. A retry from its
actor for the same filing returns the existing result in that cycle. Reopen preserves the
receipt and starts a new cycle. Replaying the old action returns a conflict, including after
another final. Keys erased by reopen before V36 cannot be reconstructed. A mobile final
without a version after reopen requires review on an updated client. A legacy key with no
attributable final actor stays reserved.

`GET /api/form-submissions/changes` uses the existing own-history authority. It returns
`ownerId`, `items`, `next`, `through` and `hasMore`. The default page size is 50 and the
maximum is 100. The first page fixes the upper bound for the pass. Send `after=next` and
the same `through` on subsequent pages. Once the pass ends, omit `through` on the next
poll. Drafts pass every bootstrap age filter. A fresh tablet requests terminal rows only
within the delivered retention window. An upgraded tablet with previously mirrored open
drafts runs one paged reconciliation of its old cache. Later polls request only changes.
A terminal row that aged out locally is skipped on import, including after a later review.

Each IndexedDB page merge and its per-user checkpoint commit together. Interruptions resume
from the last committed page. A different signed-in user cannot apply an in-flight page.

**A filing the server no longer has (backend V85; issues R-66, R-67; `services/storage/removedForms.ts`).** The page also carries `removed`, the filings deleted since the
position, and `generation`, which life of the database the position belongs to.

| What happened | On this tablet |
|---|---|
| The author discarded the draft on another tablet, and the copy here is clean | The copy is deleted with its files |
| The same, but answers, a file or typed text wait here | The copy stays as «روی سرور نیست» and is sent by nobody. The author may make a new draft of it («ثبت این پاسخ‌ها به‌عنوان پیش‌نویس تازه») |
| A backup was restored on the server: 409 `HISTORY_RESYNC` | A **rescan**: the feed is read again from the start over the retention window, and then `/held` is asked about each copy the feed did not name. What the server lost stays here, as in the row above |
| The restored server has an older version of a filing | The copy here stays and is marked as a conflict; the author compares the two |

A rescan may span several passes; its state is saved with the position. The server's id and the tablet's own key must both match, because a restored server gives the same
ids to other filings. A refresh that fails for a reason other than the link is said on the form list, and the rest of the inbox is not affected.

**What the feed says about a filing that is still being sent is kept (issue S-47).** The position moves on, so the version is stored on the row as `deferredServerVersion` and
applied after the receipt, unless the receipt is newer.

**One draft, two windows (issues S-42, S-43, S-46).** A save compares the answers the editor showed with the stored ones, in the write transaction. If only this device
holds the stored version, nothing is written and the page offers both. A draft that waits for its cancel takes no save. «ارسال نهایی» saves and queues in one transaction.
A refused final under correction (`underCorrection`) is protected from the feed and the purge until it is saved (S-44). A filing without an author is sent by nobody and waits
to be claimed under «فرم‌های بدون ثبت‌کننده» (S-45).

The catalog loads linked units, active fields, latest schema versions and referenced lookup
lists in batches. Only new or changed field definitions need a new schema version.
An optional `helpText` on a field or a line column rides in that snapshot. It is plain text
shown beside the control. A draft keeps the hint it opened with; changing the hint later
publishes a new version and does not rewrite the open draft. Absent means the property is
omitted, so an older snapshot still matches.

## Filtered rounds

The PWA advertises `X-Entry-Schema: 1` when requesting rounds. A filtered bundle carries final definitions including per-asset limits and stable binding ids. A missing mapping rejects the bundle before IndexedDB is updated. The server reports an unissued answer as `VALIDATION_ERROR` with its key. The operator can reopen the draft, review the indicated fields and save the corrected entry before retrying.

### Delivery races and server compatibility

A round this version of the app cannot show arrives with `upgradeRequired` and no content (issue R-81). It stays in the list as the person's, with «این لاگ‌شیت با نسخهٔ فعلی برنامه
باز نمی‌شود». A copy already held stays usable and is delivered as usual; no empty round is created.

The retention pass rechecks the current parent, current settings and linked uploads or deletes in one IndexedDB transaction. An unacknowledged file pins the parent. Failed form finals stay recoverable under the legacy and configured policies. Network errors, HTTP 401, 408, 425, 429 and server errors keep the final retryable with the original action ID.

A completed bundle for the operator's own edited draft queues a separate evidence-only delivery when the server advertises support. On an older site the draft stays local. A retained conflict is available to the supervisor. When the server declines to retain it, the device copy remains available. A late submission response may update only the submitted action it identifies. Entry edits and NFC enrichment merge against the current row. A progress acknowledgement clears only the markers sent in its request.

Draft discard sends the last observed version or the original draft action ID. A reopened filing or stale cancellation returns a conflict. The surviving server draft and earlier submission history remain available for review.

### Slow round and NFC batches

The request deadline is 20 seconds plus the UTF-8 body size at 25 KiB/s, capped at six minutes. Local deadlines and HTTP 408/504 split a group using the original action IDs. Slow singletons stay queued while siblings can deliver. Each pass bounds timeout attempts. Repeated stalled passes use the existing operator warning. Disconnection or cancellation stops the pass.
