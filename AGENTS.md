# AGENTS.md — AI agent guide (offline-first-pwa)

Write documentation and code comments in English in both repositories. Preserve Persian verbatim when it is the actual value being documented or tested, such as a UI label, error message, operator input or stored sample. Explain those values in English.

## Engineering and documentation contract

For every change, follow the dependency boundaries in [docs/architecture.md](docs/architecture.md). Keep business rules in their owning module and reuse its validation. Use descriptive names, small cohesive functions and explicit error handling. Review access scope, sensitive data in logs and storage, bounded I/O, memory use and performance on representative data. Add or update regression tests for changed behavior, including failure, retry and older data where applicable.

The plant must operate without public internet. Serve scripts, fonts, icons, styles and other UI assets from the installation or app bundle. Test the operator flow with external access blocked. For offline-capable flows also disconnect the site server, reopen stored work, reconnect and verify delivery. Server-only actions must show their connectivity requirement and preserve permitted pending work.

Update the relevant architecture, behavior, schema/storage, security, performance, deployment and operator references with the change. Maintain the README document map when a document is added or moved and check both repositories when the wire contract changes.


This file orients coding agents on **this repository only**: the **offline-first PWA** (React + Vite + Dexie). Human-oriented setup and deployment details live in **`README.md`**.

## Where the detail lives

This file is conventions and traps. The references below are kept current with the code:

| Document | What it answers |
|---|---|
| **[docs/sync.md](docs/sync.md)** | The push sequence, every submission outcome, the separate attachment queue, conflict rules. |
| **[docs/storage.md](docs/storage.md)** | The Dexie schema, every store and index, and the rules for changing it. |
| **[docs/deployment.md](docs/deployment.md)** | nginx as a service (WinSW / systemd), TLS with mkcert or openssl, tablet CA install, and why TLS is not optional here. |
| **[docs/device-features.md](docs/device-features.md)** | NFC, camera, GPS, screen orientation — requirements and fallbacks. |
| **[docs/apk.md](docs/apk.md)** | The packaged Android app: the native NFC plugin and its payload contract, manifest permissions, CA trust, and what to rebuild when what changes. |
| **[docs/roadmap.md](docs/roadmap.md)** | **Deferred, not built.** Hardening what nginx serves (SRI is still absent; the CSP itself is enforced in `docker/nginx/snippets/security-headers.conf`), noticing an odd session, and why proving a tablet runs the real app cannot be done from the device. Also the UI text still outside `fa.ts`, the dependency state, an index of open items recorded elsewhere, a wrong tablet clock deleting drafts, a deploy reloading browser tablets mid-form, and the absence of any remote signal from a failing tablet. Each entry carries the established facts; do not re-derive them. |
| **[README.md](README.md)** | Setup, mobile testing, deployment, troubleshooting. |
| **[CLAUDE.md](CLAUDE.md)** | The short entry point, and the rule below. |

> **Any change to sync, storage, a device feature or a user-visible behaviour updates the
> matching document in the same commit.** Documentation that lags the code is worse than none —
> it is confidently wrong, and the next reader will trust it. When you learn a trap by
> debugging, add it here with the *why*, not just the *what*.

| Item | Value |
|------|--------|
| License | GPL-3.0-or-later — Copyright (C) 2026 hadi_hnp |
| UI language | Persian (RTL); agent docs in English |
| Backend (separate repo) | `backend-offline-first` — Spring Boot, default **8081** |
| Typical backend path (local) | `H:\Project\offline-first-project\backend-offline-first` (the sibling `../backend-offline-first`) |
| Primary user journey | Log sheets (inbox → fill → local submit → batch sync) — the only journey; the legacy DataRecord stack was deleted |

---

## Commands (run from repo root)

```powershell
# Windows: if node missing from PATH
$env:PATH = "C:\Program Files\nodejs;$env:PATH"

npm install
npm run dev                    # desktop dev :5173, no HTTPS
npm run dev:mobile             # :5173 HTTPS — do NOT install PWA from here
npm run build:mobile           # production tablet/nginx — uses .env.mobile
npm run preview:mobile         # :4173 HTTPS — real PWA + offline test
npm test                       # types of the tests, then vitest run (src/**/*.test.ts)
npm run lint
npx tsc --noEmit               # same as build typecheck (tests excluded)

# Android app — see docs/apk.md
npm run build:apk              # CA + build:mobile + cap sync + gradlew assembleDebug
npm run icons:apk              # launcher icons and splash, from the project SVGs
```

**`assembleDebug` is the shipping build, and `release` is refused.** The debug name covers only the
signing key: `debuggable` is off, so the APK is not inspectable and AGP treats it as an optimised
build. There is no release keystore — `buildTypes.release` has no `signingConfig`, so Gradle would
report success and write an unsigned APK that installs nowhere — and `scripts/build-apk.mjs`
rejects any task matching `release` rather than letting that happen. Full reasoning, and what
moving to a signed release build would cost every tablet, in `docs/apk.md` §3.

| Goal | Command |
|------|---------|
| Tablet / nginx deploy | `npm run build:mobile` → copy `dist/` |
| Android app | `npm run build:apk` → `android/app/build/outputs/apk/debug/app-debug.apk` |
| Typecheck app only | `tsc` via build scripts; tests use `tsconfig.vitest.json` |
| Trusted HTTPS dev | `npm run setup:mkcert` then `preview:mobile` |

**Do not** use plain `npm run build` for plant tablets unless you intentionally use `.env.production`.

---

## Architecture (must internalize)

```
React pages/hooks
  → Zustand (src/store) for session, inbox snapshot, sync UI state
  → src/services/storage/*  (IndexedDB / Dexie — local source of truth)
  → src/services/api/*      (REST; base URL from settings + origin rules)
  → src/services/sync/*     (bootstrap, inbox, merge bundles, SyncManager push)
Service Worker (Workbox) precaches dist/ — offline shell only after build + install from :4173 or production URL
```

### Data sync model (no full master pull)

1. **`GET /api/bootstrap`** — lightweight. The client persists `operationalUnits` and `syncMeta.lastBootstrapAt`, and, when the server sends them, `requiredFormLookups` (the lists FILL-able forms use — not every catalog), `primaryUnitId` and `accessibleUnitIds`. An older server that omits `requiredFormLookups` leaves the last lease. Scope enforcement stays server-side (JWT). This is not a plant dump.
2. **`GET /api/log-sheets/inbox`** — `assigned[]` are full **`LogSheetBundleDto`**; merge with **server-wins** into IndexedDB **before** any form catalog, form history or lookup wait. Then the fillable-form catalog and the caller's own form history, then `syncRequiredLookups` of the rounds' `requiredLookups` **union** the form lease. Handing that helper any wider set downloads catalogs nobody's open round or fillable form named; handing it only one side drops the other.
3. **`GET /api/log-sheets/{id}/bundle`** / **`POST .../claim`** — same bundle shape for one sheet.
4. **Push** — log-sheet order is unchanged: progress (open rounds only), then `POST /api/log-sheets/batch` for submitted sheets owned by the current user, then `POST /api/nfc-fault-reports/batch` when the session holds that permission, then the shared attachment pass for a round's photos. Form drafts are best-effort and sit with progress, outside the submit try. Form finals run after fault reports and upload **that form's** files, signature included, while the server row is still a draft, then `POST /api/forms/submit`. A transport failure in the form lane leaves that form pending and does not skip the log-sheet purge or the shared attachment pass. A dead link on the log-sheet batch still stops the pass.

There is **no** `pullMasterData` / full plant dump in the current design. Do not reintroduce without explicit product approval.

### Layering rules

- **Prefer** adding API calls in `src/services/api/index.ts` and DB access in `src/services/storage/index.ts`.
- **Hooks** (`useInboxSync`, `useSync`, `useLogSheets`, …) orchestrate services.
- **Exceptions today:** `LogSheetListPage.tsx` and `LogSheetFillPage.tsx` call API directly for claim/release/assign and online bundle refresh — follow existing pattern if extending those flows.

---

## Critical invariants (do not break)

### Shared tablets (`src/services/auth/sessionContext.ts`)

- Outbound sync sends **only** log sheets where `assigneeUserId` matches **logged-in** user (`isLogSheetOutboundOwnedByUser`).
- Outbound sync sends **only** NFC fault reports whose `createdByUserId` matches **logged-in** user (`isNfcFaultReportOutboundOwnedByUser` in `services/storage/nfcFaultReports.ts`).
- Outbound form drafts and finals send **only** rows whose `createdByUserId` matches the logged-in user. The list and a deep link use the same author check, and also require `reporterUnitId` or `subjectUnitId` in bootstrap `accessibleUnitIds` unless the session is plant-wide (`isFormSubmissionVisibleToSession`). An empty accessible set (before bootstrap) keeps the operator's own rows.
- **Never** sync another user’s pending submissions when someone else is logged in (audit + server rejection).
- User switch: clear inbox snapshot, isolate/archive other users’ local rows, mark others’ unsynced submitted as `REVOKED` locally until assignee returns.
- Do not “helpfully” push all pending rows on any login.
- **This invariant has to be applied to every new outbound-syncable local table separately** — it is not automatic. The NFC fault report feature initially missed it entirely: `getPendingNfcFaultReports()` had no per-user filter, so a report an operator filed offline and never synced before logging out would get silently uploaded — and attributed on the server to whoever logged in next on the same device — the moment that next operator's own sync ran. Found via a real browser repro (operator1 offline → fault report → logout without syncing → operator2 logs in same device → automatic sync attributes the report to operator2). Fixed by stamping `createdByUserId` at creation time (`createNfcFaultReport`) and filtering the outbound query by it, mirroring `isLogSheetOutboundOwnedByUser`. Reports with no `createdByUserId` (pre-fix legacy rows) are treated as syncable by whoever is currently logged in. Regression tests: `nfcFaultReports.test.ts`.

### Attachments

- **A deletion is queued for anything the server *might* hold, not only for what we know it
  holds.** `removeAttachment` asks whether the row has a `logSheetServerId`, not whether its
  `syncStatus` is `synced`. The two differ exactly when it matters: an upload whose response never
  arrived — a timeout, a 502, a link that dropped after the server committed — leaves the row
  `pending` or `failed` here while the file sits on the server. Deleting it locally orphans the
  server's copy, and the server counts its own rows against the per-field ceiling, so a one-clip
  field is then **full forever with nothing the operator can delete** — their device has forgotten
  the file exists. Reached in the field on a one-video field; the replacement was refused with
  `409` on every sync pass for the rest of the round.<br><br>
  This is safe only because the server's `DELETE` is idempotent (`204` for an id it has never
  seen) and `drainPendingDeletes` treats `404`/`204` as the desired end state. Anything else there
  leaves the row queued. Since S-31 the deletions behind it still go; only a dead connection or an
  ended session stops the pass. Regression tests: `attachmentDelete.test.ts`, `formMediaOrder.test.ts`.

### Captured media

- **An attachment's owner lives on the attachment row (`createdByUserId`), never on its sheet.**
  There is one local row per server sheet and it is **reused** when a supervisor reassigns:
  `reset-draft` empties the readings but leaves `localId` alone and never touches
  `db.attachments`. So the sheet's `localOwnerUserId` becomes the *new* operator while the media
  on it is still the previous one's — and every read that keys on `logSheetLocalId` alone
  silently changes hands with it.<br><br>
  What that produced in the field: operator A worked offline, photographed the equipment, final
  submitted and signed out; the round was reassigned; operator B signed in on the same tablet and
  the fill page **adopted A's photographs into B's own reading** (`AttachmentFieldInput`'s orphan
  repair, which had no notion of whose orphan it was), counted them against B's field ceiling so
  B could not capture their own, and would have submitted them as B's evidence — while deleting
  one queued a server-side delete of A's. A's own media, meanwhile, was archived behind a
  synthetic `archive:<serverId>:<userId>` id that is not a stored `logSheetLocalId`, so it was
  invisible to them too.<br><br>
  `getAttachmentsForEntry` therefore takes the signed-in operator and filters on it, and
  `isAttachmentUploadableByUser` checks the **row** before the sheet. Adoption still rescues an
  operator's own duplicated capture — that is why it exists — it just cannot cross people any
  more. A row with no owner predates the field and falls back to the current user, the same rule
  `isNfcFaultReportOutboundOwnedByUser` uses; the Dexie `version(3)` backfill exists so that
  fallback applies to almost nothing.<br><br>
  This is the **third** outbound-syncable local table to need this, after `logSheets` and
  `nfcFaultReports`, and it is the one that was missed — which is the point of the warning in the
  shared-tablets section above. Regression tests: `attachmentHandover.test.ts`,
  `attachmentOwnerMigration.test.ts`.

### Server statuses

- **Never compare `serverStatus` to `'SUBMITTED'`. Use `isCompletedServerStatus` (`src/types`).**
  The server has two completed statuses — `SUBMITTED` (delivered, awaiting review) and `APPROVED`
  (a supervisor signed it off) — and on this device they mean exactly the same thing.<br><br>
  The reason this is an invariant and not a style note: **an unhandled status is not inert.**
  Every branch of `alignLocalWorkflowWithServer` ends in `return null`, meaning *nothing to do*,
  so a status it does not recognise falls through and leaves the stale local draft **alive and
  editable** for a round the server has closed. The operator edits it, submits, the server voids
  it as superseded — and from their side the work vanished, with no error on either machine. The
  same shape will swallow the next status somebody adds server-side, so widen the helper rather
  than the call sites. Readers that must accept both: `alignLocalWorkflowWithServer`,
  `canContinueReopenedLogSheet`, `canSubmitLogSheet`, `isSupersededSyncError`,
  `loadLogSheetsForSessionUser`.<br><br>
  Related: `applyLogSheetBundle` writes `serverSheet.status ?? 'SUBMITTED'` rather than a
  hard-coded `'SUBMITTED'`, or the local row disagrees with the server about a value the list chip
  and the reopen detection both read. The **batch-submit** outcomes still write `'SUBMITTED'`
  deliberately — that is genuinely what that response tells us, and the next bundle refresh
  corrects a round that was already approved. Regression tests: `approvedLogSheet.test.ts`,
  `logSheetWorkflow.test.ts`.

### Log sheet merge

- **A deadline is judged on `completedAt`, not on when the sync happened — and `EXPIRED` is not final.** The device keeps an on-time offline completion queued however late the link returns (`isLogSheetExpiredForSync`), and the server accepts it even against an already-`EXPIRED` sheet (`submitIfStillCompletable`: `dueAt >= completedAt`, with `EXPIRED` in `COMPLETABLE_STATUSES`). Both halves are required — drop either and every round walked out of coverage is lost to the expiry scheduler, which is the exact scenario this app exists for. Two consequences that look like bugs and are not: a submission rejected as `EXPIRED` while the two sides disagreed is **re-queued** by the next inbox merge if the device can prove it finished in time, with a **fresh `clientActionId`** (the old one was already answered, so reusing it reads as a replay); and a genuinely late completion is deliberately **not** revived, because it would be pushed and refused on every pass forever. A draft has no completion to date it by, so it is judged on the wall clock. Regression tests: `logSheetLifecycle.test.ts` here, `completedBeforeDueAcceptedEvenWhenServerMarkedExpired` / `lateCompletionAfterExpiryStaysExpired` on the server.
- **`extend` un-expires *and* un-cancels; the merge is what applies that to the device.** A supervisor extending an `EXPIRED` or `CANCELLED` round returns it to the inbox with a future deadline, and `mergeInboxIntoLocalSheets` clears the failure and hands the sheet back **with the operator's readings still in it** — never wiped, because a cancel and an expiry are both reopenable. The gate is `dueAt > now` **and** `serverStatus !== 'EXPIRED'`: a future date alone is not an extension. And absence from the inbox carries no reason — released, reassigned and cancelled are indistinguishable — so `shouldMarkDraftRevokedForMissingInbox` blocks the draft either way but never overwrites a `CANCELLED` the row already knows about with the vaguer wording.
- Bundle context merge: **server wins** (`mergeLogSheetBundle.ts` / `mergeBundleContextToDb`).
- Inbox assigned bundles **pre-provision** assets, NFC ids, field defs — operators should fill offline after one online inbox sync.
- `operatorName` / `assigneeUserId` on local sheets come from **server** inbox/bundle metadata, not stale local guesses.
- **`mapServerEntryToLocal` (in `mergeLogSheetBundle.ts`) rebuilds each `LogSheetEntryData` from an explicit field list** — it does not spread `...existing`. Any **local-only** field on `LogSheetEntryData` (one the server DTO doesn't carry, e.g. `filledVia`) must be explicitly threaded through here (`preserveLocal ? existing?.field : undefined`, matching the `createdAt`/`updatedAt` pattern) or it is silently dropped on every bundle refresh — not just cross-device sync, but simply **reopening a draft sheet while online** (`LogSheetFillPage`'s `canRefreshBundle` load-effect calls `applyLogSheetBundle` unconditionally for online draft sheets). Found the hard way: an entry manually completed via an NFC fault report lost its `filledVia: 'manual'` marker the next time the operator reopened the sheet before final submit, so the server received no `manualEntry` flag and defaulted `entry_source` to `PWA_NFC` despite no scan ever happening. Regression tests: `mergeLogSheetBundle.test.ts`. `previousReadings` is the opposite kind of field: the server sends it, the device never edits it, and it is copied from the server even when the local draft wins `formData`. It is not in `toBatchPayload`. `assetCard` (backend V57–V58: criticality, alarms, needs, condition, recent rounds, `asOf`) is the same kind: threaded explicitly as `entry.assetCard ?? undefined`, taken from the server whoever wins the answers, dropped when the server sends none, never sent back. Regression: `mergeLogSheetBundle.test.ts`, `logSheetSync.test.ts`.
- **"Does this device hold work for this asset?" cannot be answered from `formData`, and both attempts to do so lost data — in opposite directions.** `mapServerEntryToLocal` decides `localWins`, and it has been wrong twice. **Key presence** (`Object.keys(localForm).length > 0`) counted a blank as work: the server's web fill form posts every field of **every entry** on every save, so one supervisor save turned all 40 entries of a sheet from `{}` into `{"Bar": "", "Status": ""}`, the device then won every asset in that sheet forever, an operator handed a reopened sheet could not see the readings a supervisor had just entered, and their next submit sent the blanks back and destroyed them (log sheet 85, whose wiped rows still carry `entry_source = WEB` and a `filled_by_user_id` over nothing). **Value presence** (`hasEntryFormData`) fixed that and failed twice more. A *deliberate clear* reads as no work, so the next periodic sync restored the value the operator had just removed, before they could submit. And — the failure that removed it from the expression entirely — **it cannot tell a value this device entered from a value this device was sent.** After any sync the local copy holds the server's own readings, so value presence is true for every filled entry on the device from then on, whoever filled it: a supervisor correcting a reading in the browser reached a device that had already decided it owned the entry, the correction never appeared, and the device's next submit wrote the stale value back over it. Neither predicate is faulty — both are the wrong question, because the data looks identical whichever way it arrived. The opinion is therefore **recorded when it is formed**: `locallyEditedAt`, stamped by `applyOperatorEntrySave` on every save including one that empties the entry, and set by nothing that receives from the server. `localWins` is now that single condition. Rows written by builds older than the marker are handled **once**, by the `version(2)` migration in `db.ts` — a bounded migration and deliberately not a permanent `|| hasEntryFormData(...)`, because an OR arm that only matters for old rows still runs on every merge forever and carries the correction-losing failure with it. Three things will break this if changed carelessly: (1) **never express the clear by bumping `updatedAt`** — `createdAt`/`updatedAt` are the base this device echoes to the server, and `wouldBlankUnseenAnswer` compares them for equality, so moving them makes the server refuse every deliberate clear; (2) the marker must be **threaded explicitly** through `mapServerEntryToLocal`, which rebuilds from a field list and does not spread `...existing` (same trap as `filledVia`); (3) `createdAt`/`updatedAt`/`filledByName` follow `localWins`, not `preserveLocal` — the side that won the values owns them, or the device tells the server it is working from a base it never held. Regression tests: `serverCorrectionWins.test.ts` (the whole sequence — sync, edit elsewhere, sync, submit — end to end, and the one that fails if the OR arm comes back), `mergeLogSheetBundle.test.ts`, `localEditMarker.test.ts`, `preMarkerEntryMigration.test.ts`, `entryTimestamps.test.ts`, and `ReopenedSheetSupervisorEntriesIntegrationTest` on the server.
- **A marker that outlives its submission is the first bug again.** `locallyEditedAt` is cleared when the server accepts the work (`SUBMITTED`/`DUPLICATE`) and whenever a row is reset — `clearLocalEditMarkers` in `utils/logSheetLocalData.ts` — **and** `applyLogSheetBundle` ignores markers on a row that is already `submitted` + `synced`. Two mechanisms on purpose, because the first has a hole that is easy to reintroduce: the fill page's «ادامه‌ی کار» calls `resetLogSheetToOpenDraft` **without** `clearEntryFormData` (correctly — the same operator is continuing their own work), and that turns a delivered row back into a draft, re-arming the gate for anything left behind. Regression: `localEditMarker.test.ts` exercises each mechanism separately so neither can quietly stop working behind the other.
- **A locally pending, unsynced completion (`status:'submitted', syncStatus:'pending'`) must never be resolved by a bundle refresh — only the batch-submit outcome may resolve it.** `applyLogSheetBundle` (`services/sync/logSheetSync.ts`) now returns such a sheet completely untouched, before even calling `alignLocalWorkflowWithServer`. The bug: any code path that fetches a fresh bundle for that specific sheet (`ensureLocalLogSheet({refreshBundleOnline:true})`, used when opening a sheet from the list, or claim/release refreshes) would call `alignLocalWorkflowWithServer`, which — for this exact local state — returned `'reset-draft'` (server still open, reassigned to someone else: archives + wipes local entries, sets a fake local `REASSIGNED` error) or `'mark-synced'` (server already `SUBMITTED` by someone else: blindly marks the local pending submission `synced`, discarding it with **no error at all**). Neither path ever contacts the actual submit endpoint, so the server's `voidSubmission()` never runs — the operator's completed work vanishes with no `log_sheet_void_submissions` row and no `SUPERSEDE` action logged, even though the PWA shows a "این کار به اپراتور دیگری واگذار شده است" message that looks like a real server response. Confirmed against a real user report (log sheet id 23: `a.saljooghi`'s NFC fault report synced fine — that path has no such gate — but their actual completion left zero trace server-side). Fixed by short-circuiting `applyLogSheetBundle` before any bundle-driven mutation of a submitted-pending sheet, and simplifying `alignLocalWorkflowWithServer` to return `null` immediately for that state — deferring entirely to the outbound sync queue (`syncManager.sync()` → `LogSheetService.submitOne()`), which already correctly resolves SUBMITTED/DUPLICATE/SUPERSEDED-with-void. Verified live twice: (1) replaying the exact sequence (claim → offline completion pending sync → supervisor takeover+reassign while still open → bundle refresh) leaves the local sheet's status, entries, and `assigneeUserId` completely unchanged, and the next outbound sync attempt then correctly reaches the server and produces a `SUPERSEDE` action + `log_sheet_void_submissions` row with the operator's real payload intact; (2) the NFC fault-report leak fix above was independently re-verified with a cleaner methodology (genuinely offline creation, explicit session switch, then explicit online sync — no reliance on an ambient background sync interval that can otherwise race a naive repro into a false negative). Regression tests: `logSheetWorkflow.test.ts`.
  - **Second, independent root cause for the same "no void record" symptom — the archive dead end.** The guard above only protects a completion still reachable from the live `logSheets` row. It does nothing once the row has been handed to a different user, which is exactly what happens when the operator **logs out while still offline**: (1) `signOut` → `clearUserSessionContext()`; (2) operator2 logs in → `activateUserSession` → `isolateSheetsNotOwnedBy` → `archiveLogSheetForUser` copies operator1's completed work into `logSheetUserArchives` and marks the live row `failed`/`REVOKED`; (3) operator2 opens the sheet → `applyLogSheetBundle` → `alignLocalWorkflowWithServer` returns `'reset-draft'` (syncStatus is now `'failed'`, not `'pending'`, so the guard above does not fire) → `resetLogSheetToOpenDraft({clearEntryFormData:true})` **wipes the live row's entries and `clientActionId`**; (4) operator2 completes and syncs. Operator1's work now exists **only** in the archive — and `getPendingLogSheets()` read exclusively from `getAllLogSheets()`, so archives were never sync-eligible. On operator1's next login `reviveOwnedSubmittedQueueOnLogin` also only scans live rows, finds nothing owned by them, and the work dies on the device: no `log_sheet_void_submissions` row, no `SUPERSEDE` action, while the PWA still shows a plausible-looking "واگذار شده به اپراتور دیگر" from the archive display. Confirmed on log sheet id 1 (`a.saljooghi` claimed → offline completion → offline logout → supervisor takeover+reassign → `a.mahmoodi` completed on the same device: zero server trace of operator1). **Fix:** the outbound queue now also drains owned archived completions — `getArchivedSubmissionsPendingServerOutcome` (`services/storage/logSheetArchive.ts`) + `SyncManager.getPendingArchivedLogSheets`. Two details that matter: (a) the archived snapshot keeps the *original* `localId`, which after a takeover collides with the live row now owned by someone else, so archived entries are submitted under `archivedLogSheetViewId(serverId, userId)` and their results routed back via `parseArchivedLogSheetViewId` → `updateArchivedLogSheetSnapshot`, never `updateLogSheet`; (b) `syncedAt` is the resolution marker (set on **any** definitive server outcome) so a permanently-rejected push is not retried on every sync forever — `syncStatus`/`serverStatus` are only rewritten when the work was actually *accepted*, because `loadLogSheetsForSessionUser` treats `serverStatus === 'SUBMITTED'` on an archive as "this user's own completed work" and would otherwise show a voided submission as successful. A live row for the same sheet always wins, so nothing is submitted twice. Verified live end-to-end (void row created with operator1's real payload + `SUPERSEDE` logged under operator1, and repeated syncs produce exactly one void row). Regression tests: `logSheetArchive.test.ts`.
- **A `mark-synced` bundle refresh must archive local work before overwriting it, or a half-filled draft is destroyed the moment the operator reopens it.** Separate symptom, separate trigger from the two above — here the operator never hit final submit at all. Sequence: operator fills a few assets (draft with `localOwnerUserId` set by `handleSaveEntry`, no submit) → supervisor takes the sheet over and it gets completed by someone else → operator returns. `reconcileInboxRevocations` correctly marks the draft `failed`/`REVOKED`, and at that point History shows it properly with the operator's values intact. **Then they open it** — and `LogSheetFillPage`'s `canRefreshBundle` fires an `applyLogSheetBundle` for *any* `status === 'draft'` row, so `alignLocalWorkflowWithServer` sees `serverSheet.status === 'SUBMITTED'` and returns `'mark-synced'`. That branch used to: (a) replace the entries with the server's — `shouldPreserveLocalFormData` returns false because the server assignee is now someone else, so **their readings are overwritten by the other operator's**; (b) flip the row to `submitted`/`synced`, making the History chip read "ارسال شده" as if they had submitted it (false attribution); (c) take **no** archive, unlike the `reset-draft` branch — and even delete an existing one via `removeArchivedLogSheet`. Because the row is then `synced`, `cleanupLocalLogSheets` deletes it entirely 24h later, so the work is gone with no copy anywhere. Reproduced live end-to-end (`DATA-OF-OPERATOR-1`/`61` → `DATA-OF-OPERATOR-2`/`12` on reopen; row absent from History after the 24h purge). **Fix:** `shouldArchiveBeforeServerOverwrite(existing, preserveLocal)` (`utils/logSheetWorkflow.ts`) gates an `archiveLocalWorkBeforeClear(existing)` call at the top of the `mark-synced` branch. Three subtleties, each of which broke a first attempt: (1) it returns false once the row is already `submitted`+`synced`, otherwise a **second** pass (StrictMode double-effect, a concurrent inbox refresh, or simply reopening later) re-archives the row and **overwrites the good snapshot with the other operator's data** — this actually happened in testing and is easy to miss; (2) the live row must have `localOwnerUserId` cleared when archiving, because `loadLogSheetsForSessionUser` deletes any archive whose live row is owned-by-this-user *and* `submitted`+`synced` as a "stale duplicate" — without clearing it, the snapshot is silently purged the next time History renders; (3) `removeArchivedLogSheet` stays gated on `preserveLocal` (their own confirmed submission), **not** on `!discardsLocalWork` — the latter looks equivalent but still deletes the snapshot on the next pass, once the row is reconciled and there is nothing left to archive. Net result: the operator keeps a permanent, view-only History entry with their own values (archives are exempt from all retention rules), and the live row correctly mirrors the other operator's completion.
  - **Known minor residual gap (not fixed, low severity):** `ensureLocalLogSheet`'s non-bundle-refresh fallback branch (taken when `refreshBundleOnline` is false, i.e. the caller believes it's offline) calls `serverSheetMetadataPatch` directly on the existing local sheet, bypassing the guard above — `applyLogSheetBundle` is never reached on this branch. In practice this is a no-op: the `serverSheet` it patches from is the *stale* cached inbox entry from before any reassignment reached this device, so it just reassigns the same values back. Only becomes a real risk if a genuinely fresher (but still locally-cached, not server-fetched) `ServerLogSheet` reflecting a reassignment is ever passed into `ensureLocalLogSheet` while offline — not currently reachable from any caller. If a new caller starts passing fresher inbox data through this path, add the same `status==='submitted' && syncStatus==='pending'` early-return here too.

- **A delivered completion the supervisor reopened is detected by the merge but only resumed by an explicit, server-verified action — never by the merge itself.** After `POST /log-sheets/{id}/reopen` the sheet is `IN_PROGRESS` again with a new deadline and its entries intact, so it returns to the operator's assigned inbox and the ordinary merge writes the fresh `serverStatus`/`dueAt` onto a row that stays `submitted`/`synced`. That otherwise-impossible combination *is* the flag (`isReopenedAfterSync` in `utils/logSheetStatus.ts`); `alignLocalWorkflowWithServer` was deliberately **not** touched and still returns `null` for a synced row whose assignee has not changed. The reason the merge must not act on it: the inbox response it is merging may have been read from the server *moments before this device's own submission landed*, so a sheet that was just completed can legitimately appear open in it — reopening on that basis would hand the operator an editable sheet the server had already closed, and the resubmit would come back `DUPLICATE`/`SUPERSEDED` (which `isInvalidLocalLogSheet` treats as terminal — "غیرقابل ادامه"). The fill page's «ادامه‌ی کار» therefore re-fetches the bundle and re-checks it with `canContinueReopenedLogSheet` (`utils/logSheetWorkflow.ts`) before anything local changes; a fetch issued while the row is already `synced` **cannot** see a pre-submit state, because that stamp is only written after the server committed the completion. Three details that will break it if changed carelessly: (1) the resume is `resetLogSheetToOpenDraft` **then** `applyLogSheetBundle` — reversed, the bundle apply hits the `synced` short-circuit and the button silently does nothing; (2) the reset must run **without** `clearEntryFormData` and without an archive — this is the same operator continuing their own work, not losing it, unlike the `reset-draft` branch; (3) `cleanupLogSheets` skips such a row while its new deadline stands, because the local row is both where the action lives and the only place `filledVia` survives (see the `mapServerEntryToLocal` bullet above — a re-downloaded copy would re-stamp a manually-filled asset as `PWA_NFC` on the next edit). Worth knowing operationally: reopening clears the server's `submitted_at`/`draft_saved_at`, so a reopened sheet nobody resubmits **expires** instead of reverting to `SUBMITTED`. Regression tests: `logSheetStatus.test.ts`, `logSheetWorkflow.test.ts`, `services/sync/reopenedLogSheet.test.ts`.

### NFC fill page

- Tag id = **NDEF text payload** (`resolveNfcTagId`), not hardware UID.
- Lookup is **within current log sheet entries** only (offline-safe), through the single matcher `services/nfc/matchLogSheetEntry.ts`.
- **`stopNFCScan()` must stop the native reader too, because it is the only stop anything calls.**
  `useNFC` discards the handle `startNFCScan` returns. `stopNFCScan()` used to abort Web NFC only,
  so in the APK reader mode stayed on after the first scan and kept storing tags as "last tag".
  A Hytera PNC460 reports a tag again while it is still near the antenna, so the next «اسکن NFC»
  opened the previous asset without any scan. Samsung reports once per tap and hid the bug, and
  Chrome never had it. The native stop is now held in the module (`activeNativeStop`). A start
  that resolves after a stop stops itself (`scanGeneration`). `useNFC` clears `lastScannedTag` on
  start and drops tags that arrive while `isScanning` is false. Never stop the native reader only
  through the returned handle. Regression tests: `nativeNfc.test.ts`.
- **A stop must not hand a tag still against the tablet back to Android (2026-11-18).** Switching
  reader mode off (or aborting Web NFC) the instant a tag is read lets Android's own dispatch read
  the same tag again and open Chrome or the Tags app over the app — seen on tablets with a strong
  field as "the scan happens twice". So in the APK a stop leaves reader mode on while the activity
  is resumed and `onTagDiscovered` drops what arrives unrequested (`KEEP_READER_ARMED_AFTER_STOP`),
  and in Chrome the abort waits `WEB_NFC_STOP_GRACE_MS` while `scanGeneration` silences the stopped
  scan. "Stop" therefore means "stop delivering", not "release the antenna": don't add a
  `disableReaderMode` to `stopScan`, and don't make Web NFC listeners deliver without the generation
  check. Revert switches and the side effects to watch are in `docs/apk.md`, «Reader mode stays on
  after a stop». Regression tests: `webNfcStopGrace.test.ts`.
- **The sync interval is stored in milliseconds and shown in seconds — convert on exactly one side.** The Settings field converted seconds→ms in its `onChange` *and* the submit handler converted again, so every save multiplied the stored interval by 1000, including a save where nobody touched the field: 30 seconds became 30,000 and grew from there until sync effectively stopped. Conversion now lives only in `services/settings/syncInterval.ts`, and `clampSyncInterval` runs on the way to storage — `<input type="number">` returns `''` for an empty box (`Number('') === 0`, a zero-delay sync loop) and the form carries `noValidate`, so `min`/`max` are never enforced by the browser.
- **`screen.orientation.lock()` failures are reported, not swallowed.** The app still degrades to free rotation in every case, but an administrator who picks Landscape and watches the tablet keep rotating cannot otherwise tell a browser that refuses from a setting that did not save. `applyScreenOrientation` returns an outcome and Settings states it. The reason worth separating is `notInstalled`: Chrome refuses to lock a page in a normal tab regardless of the manifest, and "Add to Home screen" can produce a shortcut that still opens a tab — which looks installed to whoever did it. The lock is also re-applied on `visibilitychange`, because Android drops it when a PWA is backgrounded and restored from the task switcher, which is how the app is used all shift.
- **Scan failures are deliberately opaque.** Missing Record 1, a serial mismatch and an asset with no recorded serial all show one message (`t.logSheet.nfcVerificationFailed`). Naming which check failed hands whoever is holding the tag a map of how verification works, and the operator's next step — tell an administrator — is the same in all three cases. Only "valid tag, not on this sheet" stays specific: that is a routing mistake the operator can fix and it reveals nothing. Keep that distinction if you add outcomes to `matchLogSheetEntryByTag`.
- **Strict serial mode** (`nfcStrictSerialMatch` setting, **default on**, admin-only toggle in Settings → NFC): off = Record 1 only, identical to the behaviour that predates the setting. The default is strict because Record 1 alone can be cloned onto any blank tag, so the serial is what makes "I scanned the right asset" mean something; an admin can relax it per device while serials are still being recorded. Changing the default affects **new installations only** — `getSettings()` spreads the stored row over `DEFAULT_SETTINGS`, so a device that already saved a choice keeps it and no tablet changes behaviour mid-shift. On = Record 1 **and** the chip UID (`serialNumber`) must both match the entry's stored `nfcSerial` (AND, not OR); an asset with no stored serial is **rejected**, never waved through. Applies to real NFC scans only — manual tag entry and the fault-report fallback pass no serial and are deliberately unaffected. Serial comparison is case-insensitive with `:`/`-`/space stripped. `enrichEntriesWithNfc` backfills `nfcSerial` from the local asset table alongside `nfcTagId`.
- Edit dialog: NFC or allowed manual entry; tap card = **view-only**.
- **A blocking loader unmounts everything below it, including an open asset form and every unsaved value in it.** `LogSheetFillPage` returned a full-page spinner for any `loading`, and `loading` was set by the load effect, which listed `redirectIfNotAccessible` among its dependencies. That callback closes over `inboxAssignedIds`, rebuilt from a **new array** on every inbox pull — so every sync pass that refreshed the inbox re-ran a full sheet load, bundle fetch included, purely because a function's identity changed. React then discarded the whole subtree: the dialog vanished and came back a moment later, still open, rebuilt from the `activeEntry` snapshot taken when it was first opened, with the operator's typed readings, selections and freshly captured photo references gone and nothing on screen to say so. Reproduced live on a reconnect: text field `77` → empty, two photo previews → zero, `formData.Pic.ids` saved as `[]` while the uploaded files sat on the server referenced by nothing. Four rules now hold, and all four are load-bearing: (a) `shouldShowFullPageLoader` blocks only when the sheet on screen is not the sheet being asked for, so a refresh never blanks the page — a plain "have I loaded once" boolean would wrongly keep the previous sheet visible when switching sheets; (b) the load effect reads the accessibility check through a **ref** and depends on `hasAuthSession` rather than the session object, so identity churn is never a reason to reload — routine server updates belong to the `inboxLastSyncAt` effect, which never touches `loading`; (c) the dialog re-initialises only when it opens or the asset changes (`needsFormInitialisation`), never because an unrelated prop changed; (d) in-progress values are mirrored into a `FormDraftCache` **owned by the page**, which survives what the dialog does not, so any future unmount restores instead of losing — dropped on save and on cancel, and cleared when the page moves to another sheet, since keys are asset ids and an asset appears in many sheets. Regression tests: `pageLoadState.test.ts`, `formDraftCache.test.ts`.
- **Manual tag entry** (type the tag instead of scanning): `isManualTagEntryAllowed()` in `src/types/auth.ts` — the server policy `nfcManualEntryEnabled` **AND** `canEnterTagManually()` (the `GET:/log-sheets/{id}/fill` permission). Never an OR: the policy only ever restricts, so off means nobody may type a tag. Both values, plus the effective answer for the signed-in user, are listed read-only on Settings → سیاست‌های سرور; showing only the policy there was misleading, because an admin whose own account lacks the permission would read «فعال» and go hunting for a bug in the fill screen. The hardcoded `SUPERVISOR`/`SENIOR_OPERATOR` role branch was removed: every role holding it also holds that permission, so the branch was redundant — and being keyed to a role name meant a duplicated role did not inherit it. Distinct from the fault-report unlock below: this still requires the typed value to match a real tag on the sheet; a fault report unlocks the form with no tag at all. Revoking `POST:/api/nfc-fault-reports/batch` from SENIOR_OPERATOR does **not** affect this — manual entry follows `GET:/log-sheets/{id}/fill`, a different permission.
- **NFC fault reports** (`services/storage/nfcFaultReports.ts`): a per-entry, always-visible "اعلام خرابی NFC" report (works even when the asset never had a tag, not just after a failed scan) unlocks a manual-entry fallback for that one `(logSheetServerId, assetId)` pair, tracked locally in `LogSheetEntryData.filledVia` (`'nfc' | 'manual'`) and synced up via `POST /api/nfc-fault-reports/batch`. Only same-device self-filed reports unlock the button today — reports arriving from elsewhere (web-filed, other devices) are **not yet consumed** for auto-unlock by design (server already returns them in the bundle's `nfcFaultReports` field as groundwork; the PWA client type/parsing for that field doesn't exist yet — deliberate, not an oversight).
- **The "report NFC fault" icon itself is gated by `hasPermission(authSession, 'POST:/api/nfc-fault-reports/batch')`** (`LogSheetFillPage.tsx`'s `canReportNfcFault`) — a role/user without this permission never sees the icon at all, mirroring the sync layer's own `canSyncFaultReports` gate in `services/sync/index.ts`. This mirroring matters: without the UI-level gate, a user lacking the permission could still fill out and "submit" a report that gets saved locally and then sits forever with `syncStatus: 'pending'`, since the sync layer silently excludes it from every outbound batch — no error, just a report that never leaves the device. The already-unlocked "manual entry" button for an asset that already has a fault report is **not** gated by this permission (an existing unlock is data, not a new create action) — only the icon that opens the *create* dialog is.

### Session

- Offline: expired JWT still allowed locally (`isSessionValid`) — **unless** the server switched on
  `offlineSession.endAtTokenExpiry` (backend V55, issue R-13): then `evaluateOfflineSession` locks the
  session `tokenGraceMinutes` after `expiresAt`, online or not, beside the V28 ceiling (the earlier
  wins). It is the ordinary sign-out: nothing local is deleted, and it waits while an asset form is
  open. Both rules are off on a device that never received the block. `docs/sync.md`, *The
  offline-session ceiling*.
- Online + expired JWT → logout.
- Login always lands on `/` (no deep-link restore across users on shared devices).

### Attachments (photo / audio fields)

- `formData` holds **ids only** — `{type:'attachment', ids:[…]}`. Never inline bytes; base64
  in a sheet’s form data would ride along on every read, sync and backup.
- Media **never** goes inside `POST /api/log-sheets/batch`. It has its own queue
  (`sync/attachmentSync.ts`), uploaded one file at a time, so a dropped connection costs one
  photo rather than the whole shift’s readings. The pass has its own try/catch: an attachment
  failure must never fail a submission that already succeeded.
- **The attachment queue sends only the signed-in operator's own work, and that filter is the whole defence on a shared tablet.** Signing out removes the session key and nothing else — every sheet, blob and queue row stays, deliberately, because it is the only copy of the work. The log-sheet queue has always filtered by owner (`isLogSheetOutboundOwnedByUser`); the attachment queue did not, and the gap was live: operator 1 worked offline, photographed the equipment, signed out still offline; operator 2 from another unit signed in and came online; the pass pushed operator 1's files under operator 2's token; the server refused each with **403**, which was then classified permanent — so the files were **parked**, and when operator 1 returned the queue no longer offered them at all. Evidence that cannot be re-recorded, lost because a colleague picked up the tablet. Four rules now hold: (a) `isAttachmentUploadableByUser` gates uploads *and* server-side deletions — unprovable ownership is a refusal, and a synced sheet is judged the same way (this is the case `isolateSheetsNotOwnedBy` leaves alone by design, and it is exactly what leaked); (b) **403 is excluded from `isPermanentFailure`** alongside 401/408/409 — it describes who was signed in, not the file, and stops being true when the owner returns; (c) the HTTP status is stored on the row (`failedStatus`), because `syncError` is the backend's own translated prose and cannot be classified afterwards; (d) sign-in revives the owner's parked rows whose status was 403 **or absent** — absent means parked by a build predating the field, which is precisely the stranded population, and a genuinely bad file re-parks at a cost of one request. The pending badge counts the filtered set too, or a shared tablet shows a number that can never reach zero. Regression tests: `attachmentOwnership.test.ts`.
- A row without `logSheetServerId` is **skipped, not failed** — the server keys an attachment
  to a log sheet, so there is nowhere to put it until the sheet syncs and
  `bindAttachmentsToServerSheet` stamps the id.
- `ApiError` status 0 (transport dead) leaves the row **untouched** and stops the pass. Marking
  it failed would make a tunnel look like a rejection. Status 0 with the code `CLIENT_TIMEOUT` is the
  exception: this tablet gave up on that one file, so it is counted on the file (issue S-35).
- **Deleting an attachment has to reach the server, or the per-field ceiling drifts out of reach forever.** The server counts *its own* rows for `(logSheetId, assetId, fieldKey, kind)`; the device used to count only its own and delete only locally ("the server copy is left alone deliberately"). One delete was enough to make the two disagree permanently: the field showed a free slot, the server refused the next capture, and — because the refusal was a 4xx — the replacement was parked for good. With audio and video (ceiling **1**) a single retake locked the field. The fix has three parts and all three are load-bearing: (a) a delete on an **unsubmitted** sheet is carried to the server (`markAttachmentPendingDelete` → `drainPendingDeletes`), while on a **submitted** sheet it stays local — delivered evidence must survive someone tidying a tablet, and a sheet with no local row is treated as submitted; (b) the ceiling is counted from `getAttachmentsForEntry`, i.e. **every** row for that asset+field, not the ones the current form value happens to reference — a photo added from the web panel or another device counts on the server and must count here; (c) the server answers **409** (not 400) for "field is full", and `isPermanentFailure` excludes it, because that refusal stops being true the moment a slot frees. Deletions drain **before** uploads in the same pass, so a replacement taken after a delete is accepted immediately instead of waiting for the next tick. `pendingDelete` is a plain non-indexed property (no Dexie version bump) and every read path filters it out, so the file disappears for the operator the instant they tap delete even with no network. **The decision of which path a delete takes is read from IndexedDB, never from the component's `items`** — `removeAttachment(id)` in `storage/attachments.ts` re-reads the row itself, and that is the entire reason the function exists. The upload queue flips rows to `synced` in the background, so a photo taken a minute earlier is routinely already on the server while the last render still says `pending`; deciding from that snapshot took the local-only path and orphaned the server's copy — recreating the exact divergence this mechanism removes. The unit tests missed it because they called the marker directly; only a live run caught it. Never add a variant that accepts the row as an argument. Regression tests: `attachmentDelete.test.ts`, and `AttachmentApiIntegrationTest` on the server side.
- A **permanent** refusal (4xx other than 401/408) sets `permanentFailure` and the row leaves
  the queue for good — `getPendingAttachments` filters it out. Classifying a failure without
  parking it is pointless: the file would simply be re-sent on every pass forever. The bytes
  are kept and `retryFailedAttachment` is the manual way back in.
- Compress before storing (`utils/mediaCapture.ts`) and always `revokeObjectURL` — both are
  load-bearing on a tablet that sits on one screen for a whole shift.
- **Never call `URL.createObjectURL` in a render. Every object URL for a media field comes from
  `MediaUrlCache` (`utils/mediaUrls.ts`).** The video and audio players used to write
  `src={item.blob ? URL.createObjectURL(item.blob) : undefined}` in the JSX, while images had a
  revoked list beside them. That shape looks right and works in a short manual test. But it mints a
  new URL on **every render** and never revokes any, and renders are frequent here: the recording
  counter ticks four times a second, and a keystroke anywhere in the asset form re-renders the
  field. Measured in a browser, twenty re-renders of one video and one audio field left forty live
  URLs, each pinning its clip's bytes. The player's `src` also changed each time, so a clip being
  played back jumped to the start. The cache keeps one URL per attachment id, revokes it when the
  attachment leaves the field and on unmount, and lets a refresh overtaken mid-download revoke
  what it made instead of publishing it. `release()` is deliberately not terminal, because
  StrictMode runs the cleanup and then uses the component again. Regression:
  `utils/mediaUrls.test.ts`. That file also scans every `.tsx` for the leaking shape, and it does
  **not** strip comments first: a naive `/* … */` regex reads the `/*` in `accept="image/*"` as an
  opening and hides exactly the JSX it exists to check. The first version of the scan passed
  against the leaking code for that reason.
- **Photo and audio need different permissions.** In a browser `<input capture>` needs none (it
  hands off to the OS camera app); `getUserMedia` needs the microphone permission. **In the APK the
  photo path needs the manifest's `<queries>` entry for `IMAGE_CAPTURE`.** Without it, Android 11+
  hides the camera app from us, Capacitor's `onShowFileChooser` gets null from `resolveActivity`,
  and it falls back to the file manager with no error at all. On a Hytera PNC460 that looked like
  "the photo button opens Recent files / Gallery". Do not remove the block as unused: nothing in
  the code names it, and Chrome works without it, so nothing but a real tablet running the APK will
  show that it is missing. See docs/apk.md §8. Once denied, Chrome never
  prompts again — so `utils/mediaPermissions.ts` checks the Permissions API *before* calling and
  shows how to re-enable it, instead of surfacing a raw `DOMException.message` with nothing to
  click. Never show `err.message` from a media call directly.
- `required` from react-hook-form cannot be used on a media field: its value is an object and
  every object is truthy. `buildValidationRules` counts ids instead.
- **Counts and durations are server-owned.** They arrive on `/api/bootstrap` and land in
  `settings.attachmentLimits`. The device must never write them: `SettingsPage` shows them
  read-only to admins and explicitly re-sends the stored value on submit, so a stale form cannot
  overwrite a ceiling a bootstrap just refreshed. A missing/failed bootstrap keeps the last
  known values — offline capture has to work against *some* rules.
- **`settings.nfcStrictSerialMatch` and `settings.imageAnnotationEnabled` are server-owned too, and arrive together in `mobilePolicy`.** Same rules as the ceilings: applied in the *same* `saveSettings` write as `attachmentLimits` (two read-modify-write passes would race and the second would win with its own stale snapshot), never written from `SettingsPage`, and left untouched when a server sends no `mobilePolicy` — resetting to defaults there would silently re-enable a step an admin switched off, or hand a device a scan rule nobody chose. Both are `app_settings` rows edited in the web panel's Settings page (`nfc.strict_serial_match`, `attachments.image_annotation_enabled`), **not properties** — a scan rule that needs a redeploy to change is useless to a site whose serials are not recorded yet and whose every scan is being rejected right now. Their **defaults are ON and the fallback on an unreadable row is ON**, deliberately: a garbled or missing value must never be the thing that quietly downgrades an integrity rule. `bootstrapLimits.test.ts` pins the client half, `AppSettingsServiceTest` the server half.
- **`settings.deviceRetention` (backend V24, roadmap §41) is the third server-owned block, and `SettingsPage` must re-send it from the stored row like the others.** That list in `onSubmit` is the whole defence against a form opened before a bootstrap writing an old value back — and it had silently lost one member: `nfcManualEntryEnabled` was never on it, so a Settings save from a stale form could restore a manual-entry policy the server had since changed. Both are on it now. Any new server-owned field must be added there in the same change, or the next admin who presses «ذخیره» on that screen undoes the server. The block itself is read in `pullBootstrap` through `normalizeDeviceRetention` and written in the same single `saveSettings` as the other two; see «Local retention» below for what it controls.
- **Manual tag entry is `canEnterTagManually(session)` — permission only, no second argument.** The `allowManualEntry` device switch that used to sit beside it granted the ability to *every* caller, so anyone who could open the tablet's Settings screen could let a whole shift type tags instead of scanning them. Do not reintroduce an override parameter; `auth.test.ts` has a regression case that calls it with a legacy truthy second argument and asserts it changes nothing. **A tablet provisioned before this change still has `allowManualEntry: true` sitting in its stored settings row** — `getSettings()` spreads the saved row over the defaults, so the dead key survives. It is inert because nothing reads it, and it is deliberately not migrated away (no Dexie version bump for a value with no readers) — but never reintroduce a read of that key, or those devices would silently come back with manual entry granted to everyone. Confirmed present on a real device during the live run of this change.
- **The annotation step runs on the output of `compressImage`, never on the camera's `File`.** This is the whole reason marks land where the operator drew them: the compressed bitmap is what gets stored either way, so preview and bake share one source. `createImageBitmap(file)` is called without `imageOrientation`, so EXIF handling can differ between what a preview shows and what a later decode produces — annotate the raw file and every mark is rotated off its target on exactly the devices whose cameras set the EXIF flag. Related invariants in `ImageAnnotationDialog`: the canvas needs `touch-action: none` or the first stroke of every session scrolls the dialog instead of drawing; `setPointerCapture` keeps a stroke alive when a finger leaves the canvas, which is routine on a phone; `ctx.direction = 'rtl'` is required before `fillText` or a mixed Persian/English label comes out reordered; and `await document.fonts.ready` before baking, because unlike the live preview the baked pixels cannot be repainted once the real font loads. Confirming with no marks must return the **original blob** — re-encoding an untouched photo costs a second lossy generation for nothing. Nothing is written to IndexedDB until the operator confirms, so cancelling leaves no orphan row and no orphan blob. Regression tests: `imageAnnotation.test.ts`.
- **Propagation is not instant, by design.** `useMasterDataSync` throttles bootstrap to once an
  hour, so an admin's change can lag that long on a running app. A **fresh sign-in forces a pull**
  (`pullBootstrapIfStale(0)`, keyed on the session) precisely so there is a reliable way to apply
  a change now. Do not lower the hourly throttle to "fix" this — the server enforces the limits
  anyway, so the lag costs a wrong number on screen, not wrong data. The staleness comparison is
  **`>=`, not `>`**, and that is load-bearing: `maxAgeMs = 0` means *force*, but with `>` the
  forced pull would decline to fetch whenever no measurable time had passed since the previous
  one, so the "force" silently did nothing on a fast path. `bootstrapLimits.test.ts` pins it.
- **Video size is set at capture time and nowhere else** (`startVideoRecording`): 480p, 700 kbps,
  plus a hard byte ceiling checked on every `ondataavailable`. `MediaRecorder` needs a timeslice
  (`start(1000)`) for that check to run at all — without one the event fires once at the end,
  far too late to stop anything. The client ceiling sits below the server's so the device
  truncates rather than the server rejecting the whole clip.

### PWA / offline testing

- Install from **`preview:mobile` (:4173)** or production nginx — **not** from `dev:mobile` (:5173).
- Camera and microphone need **HTTPS** — they silently fail over plain HTTP.

---

### A recording ends once, on every path

`beginRecording` in `utils/mediaCapture.ts` owns the ending for both recorders, and
**`recorder.onstop` is installed at construction — never inside `stop()`.** Every path (the
operator, the duration ceiling, the byte ceiling, `cancel()`) runs the same ending exactly once:
stamp `stoppedAt`, release the stream, resolve `finished`.

Installing it late is what produced the original defect, and it broke six things at once — the
microphone stayed live, the browser's recording indicator stayed on, the clip was never saved, the
counter kept climbing, the button still said «پایان ضبط», and `durationMs` reported time-until-the-
button instead of time-recorded. **The last one destroyed clips**: the server refuses a duration
past its ceiling and `isPermanentFailure` parks a 4xx for good, so a correctly-capped two-minute
recording was thrown away because it claimed to be five minutes long.

Three rules follow, and none of them is optional:

1. **`durationMs` is `stoppedAt − startedAt`**, clamped to the ceiling. Not `Date.now()` at read
   time. The clamp is honest, not a fudge — media only grows when `ondataavailable` fires and the
   overdue check runs on every one, so the blob cannot exceed the ceiling by more than a
   timeslice; anything past that is process suspension with no media.
2. **The ceiling is enforced twice**, by `setTimeout` and by an elapsed check inside
   `ondataavailable`. The second exists for a throttled background timer with the screen off,
   where the first can be minutes late and the blob genuinely overruns.
3. **The UI saves through the same handler a manual stop uses**, by awaiting `handle.finished`.
   A parallel path would drift the moment anything is added to saving.

Regression: `recordingLimits.test.ts`, whose fakes drive every ending; 14 of its cases fail
against the old shape.

---

### Progress reporting is a queue of its own, and must stay one

An open round reports what it has recorded so a supervisor can see how far it has got
(`sync/progressSync.ts`, `POST /api/log-sheets/progress`). Three rules hold it together, and each
of them is the difference between a useful feature and a data-loss bug:

1. **It never writes the submit queue's fields.** `status`, `syncStatus` and `syncError` belong to
   the delivery of finished work. A progress report is best-effort — losing one costs nothing,
   because the readings are still on the device and still deliverable — so it records its outcome
   on `progressSyncStatus` / `progressError` and nowhere else. Writing the submit fields from here
   is how real, undelivered readings would end up marked failed by a server that merely said "you
   no longer hold this sheet".
2. **It sends only what changed**, filtered on `locallyEditedAt`, and **clears that marker
   conditionally**. Clearing every marker loses an edit made while the request was in flight;
   clearing none makes the device win those entries on every future merge, so a supervisor's
   correction never reaches the tablet — gotcha #87 by a third route. The payload build snapshots
   each marker; only entries still holding that exact value are cleared, and the row is re-read
   after the response rather than reused.
3. **Ownership is checked the same way the submit queue checks it.**
   `isLogSheetProgressOwnedByUser` mirrors `isLogSheetOutboundOwnedByUser` with `status` inverted.
   A tablet is shared and its rows outlive a sign-out; pushing a colleague's draft publishes one
   person's readings under another person's name.

It is deliberately **not** in the pending badge: that number means "work not yet on the server",
and a round being walked always has some, so counting it would show a badge that cannot reach zero
for the whole shift. Regression: `progressSync.test.ts`.

---

## Repository map (high signal)

```
src/
  App.tsx                 Routes; PermissionRoute for /settings and /nfc-inspect.
                          /master-data/*, /logsheet-templates, /admin and /records
                          redirect to / (managed in the web panel, not here)
  pages/
    LogSheetListPage.tsx    active | history inbox
    LogSheetFillPage.tsx    NFC, fill, submit, revert/recheck
    FormListPage.tsx        /forms and /forms/history — Persian title only
    FormFillPage.tsx        draft, then local final; window scroll (overflow-anchor off)
    Dashboard.tsx           open sheets / submitted today / pending sync;
                            links to logsheets
    LoginPage.tsx           username + password → JWT session
    SettingsPage.tsx        admin only — serverUrl (read-only in a browser), sync interval, allowManualEntry,
                            nfcStrictSerialMatch (admin-only switch)
    NfcInspectPage.tsx      admin + online only — raw tag JSON, asset lookup,
                            bind scanned chip UID to the asset's nfcSerial
  services/
    api/index.ts            all REST types + endpoints
    api/client.ts           serverUrl vs window.origin → relative /api
    settings/deliveryServerUrl.ts  which server a device uses: browser → its own origin;
                            APK / npm run dev → stored, then VITE_SERVER_URL
    storage/db.ts           Dexie schema v5 (v1 closed) + openDatabase()
    storage/formDefinitions.ts   fillable catalog; sort titles in memory
    storage/formSubmissions.ts   drafts and finals; createdByUserId
    forms/formLookups.ts    requiredFormLookups lease + loginLookupLease
    lookups/lookupStore.ts  clearAllLookups on sign-out
    storage/index.ts        log sheets, settings, reference-data slices, …
    storage/inboxCache.ts   syncMeta inboxSnapshot
    storage/logSheetArchive.ts  logSheetUserArchives
    storage/nfcFaultReports.ts  NFC fault report create/query/sync-status
    storage/attachments.ts  attachment CRUD, pending query, blob retention,
                            reference parsing (attachmentIdsOf / buildAttachmentRef)
    sync/
      pullBootstrap.ts
      pullInbox.ts
      mergeLogSheetBundle.ts
      logSheetSync.ts       ensureLocalLogSheet, applyLogSheetBundle, batch payload
      attachmentSync.ts     separate one-at-a-time media upload queue
      formDraftSync.ts      POST /api/forms/drafts — never writes submit fields
      formSubmitSync.ts     form media while DRAFT, then POST /api/forms/submit
      formCatalogSync.ts    GET /api/forms
      formHistorySync.ts    GET /api/form-submissions/changes — paged, terminal rows only
      cleanupFormSubmissions.ts  same deviceRetention windows as rounds
      index.ts              SyncManager singleton
    auth/sessionContext.ts  shared tablet isolation
  hooks/
    useInboxSync.ts         pullAndMergeInbox + auto refresh
    useMasterDataSync.ts    bootstrap pull (legacy name; bootstrap only)
    useSync.ts              SyncManager lifecycle
  types/auth.ts             roles, permissions, canEnterTagManually
  utils/logSheetStatus.ts   history/active chips, revert rules, expiry
  utils/mediaCapture.ts     photo compression + audio recording (size limits live here)
  utils/storageQuota.ts     persist() request + free-space guard before capture
  i18n/fa.ts                UI strings (import { t } from '@/i18n')
```

Path alias: `@/*` → `src/*`.

---

## IndexedDB (Dexie)

**`this.version(1)` in `services/storage/db.ts` is the operational baseline and is CLOSED — same rule as the backend's `V1__initial_schema.sql`.** It is on tablets in the field. IndexedDB cannot open a database at a version below the one that created it, and Dexie compares declared stores against what is on disk, so editing that block does not migrate those devices — it makes their database unopenable, `openDatabase()` refuses to start rather than delete, and every tablet holding unsynced readings is stranded. Every change from here is a **new** `this.version(2).stores({...})` repeating the full store list verbatim (a store omitted from a later version is dropped). Purely additive versions need no `.upgrade()`; one that reshapes rows does, and it runs on a device holding real work. Adding a plain non-indexed property needs no bump at all. `dbSchema.test.ts` pins the store list, the sync-critical indexes, the primary keys **and the version number** — it is meant to fail when you add a version, so the decision is written down rather than shipped as a side effect.

| Table | Role |
|-------|------|
| `logSheets` | Local work + entries + sync fields + `assigneeUserId` |
| `logSheetUserArchives` | Per-user archived snapshots (shared tablet history) |
| `nfcFaultReports` | Locally-filed NFC fault reports (`logSheetServerId`, `assetId`, sync fields, `createdByUserId` for shared-tablet outbound scoping) |
| `formDefinitions` | Fillable ad-hoc form catalog (carrier 3, Dexie v5; indexes `id, code` only — list via in-memory title sort, never `orderBy('title')`) |
| `formSubmissions` | Ad-hoc form drafts / finals — fourth outbound-owned table (`createdByUserId`); draft lane vs final-submit lane; list filtered by accessible units; retained via `deviceRetention` like rounds |
| `attachments` | Captured photos / voice notes as native `Blob`s, plus upload state. Owner XOR: log-sheet keys **or** form-submission keys. The row **outlives the blob**: bytes are reclaimed 7 days after upload, metadata stays |
| `operationalUnits` | From bootstrap |
| `assetClasses`, `assetEntries`, `fieldDefinitions`, hierarchy tables | **Per-sheet bundle slices**, not full plant |
| `lookupLists` / `lookupItems` | Offline reference lists (v4). Sign-out calls `clearAllLookups` — form lists and round lists are these same two stores — and deletes `requiredFormLookups`. Drafts, queued finals and signature blobs are other stores and stay |
| `settings` | `serverUrl`, `syncIntervalMs`, `allowManualEntry`, `nfcStrictSerialMatch` |
| `syncMeta` | `authSession`, `sessionUserId`, `inboxSnapshot`, `lastBootstrapAt`, `requiredFormLookups`, … |

**Form lookup lease:** bootstrap's `requiredFormLookups` must be **unioned** with inbox
`requiredLookups` before `syncRequiredLookups` — that helper set-diffs and will drop whichever
side you omit. The union is only those two sets (FILL-able form lists and open-round lists).
Login persists the form lease from the bootstrap it already fetched, before the inbox sync
reads it. Do not download every lookup catalog. Sign-out (`clearUserSessionContext`) calls
`clearAllLookups` and `clearRequiredFormLookups`. A lookup answer keeps its own `{code, label}`
on the submission. Drafts, queued finals and signature blobs stay, so the next operator does
not inherit the previous lease and does not lose the previous operator's unsent form.

**Form media before final submit:** upload a form's pending files, signature included, while
the server row is still `DRAFT`, then `POST /api/forms/submit`. Submitting first gets
`409 Submitted form cannot be edited` on `POST /api/attachments`. A retry must not delete the
signature row or clear its ids. This lane must not reorder log-sheet batch vs log-sheet
attachment upload, and a transport failure in it must not skip either.

**Form history and the title on screen.** `GET /api/form-submissions/changes`, one page of the
caller's history at a time, merges submitted,
approved and voided filings for `/forms/history` (سوابق فرم‌ها). A draft with unsynced edits,
and a final the server has not accepted, are not overwritten. Cards and the fill heading use
`persianFormTitle`: the Persian segment only, no code and no English. An English-only title
falls back to the generic Persian label (`t.forms.title`).

**End-of-form scroll.** Form fill scrolls the **window**. At the bottom, an `absolute` combobox
list, a lookup hint that appears and then vanishes, or a 640×320 signature bitmap changes the
document height and the browser's scroll anchoring jumps the page. The combobox popper is
`fixed` (`COMBOBOX_POPPER_STRATEGY`); the hint waits until the lease read answers
(`showLookupAvailabilityHint`); the pad and its preview sit in an aspect-ratio box with the
bitmap out of flow; while `FormFillPage` is mounted, `overflow-anchor` is `none` on the
document and is restored on leave. Log-sheet fill scrolls inside a dialog and does not set
that. Last inputs and buttons have `scroll-margin` so focus does not land under the fixed app
bar.

**Form retention** uses `cleanupLocalFormSubmissions` and the same `deviceRetention` windows as
rounds. Open drafts and pending or syncing finals are never purged. Synced `SUBMITTED`,
`APPROVED` and synced `VOIDED` age out on the synced window. A failed final ages out on the
unsynced window when that purge is on (or on the legacy 7-day window when the device never
received a policy) — **the same rule as a failed round**. Forms have no `kept` receipt: with
the switch **off** (server default) a failure is kept forever; with it **on**, an aged failure
is purged because the administrator opted in. Synced form attachments drop with the row
(`deleteSyncedAttachmentsForFormSubmission`). The log-sheet purge is a separate call and is
not reordered.

### Late work (backend V25 — issues P-01, P-02, P-03)

- **The device never decides that the server will refuse.** `markExpiredSheets` and the deadline filter in `getPendingLiveLogSheets` are gone, and the inbox merge re-labels as EXPIRED only a row the server has already answered: each of them used to take a late completion out of the queue before it was sent, and the server's answer to late work is to keep it. Re-adding any "do not queue what the server will refuse" check reintroduces P-02.
- **`kept` is not applied — so on `kept` the edit markers stay.** A late-progress answer records `lateProgressSentMarker` (and, when kept, `lateProgressKeptMarker` / `lateProgressKeptAt`) and leaves `locallyEditedAt` / `sheetFormLocallyEditedAt` alone. Clearing them, as issue P-01 first proposed, loses the readings on the next merge after an extension: the bundle carries the server's values, which do not include the kept ones, and only the markers make the device win. The extension (the `extended` branch of `mergeInboxIntoLocalSheets`) clears `lateProgressSentMarker` instead, and the readings then go as ordinary progress. Verified live.
- **Each state of the markers is sent once, expired or not.** `isLogSheetProgressOwnedByUser` refuses a row whose newest marker the last late push already covered. Without it a tablet whose clock runs behind the server's re-sends the same kept readings every 30 s.
- **«ارسال‌نشده» has one definition** — `services/sync/undelivered.ts` — and the dashboard, the device-check page and the panel report all read it. The report (`backlogReport.ts`) remembers the **session** it last reported to: the server keeps the number on the session's row, and a memory per device left a second operator's session unreported (found live).

### Local retention (`services/sync/cleanupLogSheets.ts`)

Runs after every successful sync pass; the round purge deletes from `logSheets` only, never from the
server. **The windows are the server's** (backend roadmap §41, V24): `settings.deviceRetention`,
mirrored from bootstrap and turned into windows by `resolveRetentionWindows` in
`services/sync/deviceRetention.ts`; the per-row decision is the pure `isEligibleForLocalPurge`.
The numbers below are the server's defaults — check the panel before quoting them for a site.

| Local state | Retention | Anchor (first non-null) |
|---|---|---|
| Synced | `syncedRetentionHours` — **24h** default (1–720) | `syncedAt` → `submittedAt` → `updatedAt` → `createdAt` |
| Failed | **never** unless `unsyncedPurgeEnabled`; then `unsyncedRetentionHours` (168h default, 72–8760) | `submittedAt` → `updatedAt` → `createdAt` |
| Expired draft | **never** unless `unsyncedPurgeEnabled`; then `unsyncedRetentionHours` | `dueAt` → `updatedAt` → `createdAt` |
| — any of the three, on a device that never received `deviceRetention` | the shipped constants: **24h / 7d / 24h** (`LEGACY_RETENTION_WINDOWS`) | as above |
| Active draft | never | — |
| Submitted + pending sync | never (waits for a server outcome) | — |
| Synced, then reopened by a supervisor (`isReopenedAfterSync`) | never while `dueAt` is still ahead; the ordinary rules resume once it passes | — |
| `logSheetUserArchives` | **never** — not touched by this cleanup at all | — |
| `attachments` (bytes) | **7d after upload** (`ATTACHMENT_RETENTION_MS`, in `storage/attachments.ts`); the row survives and the file re-fetches on demand | `uploadedAt` → `createdAt` |
| `attachments` (rows) | dropped with their sheet — but **only the synced ones** (`deleteSyncedAttachmentsForLogSheet`); anything still queued keeps its own `logSheetServerId` and is still delivered | — |
| Form submission, open draft or pending/syncing final | **never** (`cleanupLocalFormSubmissions`) | — |
| Form submission, synced `SUBMITTED` / `APPROVED` / synced `VOIDED` | the same synced window as a delivered round | `syncedAt` → `submittedAt` → `updatedAt` → `createdAt` |
| Form submission, failed final | **never** unless `unsyncedPurgeEnabled`; then the unsynced window | `submittedAt` → `updatedAt` → `createdAt` |

**All of these «never»s end where the age ceiling begins** (backend V77, `dataAgeCeiling.ts`, off by
default): it is the only purge that takes undelivered work, and the only one that runs before the first
render. Five things in it that a tidy-up would break: age comes from the **ledger**, never from
`createdAt`/`updatedAt` (a wrong clock would delete last week's round); `updatedAt` and `syncError` stay
out of the marker (a refused round retried daily would live for ever); an undelivered item goes no sooner
than 24 h after it was first announced; the pass has **no `await` between its read and its write**
(Dexie's `PrematureCommitError`); and the report to the panel names the work, never a reading. **A new
store of operator work must be added to `collectItems`**, or it outlives the ceiling silently.

Three traps in the §41 code, each of which a tidy-up would reintroduce:
**(a)** `deviceRetention` is optional with **no default in `DEFAULT_SETTINGS`** — its absence is
how the purge knows no server has spoken, and keeps today's constants for a tablet on an older
server; a default object would be indistinguishable from a value the server chose.
**(b)** «Present but unreadable» is not «absent»: a garbled block (or a stored non-object) reads as
the server defaults with the undelivered purge **off**, never as the legacy constants; an hour
that is not a positive finite number is the default, never zero; the switch is on only for
exactly `true`. **(c)** `cleanupLocalLogSheets` returns 0 when the settings row cannot be read —
purging nothing is always safe, a guessed window is not. Regression: `deviceRetention.test.ts`,
`cleanupRetention.test.ts`, `retentionRoundTrip.test.ts`.

Two consequences worth internalizing before changing any of this: (1) flipping a row to
`synced` silently shortens its life to the synced window (24h by default), which is why the `mark-synced` gotcha above
had to take an archive copy — the archive is the only storage exempt from retention;
(2) an archive is removed **only** by `removeArchivedLogSheet` (when that user's own work
for the sheet is confirmed synced), so anything parked there is effectively permanent —
do not use it as a scratch buffer.

---

## API surface (client)

Types and functions: **`src/services/api/index.ts`**.

| Endpoint | Use |
|----------|-----|
| `POST /api/auth/login` | JWT + roles + permissions, or `202` with a one-time code to ask for |
| `POST /api/auth/captcha` | Whether the login page shows a picture, and the picture (backend V86); its answer goes with the login. `404` from an older server means none |
| `POST /api/auth/otp`, `/api/auth/otp/resend` | The code after the password (backend V82) |
| `GET /api/bootstrap` | Units, `requiredFormLookups` when sent, primary and accessible unit ids (+ JSON context not all stored client-side) |
| `GET /api/log-sheets/inbox` | Kartabl |
| `GET /api/log-sheets/{id}/bundle` | Refresh one sheet |
| `POST /api/log-sheets/{id}/claim` | Pickup → bundle |
| `POST /api/log-sheets/batch` | Push completed sheets |
| `POST /api/log-sheets/progress` | Report what an **open** round has recorded so far — never completes anything |
| `POST /api/log-sheets/excuses` | Deliver «نتوانستم انجام دهم» (backend V79) |
| `POST /api/nfc-fault-reports/batch` | Push locally-filed NFC fault reports |
| `GET /api/forms` | Fillable ad-hoc form catalog (carrier 3) |
| `POST /api/forms/drafts` | Upsert an open form draft — never completes it |
| `POST /api/forms/submit` | Immutable final submit, after that form's media is on the server |
| `GET /api/form-submissions/changes` | The caller's own filings, a page at a time, for سوابق فرم‌ها. The full array at `GET /api/form-submissions` was removed by the backend on 2026-12-17 (410 `CLIENT_UPGRADE_REQUIRED`) — never call it |
| `GET /api/asset-entries/nfc/{nfcTagId}` | Admin NFC inspect page — online asset lookup |
| `POST /api/asset-entries/{id}/nfc-serial` | Admin NFC inspect page — bind scanned chip UID to an asset |

**`LogSheetBundleDto`:** `{ sheet, entries, context }` — context holds scoped locations…fieldDefinitions.

**Production URL model:** a production bundle in a **browser** always talks to its own origin (`services/settings/deliveryServerUrl.ts`) — nginx proxies `/api` to Spring, so the same `dist/` works under any name or IP with no rebuild. The **APK** uses the address stored on the device, seeded from `VITE_SERVER_URL` (the nginx origin, e.g. `https://192.168.1.4`) and changed by an administrator in Settings. See README **Server URL rules**.

---

## UI gates (frontend checks)

**Never gate on a role name.** `src/types/auth.ts` has no role checks left, on purpose: a role
duplicated from `ADMIN` copies its permissions but gets a **new code**, so `roles.includes('ADMIN')`
turned the copy away from screens the server would happily serve it. Every gate now reads a
permission or a capability the server ships in `session.permissions`.

| Helper | Reads | Effective for |
|---|---|---|
| `hasPlantWideScope` | `CAP:SCOPE_PLANT_WIDE` | ADMIN, HIGH_USER |
| `canManageNfcSerial` | `POST:/api/asset-entries/{id}/nfc-serial` | ADMIN, HIGH_USER |
| `canAssignWork` | `POST:/api/log-sheets/{id}/assign` | ADMIN, HIGH_USER, SUPERVISOR |
| `canEnterTagManually` | app setting **or** `GET:/log-sheets/{id}/fill` | + SENIOR_OPERATOR |
| `hasPermission(session, PERM_NFC_FAULT_REPORT)` | `POST:/api/nfc-fault-reports/batch` | every field role |

Each replaced a role test with an **identical** grant set, so no seeded role changed behaviour.
Capabilities need no API change: the login response is built from the full authority set, so
`CAP:*` codes simply appear in `permissions`. Route guarding is `PermissionRoute` (was
`AdminRoute`), which takes a predicate rather than assuming "admin".

By role, the resulting UI is unchanged:

| Role | Mobile UI |
|------|-----------|
| `OPERATOR` | Log sheets, NFC; manual tag only if Settings allow |
| `SENIOR_OPERATOR` | + manual tag always; web fill permission |
| `SUPERVISOR` | + team inbox, assign/release/reassign |
| `ADMIN`, `HIGH_USER` | + Settings and the NFC inspect page. Master data, the asset registry and log-sheet templates are **not** managed in the PWA — those live in the web admin panel. |

> These are UI gates only; the server is authoritative. Hiding a control the server would allow
> misleads the operator just as much as showing one it would refuse — which is why the sets must
> match. Backend model: [backend `docs/security.md`](../backend-offline-first/docs/security.md).

---

## Coding conventions for agents

1. **Minimal diffs** — match surrounding style; no drive-by refactors.
2. **RTL** — UI is Persian; use MUI + existing `t` keys in `fa.ts` for new user-visible strings.
3. **IDs** — use `toIdString()` from `src/utils/ids.ts` when comparing server/local ids.
4. **Log sheet status** — use `src/utils/logSheetStatus.ts` for chips, history vs active, expiry, revert eligibility.
5. **Field validation** — warning/danger JSON mirrors backend; soft limits in `src/utils/fieldValidation.ts`.
6. **Tests** — colocate `*.test.ts`; run `npm test`. App build excludes tests from `tsconfig.json`.
7. **No commits** unless the user explicitly asks.
8. **Backend changes** — belong in `backend-offline-first`; keep API contract in sync with `src/services/api/index.ts`.
9. **CSP** — nginx sends `script-src 'self' 'wasm-unsafe-eval'` (`docker/nginx/snippets/security-headers.conf`). A new screen stays inside that: no inline script, no `eval`, no font or image or request to another origin. `'unsafe-inline'` is allowed for styles only. The wasm token exists for the barcode decoder; do not widen `script-src` for a library. The panel's header is a different policy in the backend.

### Common pitfalls

| Mistake | Why it hurts |
|---------|----------------|
| Full master-data sync on login | Breaks selective bundle architecture, storage, performance |
| Cross-user batch sync on shared tablet | Ownership errors, false synced state, audit failure |
| Using Spring URL in `VITE_SERVER_URL` on nginx deploy | The APK then bypasses nginx — and an `http://` address is refused outright (`cleartextTrafficPermitted="false"`). It must be the nginx origin. The browser ignores this value entirely |
| Installing PWA from :5173 | Offline white screen (no full precache) |
| NFC lookup via global API on fill page | Design is local entry match; offline requirement |
| Assuming `useMasterDataSync` pulls assets | It only triggers bootstrap staleness pull |
| Counting `useLogSheets()` directly for per-user stats | The device's table holds **every** signed-in user's work — scope it with `utils/dashboardStats.ts` |
| Putting a sign-out reason in router location state | `ProtectedRoute`'s own `<Navigate>` overwrites it; use the `sessionEnded` store flag |
| Declaring one PNG `purpose: "any maskable"` | Android crops it to its own mask — ship a separate maskable file, see README **App Icon** |
| Gating what may be **typed** on a field's warning/danger range | Ranges decide severity, nothing else. Tying the minus sign to "does some range have a negative minimum" made sub-zero readings unrecordable unless a threshold happened to be configured. Every `type === 'number'` field is signed, full stop |
| Keeping a reference list past sign-out, past its lease, or after no assigned round **and** no FILL-able form needs it | It may be personal data (backend roadmap §31). `clearUserSessionContext` calls `clearAllLookups` and deletes `requiredFormLookups`. Form lists and round lists are the same stores; clearing one source and leaving the other keeps the next operator's colleague's names, and leaving the lease key makes the next sign-in treat it as already downloaded. Drafts, queued finals and signature blobs stay. `lookupStore` deletes an expired copy the moment anything reads it and at startup. `syncRequiredLookups` drops a list in neither the round set nor the form lease |
| Showing a lookup field with an empty list and no explanation | Silence is the bug (backend AGENTS.md #177). Absent, syncing or expired → the field says so and takes a code, which the server resolves |
| Painting that hint before the lease read returns, opening the list with an `absolute` popper, or letting the signature bitmap set layout height | The hint is removed a moment later when the list is ready, an absolute list hangs past the end of the page, and a 640×320 canvas inserts a tall box that then shrinks. Form fill scrolls the **window** (the asset form scrolls inside a dialog), so any of those at the bottom jumps the scroll. The hint waits (`showLookupAvailabilityHint`); the popper is `fixed` (`COMBOBOX_POPPER_STRATEGY`); the pad stays in an aspect-ratio box; `FormFillPage` sets `overflow-anchor: none` for its own lifetime |
| Offering «use this code» beside search results, or on Enter | Only as an explicit row, only when the search found nothing, only on a field with `lookupAcceptsUnlistedCode` (`unlistedCodeFor`). A name that matched somebody is a choice from the list; a code recorded by accident is an `UNKNOWN` someone must review |
| Calling `syncRequiredLookups` to refresh one list | It drops every list not in the set it is given. The field's button uses `refreshLookup`, which touches only the one list |
| Re-reading a recorded lookup answer's label from the list | The record shows the label it was given; the item may since be renamed, retired, or gone from the device. Display `lookupChoiceText(value)`, never a fresh lookup |
| Recording the LAST page's revision for a list pass | Record the first page's: a change made during the pass must leave the device one fetch behind, never ahead (backend AGENTS.md #217) |
| Refusing a typed value on anything but `entryRange` / `integerOnly` | What can be typed is the entry limit (backend roadmap §40), and only it; bands judge, they never refuse. Its readers (`entryRange`, `entryLimitError`) must stay no stricter than the server's `FieldValidationSupport` — every unreadable shape is «no limit» — or the device strands a round the server would accept |
| Stripping the separator on an `integerOnly` field | `12.5` would become `125`, a different reading that may pass the limit and be saved. Leave it typeable; `entryLimitError` refuses it by name and `inputMode: 'numeric'` keeps it off the keypad |
| Reintroducing `validation.allowNegative` | It cannot survive: `FieldValidationSupport.build(...)` rebuilds the validation object from scratch on every field save with only `options`, `warning` and `danger`, and the backend has no such concept. A field that must not go negative gets a danger range with `min: 0` |
| Widening a numeric field's `inputMode` to get a minus key | `decimal` is what keeps the on-screen keyboard numeric. The `±` adornment exists precisely because that layout has no minus |
| Writing `fontFamily: 'monospace'` (or any bare generic) | That keyword resolves to whatever the **browser** names as its fixed-width font — a per-device setting, not a constant. Use `FONT_MONO` from `@/theme`; a generic is legal only as the last entry behind a font we ship |
| Adding `"Tahoma"` / `"Arial"` / `"Segoe UI"` to a stack | Not a courtesy fallback. Stacks resolve **per glyph**, so anything Vazirmatn does not cover is drawn by the device — and on Android neither Tahoma nor Arial exists, so it falls through again to the vendor's font. `noSystemFonts.test.ts` fails the suite |
| Assuming a saved **sync interval** is live | `useSyncManager` reads it once when `AppLayout` mounts and builds the `setInterval` from it. Saving Settings writes IndexedDB and does not rebuild the running timer, and the screen does not say so — the new period starts on the next app launch. Documented, not fixed |
| Expecting **Server URL** to change anything in a browser | A production bundle in a browser always uses its own origin — the stored value is ignored and the field is read-only. It matters in the APK and under `npm run dev` |
| Making the browser "follow its origin" without excluding the APK | Inside the app the page origin is `https://localhost`, Capacitor's asset server: the login would go there. Native detection is `isNativeApp() \|\| hasCapacitorGlobal()` on purpose |
| Saving a server address the device cannot reach | Settings sits behind a login that goes to the stored address, so a dead address strands the tablet — only clearing app data gets out, and that destroys unsynced work. `applyServerUrlChange` probes the new address first and changes nothing if it does not answer |
| Redirecting the old domain to the new one during a move | Each origin has its own IndexedDB: a tablet's unsynced work under the old name can only sync from the old name, and a redirected `/api/` call is cross-origin, which the CSP refuses. Serve both names until every tablet has synced |
| `orderBy('title')` on `formDefinitions` | Dexie v5 indexes only `id, code`. Ordering by an unindexed path throws (Dexie warns), `FormListPage`'s catch leaves the catalog at `[]`, and `/forms` looks empty while `/forms/new/{id}` still works via `get(id)`. Sort in memory in `getAllFormDefinitions`; adding a `title` index needs a new Dexie version. Regression: `formDefinitions.test.ts` |
| Showing a form's stored title raw | Definitions are often `CODE / English / عنوان فارسی`. `persianFormTitle` keeps the Persian segment and drops the code and the English. An English-only string becomes the generic label. The code is not a second line |

---

## When you change…

| Change | Also verify |
|--------|-------------|
| Dexie schema | Bump version in `db.ts`, migration, README + this file |
| New API endpoint | `api/index.ts`, backend permission codes, README API table |
| Inbox/bundle merge | `mergeLogSheetBundle.ts`, `logSheetSync.ts`, integration behavior offline |
| New field on `LogSheetEntryData` | Check whether it must survive `mapServerEntryToLocal` (see "Log sheet merge" gotcha above) — local-only fields need an explicit `preserveLocal ?` line or they vanish on the next bundle refresh |
| A rule the server applies too (a number, severity, a limit, a date window, file ids) | `field-rule-vectors.json` in both repositories, then the code on both sides |
| A new kind of offline work, or a new Dexie store | `localWork.ts` and a sample in `localWorkProtection.test.ts` |
| Auth/session | `sessionContext.ts`, `useAuth.ts`, shared tablet tests |
| Manual NFC policy | `auth.ts`, `LogSheetFillPage.tsx`, Settings + `fa.ts` |
| New field data type | `DynamicClassForm.tsx` (editable **and** read-only branches), `buildValidationRules`, backend `FormDataValidationSupport` + the field-type dropdown in `field-definitions.html` |
| Any UI (a screen, a picker, a script) | The nginx CSP in `docker/nginx/snippets/security-headers.conf`: same-origin scripts only, styles may be inline, no new `connect-src` / `font-src` / `img-src` host. The backend panel has its own header — see that repo's `docs/security.md` |
| Attachment behaviour | `storage/attachments.ts`, `sync/attachmentSync.ts`, `utils/mediaCapture.ts`, and the mirror-image rules in the backend’s `AttachmentService` |
| Recording ceilings | `utils/mediaCapture.ts` (`beginRecording`), `AttachmentFieldInput`'s auto-save effect, `recordingLimits.test.ts`, and the server's `AttachmentService.enforceDuration` — the two must agree or a capped clip is refused |
| Progress reporting | `sync/progressSync.ts`, the `progress*` fields on `LogSheet`, `LogSheetFillPage`'s save handler, and the backend's `LogSheetService.saveProgressBatch`. **Never write `status` / `syncStatus` / `syncError` from that path** |
| Production deploy | `.env.mobile.example`, README nginx section, and `docker/` (`DEPLOY.md`, the nginx template and snippets). The Docker nginx config and `docs/deployment.md`'s configs describe the same site and must not drift — except the container's listen ports (8080/8443) and `absolute_redirect off`, which differ on purpose because it runs as uid 101 |
| A device capability (NFC, camera, mic, GPS) | `docs/device-features.md`, **and** whether the packaged app can do it at all — a browser API is not automatically in a WebView, and a permission not in `AndroidManifest.xml` fails with no prompt. See `docs/apk.md` |
| The server address | **Browser:** nothing in the app — it follows its own origin; nginx, the certificate's subjectAltName and DNS are what change. **APK:** an administrator changes it on each tablet in Settings while the old address still answers; `.env.mobile` (then `npm run build:apk`, which rebuilds `dist/` too) only decides what a **fresh** install starts with. README **Moving the server to a new address** |
| Anything under `android/` | `docs/apk.md`, and rebuild — Gradle picks it up, no `cap add` needed |
| The signing key, `versionCode`, or how a tablet is updated | `docs/apk.md` §3 and §10 **and** the README's APK section. These three are one decision: the fleet is updated by **uninstall and reinstall**, which is what makes the debug key sound, and which is why `versionCode` never has to move. Change any one of them and the other two stop being true |
| The bundled CA, or `network_security_config.xml` | `docs/apk.md` §5 **and** `docs/deployment.md`. The APK's CA and the CA installed on a tablet for Chrome are separate stores — a change to one is not a change to the other |

---

## Related documentation

| Doc | Audience |
|-----|----------|
| **`README.md`** | Full setup, mkcert, nginx, troubleshooting, workflow narrative |
| **`backend-offline-first`** | Server validation, RBAC, bundle generation, batch ownership |

If README and code disagree, **trust the code** and fix README in the same task.

---

## Behaviour notes worth knowing

**Field definitions belong to a sheet, not to a class.** The server derives a bundle's
`context.fieldDefinitions` from that sheet's own `log_sheets.field_definitions_snapshot` —
frozen at generation time — not from the live class schema. Two sheets of the same asset class
therefore *can* carry different field sets, and will as soon as anyone edits that class while
an older sheet is still open. The client used to store them in one shared table keyed by
`classId` and **delete every row for a class before writing the bundle's rows**, so merging
sheet B could thin the schema sheet A was being filled with (A loses a field it legitimately
has; its stored `formData` survives, but the operator can no longer see or edit that value).

The fix has two halves. `LogSheet.fieldDefinitions` carries the bundle's definitions on the
sheet record — a plain property, **no Dexie schema change**, cleaned up with the sheet, and
mirroring the server's own per-sheet freeze. And `upsertFieldDefinitionsForBundle` no longer
deletes: the shared table is now a best-effort fallback for sheets stored before that field
existed, where a lingering stale row is harmless but a deleted row another sheet needs is not.

Read through `sheetFieldDefinitions(sheet, classId, fallback, assetId)` — never
`getFieldsForClass` directly — anywhere a sheet is in scope; both the fill dialog and the
completion badge use it, so the badge can never disagree with the form. One rule inside is easy
to get backwards: when a sheet has definitions but **none for the requested class**, return
empty rather than the fallback. "This class is not part of this sheet" is a real answer, and
falling back there would show another sheet's schema — the exact bug. Tests:
`utils/sheetFieldDefinitions.test.ts`.


**A warning or danger band may belong to one machine, not to its class.** Since the server's
V5, an asset carries its own `field_source` and overrides, and a sheet freezes them beside its
definitions in `sheet.fieldOverridesSnapshot` — keyed by **asset id as a string**, then field
key, as `{ source, fields }`. Two pumps of one class on one sheet can therefore be judged
against different ranges, which `fieldDefinitions` alone cannot express because it is keyed by
class. Pass `assetId` as the fourth argument wherever an entry is in scope.

Three things about it are worth not rediscovering:

- **It is display only.** The server recomputes `max_severity` from its own copy of the same
  snapshot on every write and never trusts anything the client sends — not the severity, not
  even the `classId`. A build of this app without the override applied still stores correct
  data; it paints the class's colours on a machine that has its own. That is exactly how this
  shipped, and why `fieldOverridesSnapshot` is a key an older build simply ignores.
- **Narrow by class first, then apply the override.** An override names a field key and nothing
  else, so applying it to an unfiltered list collapses the identically-named fields of a class
  and its sub-class into one. The server had this bug and a two-asset test caught it (backend
  AGENTS.md #146); the same order is kept here.
- **`undefined` and `null` are different answers.** A band the override does not mention keeps
  the class's; a band explicitly `null` means *this machine has no such band*, which is a
  decision an engineer made. Collapsing the two silently widens or narrows a danger range.
- **The delta has to be carried as well as applied, and the two fail identically.** The server
  sent `fieldOverridesSnapshot` from the first day — the bundle serialises the sheet entity
  whole — but `ServerLogSheet` did not declare it and `applyLogSheetBundle` rebuilds the stored
  record **field by field** across four branches, so it reached no device and
  `sheetFieldDefinitions` read `undefined` on every sheet. Resolving per asset changed nothing
  visible until the record carried it. Anything added to the server's `LogSheet` entity needs
  the same two steps; assert the resolved **band**, not the presence of the key
  (`services/sync/perAssetOverrideSync.test.ts`).
- **`FULL` changes the field COUNT, so the N-of-M badge is per asset too.** It used to be keyed
  by class, with a comment that an override changes a band rather than whether a field must be
  answered — true of `RANGES_ONLY`, false of `FULL`. An asset that dropped a field could never
  reach N-of-N; one that added a field read «۲ از ۲» with a third input empty below it.
- **A threshold is a range for a number and a set of OPTIONS for a choice.** A `select` or
  `multiselect` carries `warningOptions` / `dangerOptions` beside `options` — the choices that
  *are* the alert, the opposite polarity to the numeric bands. `evaluateFieldSeverity(dataType,
  value, validation)` dispatches on the type and is the only entry point; the old
  `evaluateNumericSeverity` answers `ok` for anything that is not a number, so using it on a
  select meant a field that could be configured and could never colour. Three rules must match
  the backend exactly, because a looser one here tells an operator a reading is fine that comes
  back from the server as a danger: a **multiselect takes the worst** chosen option, matching is
  **trimmed but case-sensitive** (the server's submit-time allow-list is), and a field naming no
  severities is never an alert. `utils/fieldOptionSeverity.test.ts` pins all three.
- **A threshold may be gated on ANOTHER answer, and this is the one override key whose absence
  produces a WRONG colour rather than no colour.** `validation.conditions` says *when* the bands
  apply — «جریان کمتر از ۴٫۵ خطر است» only while the status reads running. A build that ignored it
  would paint a stopped pump red while the server, judging the same reading with the gate, records
  `ok`. `evaluateFieldSeverity(dataType, value, validation, siblings)` takes the entry's other
  answers for that reason, and **omitting them cannot match a gate**, so a gated field read
  without them resolves to `ok` — the safe direction, and still wrong, so pass them.<br><br>Four
  rules must match the backend exactly (`utils/fieldStateCondition.test.ts` pins them against the
  Java twin): the gate's **field key** is matched case-**insensitively** while its compared
  **values** stay case-**sensitive** (the same two-rules-one-file-apart trap as the option
  severities); an unanswered sibling never satisfies a gate, because «we do not know» is not «it
  was in this state»; a malformed gate or an unknown operator means «does not hold», never an
  alert; and a condition that declares any of the four threshold keys states them **completely**,
  so one it omits is absent in that state rather than inherited — the opposite of an asset
  override, which keeps the class's band where it is silent.
- **`useWatch`'s `disabled` does NOT prevent subscribing — it only suppresses the re-render.** In
  react-hook-form 7.80 the layout effect calls `control._subscribe({name, formState: {values:
  true}, …})` unconditionally; `disabled` is checked inside `refreshValue`, which returns before
  `updateValue`. So a second `useWatch` «that is disabled anyway» is a second live subscriber per
  field whose callback runs on every value change. `DynamicFormField` therefore reads the gate's
  parameters out of the watch it **already** had for its own value — `name: [field.name,
  ...gateSources]`, element 0 is its own — so the subscription count is what it was before state
  conditions existed. Two more rules go with it: the `name` is always an **array of concrete
  names**, never a bare `useWatch()` (which sets `watchAll` and makes every change anywhere a
  re-render), and both the name array and the gate plan are **memoised**, because react-hook-form
  keys the subscription effect on that array by reference — rebuilt each render, it tears down and
  re-creates the subscription on every keystroke.
- **The «does this field subscribe, and to what» decision lives in `forms/gateSources.ts`, as a
  pure function, because it was wrong once and nothing here could see it.** The first version keyed
  the subscription off the form's `fieldPrefix` — which **neither** caller passes
  (`LogSheetFillPage` and `SheetQuestionsCard` both name their fields at the root) — so every
  gated field resolved to «no siblings» and was silently suppressed: no colour ever, while the
  server judged the same reading correctly. The feature read as built and did nothing. This
  project has **no React render tests** (vitest runs on `node`, there is no jsdom), so the only
  way to pin that is to keep the decision out of the component; `gateSources.test.ts` opens with
  that regression. When a component's behaviour matters and cannot be rendered in a test, extract
  the decision rather than trusting the wiring.
- **Pass a field's `validation` down for every type that HAS a threshold, via
  `supportsSeverity(dataType)`.** `DynamicClassForm` gated this on `dataType === 'number'`, so a
  select received no validation at all and nothing coloured while the operator was choosing —
  the severity showed up only after saving and reopening, because the read-only review is a
  separate branch reading `def.validation` directly. Two type lists with the narrow one guarding
  the input path. One exported predicate now serves both the component that decides what to pass
  and `evaluateFieldSeverity` which decides what to do with it, and
  `fieldOptionSeverity.test.ts` asserts they agree across every data type.
- **The MESSAGE is type-dependent as well as the verdict.** `severityMessage` says «خارج از بازه
  …» — a range a choice field does not have. Use `optionSeverityMessage` for a select or
  multiselect; the backend had the identical bug on its detail page (backend AGENTS.md #156).
- **`required`, `sortOrder` and `options` are part of a `FULL` override.** The panel's form does
  not post them today, but the server's sanitiser allows all three and `AssetFieldResolver`
  reads all three — so a value arriving by any other route would change the form the web
  renders. The merge honours them for that reason, not because something writes them.

**Sub-classes need nothing from this app.** An asset class may now have a parent, and an asset
points at the leaf through its ordinary `classId`, so the existing
`fd.classId === entry.classId` filter keeps working untouched — the server flattens the
inheritance before it freezes the snapshot.


**`sessionUserId` may be unresolved, and everything user-scoped must cope.** Login binds it from
`GET /api/bootstrap`, but that call can fail on its own — a server restart in the window right
after the token was issued, a network blip, or the session being superseded from another device.
Login still succeeds (this is an offline-first app; refusing entry because one call failed would
lock an operator out of work already on the device), so the session can be **authenticated but
unbound**, and `ensureSessionUserId()` in `services/auth/sessionContext.ts` is what heals it.

Why it matters: `isLogSheetOutboundOwnedByUser` and `shouldPreserveLocalFormData` both return
false for a null id — correctly, since an unnamed session owns nothing. The first is harmless
(sync pushes nothing) but *silent*; the second is destructive (inbox merge treats the operator's
own typed values as somebody else's and lets the server overwrite them). So while unbound:

- `SyncManager.executeSync` calls `ensureSessionUserId()` and **returns early** if still null.
- `pullAndMergeInbox` calls it and **skips `mergeInboxIntoLocalSheets`** — the lists still render,
  because they are read-only.
- `sessionBindingPending` in the store drives a banner, so a device that is sending nothing never
  looks healthy again.

`ensureSessionUserId()` is idempotent and one IndexedDB read once bound, which is why it is safe
to call on every sync tick and inbox refresh — that repetition *is* the recovery mechanism.
**Never run `isolateSheetsNotOwnedBy` with a null id**: every owned sheet matches
`owner !== userId`, so it would archive the whole device's work and fail its drafts on the
strength of a bootstrap hiccup. `activateUserSession` now guards that, and the isolation is
deferred into `ensureSessionUserId()` where the identity is actually known. The same rule holds
for a media field: **never rebuild its reference from `getAttachmentsForEntry(..., null)`**. That
query returns nothing for a null owner, and the fill page stays editable while unbound, so
`AttachmentFieldInput`'s adoption read "the device holds no rows" and published an *empty*
reference the moment the field was opened — a capture or delete did the same. The rows stayed in
IndexedDB, but the saved reading named none of them, and once the session bound the server got a
reading with no media, or a "required field is missing" VALIDATION_ERROR. `fieldReferenceForOwner`
keeps the field's own ids while unbound and edits them directly; the component re-runs its refresh
when the store's `sessionUserId` changes, so adoption repairs anything missed as soon as the
session binds (`components/forms/attachmentCapture.test.ts`). Tests:
`services/auth/ensureSessionUserId.test.ts` and `utils/unboundSessionGuards.test.ts` (the latter
is the tripwire — if either predicate ever returns true for a null id, the gating above becomes
wrong).


**Dashboard counters are per-viewer.** `utils/dashboardStats.ts` is the single rule:
your own work only — *including for supervisors*, whose team's work belongs in the
inbox's team tab — with ADMIN / HIGH_USER alone seeing the device-wide totals. A
non-admin with no resolved `sessionUserId` sees zeros rather than the device's
numbers, which is the honest answer since local sheets arrive already attributed.
`SyncManager.getPendingCount()` was already user-scoped and is reused as-is. The
stat row uses a plain CSS grid, not `<Grid container>`: MUI's negative margins
pushed the last card past the content box on a wide tablet with no way to scroll
it back.

**Involuntary sign-out is signalled through the store, not the router.** Two
navigations race to `/login` — the unauthorized handler's imperative
`navigate(..., { state: { sessionEnded: true } })` and `ProtectedRoute`'s
`<Navigate to="/login" state={{ from }} />`, which fires the moment the session is
cleared and clobbers the reason. The `sessionEnded` flag in the auth store survives
either ordering. Two things feed it: a 401 from the server, and
`client.ts`'s `sessionSilentlyExpired()` — `getAuthSession()` deletes an expired
session as a side effect of *reading* it, leaving a UI that still believes it is
signed in, so the client checks for that and reports it without a pointless round
trip. **Backend counterpart:** the API security chain must keep
`.cors(Customizer.withDefaults())`; CORS used to be configured through
`WebMvcConfigurer.addCorsMappings`, which Spring MVC applies and therefore never
runs for a 401 written by the security filter — the browser blocked the response
and an expired session surfaced as "could not reach the server".

**There is no operator-name setting any more.** `operatorName` / `locationName`
were removed: `locationName` was referenced nowhere, and `operatorName` fed two
fallbacks that are now taken from the authenticated session instead — the fault
report's `reportedByName` and `logSheetSync`'s `operatorName` fallback. On a shared
tablet the old behaviour attributed every operator's work to whatever name an admin
typed once.

---

## Rejected submissions: prevent, then cure (built)

**A retry button was deliberately not built, and must not be added.** It would re-send an
identical payload for an identical refusal while showing "trying again…", and if it reused the
stale `clientActionId` the server's replay guard would answer "already processed" — a false
success on top of false hope.

Two facts shape the design:

1. **Transient failures never reach `syncStatus = 'failed'`.** Dropped links, server down and
   5xx all throw before any per-sheet outcome is read, so the sheet stays `pending` and the sync
   timer retries it. Automatic retry already exists; nothing to add.
2. **`failed` means the server answered and said no**, for one of four deterministic,
   payload-based reasons. Only one is operator-fixable, and not by retrying — by editing values.

| Server outcome | Cause | Operator can fix? |
|---|---|---|
| `ERROR` | no `serverId` (client bug) | No |
| `ERROR` | sheet deleted server-side | No — supervisor |
| `ERROR` | asset not part of this sheet | No — supervisor |
| **`VALIDATION_ERROR`** | required field empty per the sheet's frozen snapshot | **Yes** |

The distinct `VALIDATION_ERROR` outcome exists precisely so the app can tell them apart. It is
stored on the sheet as `lastSubmitOutcome` and read by `failedOnFieldValidation`.

### Prevention (primary)

`canSubmitLogSheet` now runs `findSubmitBlockingIssues` and refuses a submit the server would
certainly reject, naming the asset and field. The operator sees it while still on the form.

`src/utils/formDataValidation.ts` is a **deliberate transcription of the server's
`FormDataValidationSupport`**, not a reuse of `evaluateEntryCompletion`. The two disagree where
it matters: `isValueFilled` treats `false` and an emptied attachment reference as *filled*, both
of which the server calls blank — so a required unchecked checkbox sailed past the old check and
was rejected on arrival. That was the trap.

**The governing rule: never block a submission the server would have accepted.** A false block
strands the operator with no error from anyone and no way forward — strictly worse than the bug
being fixed. So every uncertain case resolves to *allow*: no field definitions for a class,
untouched entries, unknown data types. The server stays the authority.

One quirk worth knowing before "fixing" it: `isBlank` on the server tests `instanceof String`
*before* the checkbox branch, so the string `"false"` is **not** blank there. The mirror
reproduces that on purpose — diverging would block submissions the server accepts.

### Cure (safety net)

`canRevertSubmittedLogSheetToDraft` opens for `failedOnFieldValidation` sheets **online and from
`failed`**, relaxing the offline-only and `pending` conditions for that case alone. Resubmitting
after an edit is legitimate because the data actually changed. Expiry and cancellation still
close it — editing a sheet nobody can submit is wasted work.

`resetLogSheetToOpenDraft` **deletes `clientActionId`**, so the corrected resubmission is a new
action rather than a replay; the submit path mints a fresh one. It also clears `syncError` and
`lastSubmitOutcome` so the operator is not fixing fields under a red banner. Entry data and
`serverId` are kept — they are correcting one field, not repeating the round. **So are the
`locallyEditedAt` markers, unless the round was `synced`** (S-36): cleared, the next bundle replaced
every reading of a round walked offline with the server's empty one.

The other three outcomes stay supervisor territory, and `SUPERSEDED` / `EXPIRED` / `CANCELLED` /
`REVOKED` / `REASSIGNED` remain non-recoverable exactly as before.

## Recently hardened (do not undo)

### Whose work a request carries, and what an archive may replace (S-37, S-39, 2026-12-27)
A request reads the token when it leaves, not when its pass began. Every lane of `SyncManager`
therefore takes the pass's `signal` as a parameter; a lane that reads it from the manager, or has
none, sends a signed-out operator's queue as the next operator's. And `logSheetUserArchives` has one
row per round and operator, so `archiveLogSheetForUser` merges: a plain `put` drops the readings of
the first archive when the round is taken a second time.

### A calculated field is shown, never sent (backend roadmap §64, 2026-12-17)
`CalculatedFieldPreview` registers nothing with react-hook-form, so no value is ever sent under a
calculated key; the server discards one anyway and stamps `{type:'calculated', value, state}`.
The preview is `utils/calculation.ts` — scaled `BigInt`, never `Number` arithmetic (0.1 + 0.2
must be 0.30) — and must agree with the server to the last digit: `calculation.test.ts` runs
`calculation-vectors.json`, a byte-for-byte copy of the backend's, and the backend's
`CalculationArithmeticTest` fails when the two differ. Change both copies together. A calculated
field never counts in `evaluateEntryCompletion` and never blocks `findFormSubmitBlockingIssues` /
the round's blocking issues — counting it would leave a round that can never read as complete.
Beside the box sits the same `ParameterInfo` a number has — the band (the box has no hint text),
the last computed value as «قرائت قبلی», and the open-alarm mark, since alarm rules cover
calculated parameters too.

A formula with a group arrives as `{v: 2, op: 'grouped', expr}` (backend roadmap §85). A group keeps the arithmetic's 12 inner
decimals and only the end is rounded: rounding a group gives another last digit than the server. A shape this app does not know
gives no preview and never stops the round.

### A server read taken before a delivery must not merge over it (issue S-08, 2026-12-17)
A reader of the server — the inbox pull, `fetchAndApplyBundle`, the fill page's open-refresh —
takes `markBeforeServerRead()` **before** it sends the request and passes it to the merge as
`readMark`; `markLogSheetDelivered` calls `noteRoundDelivered(serverId)`
(`services/sync/deliveryOrder.ts`). A merge then leaves alone a round delivered after its read.
Taking the mark after the `await`, or dropping it from a new caller, brings back a delivered
round labelled «بازگشایی شده — قابل ادامه» until the next pull. Never replace the sequence with
`Date.now()`: the device clock may move between the two. `deliveryOrder.test.ts` fails without it.

### Errors shown to the operator go through `errorMessageFa` (issue S-09, 2026-12-17)
`err instanceof Error ? err.message : '…'` shows a full device as the browser's English
`QuotaExceededError`, and an operator told «storage» may clear the app's data — deleting what is
unsent. `utils/storageError.ts`'s `errorMessageFa(err, fallback)` words that case and passes every
other error through unchanged; use it on any new save path.

### Every displayed time is Asia/Tehran (issue S-16, 2026-12-17)
Format a timestamp with `utils/formatDate.ts` or pass `timeZone: 'Asia/Tehran'`; a bare
`toLocaleString('fa-IR')` uses the device's zone, which an offline Android tablet may never have
had set, and the same submit then shows two different times on two screens.

### Every picked time is Asia/Tehran too (2026-12-24)
The date library works in the device's zone and offers no other: on a tablet set to another zone a
stored 10:00 was shown as 15:30, and a picked hour was stored as another instant. A calendar widget
gets its dates from `utils/siteTime.ts` (`toSiteWallDate`, `siteNowWallDate`) and its answer goes back
through `fromSiteWallDate`; never hand it `new Date(epoch)` or store its `getTime()`. «Today» starts at
`startOfSiteDay`, never at the device's midnight (`setHours(0, 0, 0, 0)`).

### The storage check does not warn in the Android app (2026-12-17)
Android's WebView never grants `navigator.storage.persist()`; the app's data is in its private
storage. `describeStoragePersistence(persisted, isNativeApp())` decides the wording; do not turn
the native `false` back into a warning, and do not *request* persistence there (it is only read).

### A server code looked up in a label map uses `hasOwnProperty`, never `in` (asset card, 2026-12-07)
`'toString' in CRITICALITY_LABELS` is `true`: `in` walks the prototype, so a value the server sends
that happens to be an `Object.prototype` name would pass the check and render a function as a label (found by the unit test, before release).
`utils/assetCard.ts` uses `Object.prototype.hasOwnProperty.call(map, key)`. `Object.hasOwn` reads
better but is not in this project's TypeScript `lib` target, so `tsc` refuses it. `assetCard.test.ts`
covers the prototype names.

### A re-minted attachment id keeps the answer's shape (issue R-25)
`remintTakenAttachment` rewrites the answer through `replaceAttachmentReference`
(`utils/attachmentReference.ts`), never `buildAttachmentRef(ids)`. Rebuilding the value turned a
signature into a plain attachment and lost its signer and hashes. Reading only a top-level `{ids}`
missed a photo inside a `lines` row, which kept naming the old id. In a repeating group only the
captured `lineRowId` / `lineColumnKey` cell changes. If no answer names the file, the outcome is
`{ kind: 'parked' }` with `ATTACHMENT_REFERENCE_NOT_FOUND_MESSAGE`: re-minting would upload a file
nothing names. A new answer shape that can hold a file id must be added to
`replaceAttachmentReference` and to `attachmentIdsOf` together.

### The backlog report skips a tick that wrote nothing (issue R-21)
`localWorkVersionMiddleware` is installed with `db.use` in `db.ts` and counts writes to the work
stores. `reportUndeliveredBacklogIfChanged` rebuilds only when that count moved, the session
changed, or `recheckAt` (the next local deadline or the hourly resend) passed. A new `syncMeta`
key that holds operator work must be added to `touchesEditorRecovery`, or the report will not see
it change. Never count bookkeeping keys such as `lastBacklogReport`: the report writes that key
itself and would then rebuild on every tick.

### The build name comes from `vite.config.ts` (backend V52)
`__APP_VERSION__` is defined at build time (`buildVersion`): `VITE_APP_VERSION`, or the package
version and the UTC build minute. Only `[A-Za-z0-9._+:-]`, at most 64, which the server refuses
otherwise. `services/pwa/appVersion.ts` is the only reader. The backlog report stores the version
it sent, so a new build reports once.

### Restored form input is compared by content, never by `serverUpdatedAt` (issue P-10)
`FormFillPage` used to mark a conflict when the recovery record's `base` differed from the row's
`serverUpdatedAt`. This device's own draft upload moves that stamp without changing an answer.
So save, draft-lane acknowledgement, more typing and a reload turned into a conflict that
`isFormFinalOwnedByUser` refuses to send. A new filing was always affected, because its first
record had `base: undefined`. The record now carries `baseDigest` (`utils/formEditorRecovery.ts`),
and a conflict means the answers or filing unit differ. After any save, call `rebaseRecovery(saved)`.
Do not reintroduce a timestamp comparison: a draft upload is not a change behind the editor.

### The inbox merge commits one round at a time (issue P-11)
`mergeInboxIntoLocalSheets(assigned, { commit })` runs each round, then the revocation pass,
inside `commit`. The inbox pull passes `work => commitPull(scope, work)`. Two things must hold.
First, wrapping the whole merge in one `commitPull` again would lock every table for the whole
inbox. Second, an incomplete `entrySchema` must stay an `InvalidLogSheetBundleError` thrown
**before any write**. The merge skips only that class. A Dexie error inside a round's transaction
has already aborted it and must propagate. A skipped round is still pushed into `assignedSheets`
first. Otherwise `reconcileInboxRevocations` reads it as revoked.

### Editor recovery rows need an owner that still exists (issue P-12)
Every `form-editor:*` key names its parent, and `purgeOrphanEditorRecovery` parses that name. A
new key shape must be added to `parseEditorRecoveryKey`, or its rows are never cleaned. The
version-mismatch guard counts these rows as unsynced work, so orphans block a rollback for good.
Do not debounce `roundEditor.remember` without cancelling the pending write in `forget`: a late
put would bring back a row the editor just deleted.

### A downloaded build is offered, never forced (issue P-14)
`registerType: 'prompt'` with no `skipWaiting` is what keeps a deploy from reloading an open
editor. `AppUpdateNotice` is the only caller of `applyAppUpdate()`, and it hides itself on every
`isFillRoute` path. A new fill route must be added to `isFillRoute`. Otherwise the notice appears
inside an editor, and the offline-session guard would also interrupt it.

### Requests have timeouts; they did not
`apiClient` wraps every `fetch` — JSON, multipart and blob — in `AbortSignal.any([callerSignal,
timeout])`. `REQUEST_TIMEOUT_MS` is 20s for JSON, `UPLOAD_TIMEOUT_MS` 120s for media.

This is not tidiness. `SyncManager` keeps the in-flight sync in **one shared promise** and hands
that same promise to every later caller (`syncInFlight`). With no timeout, a half-open
connection — an access point that dropped, a NAT that forgot the flow — left `fetch` pending for
as long as the OS allowed and every subsequent sync attached itself to that dead promise: no
sheets, no attachments, no error shown. On a plant network that is an ordinary Tuesday.

`isSyncing` and `syncInFlight` both reset in `finally`, so with every network await now
guaranteed to settle the deadlock is closed at the root. **A watchdog that force-clears
`syncInFlight` was considered and rejected** — it could let two syncs run at once, which is worse
than the problem.

### The fill page's guides and progress come from `fillPageHints.ts` — never a fixed sentence
A round may have no assets, and may identify the ones it has by NFC, QR, either or nothing. The
fixed sentences written when every round was "assets by NFC" told an operator on a questions-only
round to «click an Asset» and showed «0 / 0 Asset پر شده». `editingHint`, `submittedHint` and
`roundProgress` choose from what the round actually is, and each wrong case is a test in
`fillPageHints.test.ts`. A new line on that page that names assets, NFC or QR belongs there too.

### A voided round is recognised by `lastSubmitOutcome`, never by `syncError`
`syncError` holds the server's own translated sentence; matching it against this client's
constants is how an ownership void («این لاگ‌شیت دیگر به شما تخصیص ندارد») slipped past both
`isRevokedAssignment` and `isSupersededSyncError`, so its photos were uploaded into a 403 every
pass and counted in the badge for ever. `isVoidedSubmission` reads the outcome the server stated.
Its files go up as the void's evidence (backend V15); a 403 on one is final and parks it with its
bytes kept — while every *other* 403 stays retryable, because on a shared tablet it usually means
the wrong person is signed in. **And a 403-parked row is never deleted**: the cleanup that retires
a failed sheet (after a week on a tablet that never received backend V24's retention, otherwise
only if an administrator switched the purge of undelivered rounds on) drops its other parked
files, but not these — the refusal is about the
server (an old one, or the wrong deploy order), and the bytes are the only copy.

### "Is there work here?" means answered assets OR answered round questions
`sheetHasLocalWork` is the one definition, used by every decision on the archive path — archive
before clearing, reset a reassigned draft, archive before a server overwrite, keep an archive card
visible. Do not reach for `sheetHasLocalEntryData` there: it looks only at assets, and a round
answered only at round level was cleared on reassignment with no archive (backend AGENTS.md #179).

### A round's questions come from the bundle's context, not the sheet's column
`applyLogSheetBundle` reads `context.sheetFieldDefinitions` first and the sheet's
`sheetFieldDefinitionsSnapshot` only as a fallback. A custom sheet's column is null until its first
answer, so reading it alone showed an empty round (backend AGENTS.md #177).

### The device key lives in its own database — never move it into `offline-pwa-db`
`openDatabase()` deletes and recreates `offline-pwa-db` on a `VersionError` whenever it holds no
unsynced work, because everything else there is reference data the next sync refetches. The
device-enrolment key (`services/device/deviceIdentity.ts`) is the one thing no sync can bring
back: losing it means an approver has to enrol the tablet again, and the recreate path would fire
on exactly the tablets that had just synced cleanly. So it lives in `mfdcs-device-identity`, one
store, a schema never meant to change, touched by nothing else — not logout, not switching user,
not the main schema's upgrades. `deviceIdentity.test.ts` deletes the main database and asserts the
key survives. The key is created `extractable: false`; never change that to make something
"easier" — a key that can be exported is a key that can be copied to another phone.

### The login page's server dot is a real probe, and it bypasses `apiClient` on purpose
`useServerReachability` → `serverProbe.ts` asks `GET /api/health` directly, not through
`apiClient`, because `apiClient` records every outcome in the global `serverReachable` flag and
`isSessionValid` reads that flag — a probe from the login page must not be able to change what the
rest of the app believes. Green needs a 2xx **and** JSON `{"status":"ok"}`: nginx answers a dead
backend with 502, and a wrong address can land on a web server whose SPA fallback answers every
path with `200` and HTML. Only the newest probe may set the state, so a slow probe cannot paint
green over red.

### `openDatabase` never deletes unsynced work
On `VersionError` it used to `Dexie.delete` unconditionally, justified by a comment saying the
case was reachable "only on a dev device" — which stops being true the moment a second schema
version ships. It now counts rows in `logSheets` / `logSheetUserArchives` / `nfcFaultReports` / `attachments`
first and refuses (`DatabaseVersionMismatchError`) if any exist; `main.tsx` renders a plain-DOM
Persian screen telling the operator **not** to reinstall.

Two things to know:
- **Measured, a plain rollback does not reach that branch under Dexie 4** — opening a database
  created at a higher version succeeds and the rows are readable. The guard is for the cases
  that do reach it (concurrent version-change transaction, a different Dexie major, a browser
  unlike fake-indexeddb), where deleting unsynced work is the wrong answer whatever caused it.
- **The count is read through a separate schema-less `new Dexie(DB_NAME)` handle**, not through
  `db`. A first attempt counted through `db` — which had just failed to open — hit the catch on
  every store and reported "4 unsynced rows" for an empty database, i.e. it would have refused to
  start every tablet it was meant to protect. A unit test caught it; nothing in normal use would
  have, because the refusal looks identical either way.

### Entries show who filled them
`LogSheetEntryData.filledByName` comes from the server (`ServerLogSheetEntry.filledByName`) and is
displayed on the fill dialog and in the asset list. It exists for reopen-and-reassign: operator 2
opens a form already full of operator 1's readings — intended, they need to see what is there —
and without a name cannot tell which rows are theirs to redo.

The server re-attributes an entry **only when its value actually changes**, so the label keeps
naming the original operator until this operator edits that asset.

Two things about this were wrong at first and are worth not repeating:

- **Do not decide "did the server win?" with `formData === serverForm`.** After the first sync the
  local row already holds the server's values, so identity fails on every later refresh and the
  label vanished with nobody having edited anything. `mergeLogSheetBundle` names the condition
  (`localWins`) and both `formData` and `filledByName` read it.
- **The save path must clear the label.** It spread the previous entry and set only `filledVia`,
  so `filledByName` survived and the screen went on crediting operator 1 after operator 2 had
  rewritten the reading. That rule now lives in `applyOperatorEntrySave` (`utils/entryTimestamps`)
  — lifted out of the component precisely so it could be tested; it was three lines inside a
  `.map()` in a page with no test harness.

An unsent local draft keeps the stored name: it is the *save* that clears it, at the moment the
values become this operator's.

### Timeouts must survive a missing `AbortSignal.any`
`withTimeout` merges the caller's signal with the timeout, falling back to a hand-rolled
`mergeAbortSignals` when `AbortSignal.any` is absent. The first fallback returned the caller's
signal *alone*, which detached the timeout entirely — and `SyncManager` passes a caller signal on
essentially every request, so on any runtime without `AbortSignal.any` the timeout did nothing and
the shared-promise deadlock came straight back. A feature detection that disables the feature it
is detecting is not a fallback.

`withTimeout` is exported and tested directly, including with `AbortSignal.any` stubbed out. The
first version of that test reconstructed the behaviour instead — it asserted that
`AbortSignal.any` composes two controllers, which was true while the function under test was not
reaching that branch.

### Changing the server URL logs you out — and the order of the two writes is the point
`apiClient` attaches the current JWT to whatever URL settings hold, so pointing it elsewhere hands
this plant's bearer token to that host on the next request. `services/settings/serverUrl.ts`
validates the address (scheme, host, no path/query/fragment) and `requiresReauthentication`
decides from the **origin** — scheme, host and port, so a trailing slash or a case change is not a
re-login.

**Clear the session first, then write the address.** The original version saved the new URL and
*then* called `clearAuthSession()`, which left a window — short, but real, and widest on the slow
tablet where it matters — in which the new server and the old token were both live. `SyncManager`
runs on its own timers and does not wait for a settings save, so a push landing inside that window
sends this plant's bearer token to whatever host was just typed in. The sequence now lives in
`services/settings/applyServerUrlChange.ts` — `stopSync()` → `clearSession()` → `save()` →
`reload()` — extracted from the page for one reason: **an order that is a security property and
that nothing tests is only a comment.** `applyServerUrlChange.test.ts` asserts the *sequence*, not
merely that each step ran, plus the two failure paths (a save that throws must not reload; a
clear that throws must not write the address).

**And before all of that, the new address must answer.** Step 0 is `verify()` — `GET /api/health`
at the new address through `resolveBaseUrl`, the login page's own probe. Without it a typo, an
`http://` address (the APK refuses cleartext), or a certificate from a CA the app does not trust
was saved, the session torn down, and the tablet stranded: Settings needs a login, the login goes
to the stored address, and the only way out was clearing app data — destroying every unsynced
reading on it. So a probe that says no, rejects, throws synchronously, or answers anything but
`true` returns `'unreachable'` with **nothing** touched, and the page shows the reason on the
field. It is a refusal, not a warning: the one cost is that an address cannot be configured
before its server answers, and the move procedure keeps the old address up until the new one does
anyway. The tests pin that a failed probe calls no other step and that a slow one holds them all.

`checkServerUrl()` also returns the address **normalised** to `URL.origin`, and it is the
normalised value that gets stored — a trailing slash, surrounding whitespace or odd casing is
resolved once at the boundary rather than being carried into every request URL. Keep the
normalised value: storing the raw input re-opens the string-comparison bugs `origin` exists to
end.

### A browser follows its own origin — and the packaged app must never
A production bundle in a browser is always served by the nginx that proxies its `/api`, so its
server is, by construction, the origin it was loaded from. It used to take `VITE_SERVER_URL` from
the build instead, which tied `dist/` to one domain: served under any other name, every request
went to the build's address, nginx's `connect-src 'self'` refused it, and the operator saw
«ارتباط با سرور برقرار نشد». `services/settings/deliveryServerUrl.ts` now decides the address on
**every** `getSettings()` — not once at module scope — and in a browser's production bundle returns
`window.location.origin`, ignoring both the build seed and the stored row. Ignoring the row is
deliberate: in that delivery any other address can only be a broken device (a row an older build
seeded), and following the page heals it. `getSettings()` is what `getBaseUrl()` reads before each
request, so sync, uploads and downloads all follow; `serverAddressFollowsPage.test.ts` runs the
real sync pass and checks every URL put on the wire.

**The trap is the APK.** Its WebView's origin is `https://localhost`, Capacitor's local asset
server, which answers `/api/health` with `index.html`. Treating the app as a browser would send
the login there on a fresh install and override an administrator's address on an updated one.
Native detection is `isNativeApp() || hasCapacitorGlobal()`: Capacitor injects its global at
document start, so `isNativeApp()` is already right, and the bare-global check is a belt that
fails in the safe direction (a browser that somehow had the global would fall back to the stored
address — the old behaviour). The packaged app, and `npm run dev` (no `/api` proxy on `:5173`), keep
the old rule: stored, then `VITE_SERVER_URL`, then `http://localhost:8081`. `vite preview` now
proxies `/api` in every mode, because it serves a production bundle and that bundle calls its own
origin.

**Each origin keeps its own data.** IndexedDB, the installed PWA and the session belong to an
origin, so the same tablet on `abc.com` and on `cbd.com` is two devices. Work not yet synced under
one name is only reachable from that name — never deleted, but stranded if that name stops being
served. Moving a browser fleet means serving both names until every tablet has synced on the old
one, and **not** redirecting the old name: a redirected `/api/` request is cross-origin and the CSP
refuses it.

### Push matches by `Map`, not by `.find()` in a loop
`services/sync/index.ts` resolves pending sheets and reports against the server's response. Both
lookups were `array.find()` **inside** the loop over the response, so the work grew with pending ×
returned — quadratic in exactly the case that matters, a tablet coming back after a shift offline
with a large backlog, on the slowest hardware in the deployment. Both are now a `Map` built once
before the loop (`pendingByLocalId`, `pendingReportsById`). The keys are the **exact values the
old `===` compared** — `logSheet.localId` and `report.id` against `result.localId`, no coercion
added — because a `Map` key is compared by `SameValueZero`, so keying on anything else turns a
speed-up into a silently wrong match. `app.sync.batch-max-items` is 500, so the worst case was
250,000 comparisons on the main thread of a tablet that is also rendering.

### A bundle merge decides inside its write — never from a row read before its awaits

`applyLogSheetBundle` read the stored row, awaited the context merge and the session, and then wrote
a patch decided from that earlier read. A save made in the gap — an asset or the round's questions
— was overwritten and its marker cleared, so it vanished without ever being pushed. The ordinary
branch now writes through `updateLogSheetFrom(localId, current => …)` with `mergeValuesFromRow`,
inside one `rw` transaction. **Any writer that decides what to write from what the row holds must
do the same**; the builder must be synchronous, or the IndexedDB transaction commits early.

### Delivered round answers are not taken back by an older bundle

A progress push that carried the round's answers records the server's `savedAt` as
`sheetFormDeliveredAt`; a bundle whose `sheetFormUpdatedAt` is older keeps the device's answers.
Without it, a bundle fetched before the push landed and merged after it put the previous answers
back — and the next save sent them to the server again. Compare server time with server time only.

### Round-level answers are pushed at once; asset saves are not

`syncManager.pushProgressNow()` after «ذخیره پرسش‌ها» — a deliberate, rare save the supervisor reads
live. Do not add it to the per-asset save: one request per asset multiplies the fleet's cost by the
size of a round (backend roadmap §3). Both paths share `progressLane`, so they never push the same
markers twice at once.

### No comment between two `case` labels

`no-fallthrough` reads a comment between `case 'image':` and `case 'signature':` as an intended
fall-through without the marker, and fails the lint. Put the comment above the first label.

### The submit queue goes in requests of twenty; answers are applied per request (issue P-04)

`submitInChunks` (`submitChunks.ts`) is the only way a queue goes out. Do not go back to one request
for the whole queue, and do not move the result handling after the loop: each request's answers are
recorded as they arrive, so a dead link on the third request keeps what the first two delivered.
`classifySubmitFailure` decides everything about a failure — `0`/`408`/`429`/`502`–`504` stop the pass
silently, `413` splits, anything else leaves the rounds `pending` and is shown after three refused
passes in a row. Never mark a round `failed` for a refused *request*: `failed` means the server judged
*that round* (Rejected submissions, rule 2) — the one exception is a round `413` on its own.

### A purge never deletes what `isUndeliveredRound` covers (issue P-05)

`isEligibleForLocalPurge` asks `isUndeliveredRound` before any window, for failed rows and expired
drafts alike, and whatever the server's switch says. The two must keep sharing that one definition:
a purge rule written separately is exactly how a refused round was deleted while the dashboard still
counted it. And `SUPERSEDED`/`CANCELLED` mean «held by the server» only through
`isRefusalHeldByServer`, which lets `serverKeepRefusedAt` (an answer of `kept: false`, backend V26)
override them — never read the outcome on its own.

### Re-minting an attachment id is a move inside one transaction, and only once (issue P-06)

The id is the `attachments` primary key, so `remintTakenAttachment` adds the row under the new id
and deletes the old one in the same `rw` transaction that rewrites the round's reference — split
them and a crash leaves an answer naming an id no row holds, which the server then treats as a
reference that never resolves. Re-mint only while `canStillCarryNewReference` (a draft, or a
completion not yet sent); otherwise park. Match the refusal by `ApiError.code ===
'ATTACHMENT_ID_TAKEN'`, never by status alone: a plain `409` means the field is full and must stay
retryable.

### The sync tick reads by status, and reads the whole table once (issue P-08)

The queue and the pending badge read `getLogSheetsByStatus('submitted')`, the progress lane
`getLogSheetsByStatus('draft')`. A new per-tick reader should do the same rather than call
`getAllLogSheets()`. The one full read of a pass is the purge's, after the submit, and it hands its
survivors on (`purgeLocalLogSheets` → `reportUndeliveredBacklogIfChanged(…, sheets)`); never pass a
purge rows read *before* awaited work, or it can delete a round that changed meanwhile.

### A time compared with a server time is `serverNow()`; a time compared with a device stamp is `Date.now()` (roadmap §7)

`dueAt`, a token's `expiresAt` and `lastBootstrapAt` are the server's; `syncedAt`, `submittedAt` as a
retention anchor, `locallyEditedAt` and an entry's `createdAt`/`updatedAt` are this device's. Every
deadline helper in `utils/logSheetStatus.ts` (and `isUndeliveredRound`, `canContinueReopenedLogSheet`,
`isSessionValid`) now **defaults** to `serverNow()`, so a caller passing `Date.now()` explicitly
silently goes back to the old behaviour — pass nothing, or convert (`serverNow(deviceNow)`), as the
purge does for its guards while its retention ages stay on the device clock. Do **not** move the
entry timestamps: the server echoes them back as the base it compares against, and a corrected value
would make it refuse the clear that `locallyEditedAt` exists to protect. And `serverClock.ts` must
not import the database: the deadline helpers read it, the database module reads those, and the
cycle is why persistence is injected from `serverClockStore.ts`.

### A wipe order is looked for before anything routes on the challenge, and before any key is thrown away (backend V28)

`prepareProof` checks `wipeOrderOf(challenge)` **before** `routeFromChallenge`: with enrolment off the
server answers `{enforced: false, wipe: true}`, and routing first takes the plain-login branch past
the order. `startEnrollment` (on `DEVICE_REVOKED`) and `restartEnrollment` call `checkWipe` **before**
`discardIdentity`, because a discarded key can never be told. The deletion runs only in
`resumeDeviceWipe`, before `openDatabase()` — never from inside the running app, where a live query or
a sync tick would reopen the database between the deletion and the reload. One order is carried out
once: a repeat of an order the marker says is `confirming` only retries the confirmation, since the
tablet may hold new work by then.

### The offline-session lock never interrupts the asset form, and a re-run effect is not a navigation (backend V28)

`useOfflineSessionGuard` decides its trigger from the path actually changing (`lastPathRef`), not from
its effect re-running: if `signOut`'s identity ever changes, the effect re-runs with the same path,
and treating that as a navigation would lock a form mid-entry. `timer` and `visible` never interrupt
`/logsheets/:localId`; `start` and `route` may, because nothing typed exists yet or the form was left.
The verdict uses `rawServerNow()` — **without** the floor, which would hide exactly the clock set back
that the `clock` reason exists for.

### A reason for an app-initiated sign-out lives in the store, and a late 401 must not overwrite it (backend V28)

Two navigations land on `/login` when the app signs someone out: `signOut`'s own
`navigate('/login', { state })` and `ProtectedRoute`'s `<Navigate to="/login" state={{ from }} />`,
which fires the moment the session is cleared and **replaces** the router state. A reason carried
only in router state therefore vanishes on some runs — found live: the «device revoked» notice
disappeared when the sign-out followed a navigation away from a form. So `signOut` sets
`store.signOutNotice` **before** clearing anything, and the login page reads the store first, like
`sessionEnded`. Second half of the same race: while `signOut` is clearing the session, a request
already in flight finds it gone (`sessionSilentlyExpired`) or answers 401 and raises the generic
`sessionEnded` — found live as the offline lock's notice replaced by «نشست شما به پایان رسیده است».
The login page clears `sessionEnded` when it shows a specific reason, and the unauthorized handler
does nothing once the store holds no session. Keep both.

### A check that may fire from several triggers claims its in-flight flag before its first await

`useDeviceStatusWatch` reads its throttle from IndexedDB; set `inFlight` after that `await` and a
reconnection plus a return to the foreground both read «due» and both ask the server — found live as
two challenges a few milliseconds apart. Claim first, then read. The same applies to any hook whose
triggers can coincide.

### The device-status watch acts on a plain revoke only while enrolment is enforced (backend V28)

`checkDeviceStatus` answers `revoked` only for `{enforced: true, deviceStatus: 'REVOKED'}`. With
enrolment off the server says nothing about the device — a revoke then stops no login, so signing out
would only send the operator back in — and a wipe order is the one thing it answers regardless. Its
30-minute interval (`DEVICE_STATUS_CHECK_INTERVAL_MS`) is promised by the panel in Persian
(«حداکثر نیم ساعت», backend `FaMessages.WIPE_TAKES_EFFECT` and `device-revoke.html`): change one and
change the other.

### Nothing sensitive in a URL — nginx writes the whole URL into both of its logs

The access log's `uri` and the error log's `request: "…"` carry the path **and the query string**,
verified with a real container; headers and bodies are never logged. The logs outlive the request
by months (rotation, Filebeat, backups) and are readable by people the app's access rules do not
cover. So a token, the enrolment code, or a name or personnel code a user typed must travel in a
header or a `POST` body, never in `?…`. A server-side search added later is the likely way to break
this. `docker/DEPLOY.md` §7a «Nothing sensitive in a URL».

### The error log's level is set in the template, not in `nginx.conf`

`nginx.conf` is copied into the image and is not rendered with the environment, so a `${PWA_…}`
there would be passed to nginx literally. `PWA_ERROR_LOG_LEVEL` therefore drives a second
`error_log` at http level in `templates/default.conf.template`; the `notice` line in `nginx.conf`
stays for the process's own start/reload/shutdown messages. `05-pwa-logs.sh` refuses `debug` — the
image runs the non-debug `nginx` binary, which accepts it and logs nothing more — and any unknown
value, before nginx starts.

### The container's nginx runs as uid 101 — ports, redirects and the key follow from it

`docker/Dockerfile` declares `USER 101:101`, so nginx has no root master process (CIS Docker
Benchmark 4.1). Three things change with it, and each one fails quietly if missed:

- **It listens on 8080/8443 inside the container**, because a non-root process cannot bind below
  1024; `docker-compose.yml` publishes them as the host's 80/443. A compose file older than the
  image still publishes the container's 80/443, where nothing listens: the container reports
  healthy and the host port refuses connections. Ship the two together.
- **`absolute_redirect off` in `nginx.conf`.** Redirects nginx makes itself — the trailing slash
  on a directory — would otherwise name the port it listens on (`https://host:8443/assets/`), not
  the 443 the client used. Measured with it: `Location: /assets/`.
- **`ssl/key.pem` must be readable by uid 101.** A key left `root:root 0600` stops nginx at start
  with `[emerg] cannot load certificate key … Permission denied`. The fix is `chown 101:101`; the
  key is in the workers' memory under any setup, so nothing is given away.

The tmpfs mounts are owned by 101 through their `uid=`/`gid=` options, and the Dockerfile chowns
the same two directories so a plain `docker run` works too. `apk upgrade` in the build cannot swap
nginx.org's nginx for Alpine's own package only because the official image pins nginx and its
modules in `/etc/apk/world`; the build compares `nginx -v` before and after as well (backend
AGENTS.md #207). The host-install configs in `docs/deployment.md` keep 80/443 and a root master —
that difference is deliberate, not drift.

### Lint
`eslint.config.js` is flat config (ESLint 9); the `lint` script no longer passes `--ext`, which
flat config rejects. The gate was previously failing to start at all, so it contributed nothing.

Three findings are silenced with a targeted `eslint-disable-next-line` and a written reason
rather than by weakening a rule — and note the placement trap: the directive must sit on the line
*immediately* before the reported line, so put the explanation above it, not after it on
continuation lines. The three are two `exhaustive-deps` cases where following the rule would
change behaviour (re-fetching field definitions mid-edit; dropping the deps that make the inbox
callback new on reconnect) and one reserved empty interface in the store.

- **"The live copy wins" is only true when the live copy still has the work — ownership comes back, values do not.** A tablet holds one row per server sheet, so reassigning a sheet away clears that row (`reset-draft`) after archiving the operator's readings into `logSheetUserArchives`. `loadLogSheetsForSessionUser` decided whether to show the archive by asking `resolveLocalWorkOwner(liveRow) === userId` — ownership alone. When a supervisor assigned the sheet **back**, the operator owned the emptied row again, the archive was skipped as stale, and their readings became unreachable: still on disk, rendered nowhere, with one blank card in their list. Reproduced end to end before fixing. The condition now also requires `sheetHasLocalEntryData(liveRow)`, which is the distinction it always meant — a false revoke during sync leaves the values on the live row, a clear does not.<br><br>**Do not "improve" this into an automatic restore.** The archived entries carry `locallyEditedAt`, so copying them back would make them beat the server in the next merge and could bury whatever the other operator entered while they held the sheet — gotcha #87's failure by another route. The restore is **explicit**, per asset, with both versions in front of the operator: `restoreArchivedWork.ts`. Regression: `reassignRoundTrip.test.ts`, plus `liveReassignRoundTrip.test.ts` for the same sequence over real server bundles.

- **Restoring archived media means re-deriving the references from the device, never trusting the archive's own id list.** Attachment bytes live in `db.attachments`; `formData` holds only `{type:'attachment', ids:[…]}`. Clearing a reassigned sheet drops the ids and leaves every file — so the field renders empty while the files sit there, unreachable, and unlike a reading no amount of retyping brings a photograph back. `restoreArchivedWork.ts` therefore ignores what the archive says the ids were and writes exactly the rows the device holds for that (sheet, asset, field), minus `pendingDelete`, deduplicated. Three ways to get it wrong, each already covered by a test: **writing the archive's ids** leaves dangling references (broken slot, wrong counter) and hides a file another operator captured on the same tablet; **writing an empty `ids: []`** creates a key that means "nothing", which is gotcha #87's contamination exactly; **restoring the archived `createdAt`/`updatedAt`** tells the server the device is working from a base version it no longer holds, and `wouldBlankUnseenAnswer` then does the wrong thing. Stamp `locallyEditedAt` at restore time, keep the live row's `(createdAt, updatedAt)`, and never touch a blob — `restoreRoundTrip.test.ts` asserts the attachment table is unchanged byte for byte.

- **"Does the live row hold work?" is the wrong question once work can be restored one asset at a time — ask it per asset.** `loadLogSheetsForSessionUser` hides an archive when the live row this user owns already holds the work (gotcha above). That is a *sheet-level* test, and it was right until the explicit restore shipped: restoring one of two archived assets makes `sheetHasLocalEntryData(liveRow)` true, so the archived card disappeared — and with it the button for the second asset, which was left on disk and reachable from nowhere. The original bug, reintroduced one restore later. The condition now also asks `archiveHoldsWorkTheLiveRowLacks(archived, liveRow)`: is there an answered asset in the archive that the live row has nothing for? A **complete** restore still drops the card, which is the counterweight and is tested — keeping it would show the operator a permanent duplicate of what is already in front of them.<br><br>Worth noting how this was found: the unit test *"keeps the archive reachable after a partial restore"* passed, because `buildRestorePlan` did keep offering the asset. The plan was fine; the card that hosts the button was gone. **A green plan-level test says nothing about whether the operator can reach it.** Reproduced in a browser against a real 47-asset sheet, on the second pass of a two-pass restore.

- **`FieldDataType` is the wire contract, not the set of types this app draws — keep it complete.** The union listed six types while real bundles carried ten: `image`, `audio`, `video` and `location` were missing, so the types asserted a media field was impossible while `AttachmentFieldInput` and `LocationFieldInput` were rendering them. It stayed harmless only because every media branch tests the value through a helper taking a `string` (`attachmentKindForDataType`, `isLocationDataType`); a `case 'image'` written against the union would have been rejected as unreachable, and a "dead branch" cleanup would have deleted working code. `FormFieldType` carries the same ten for the same reason — `toFormField` copies `dataType` straight into it, and `DynamicFormField`'s `default` branch is the correct handling for the ones it does not draw, because `DynamicClassForm` routes media and location fields elsewhere first. The server's `FieldDataTypes` is the source; its `FieldDataTypesTest` parses this union and fails if the two drift.

- **A recorder's `finished` promise resolves *inside* the manual stop, so a watcher on it re-enters the same handler in the same tick.** `AttachmentFieldInput` routes all three endings — the operator, the duration cap, the byte cap — through one stop handler, which is right. But a manual stop calls `recorder.stop()`, which resolves `finished`, which fires the effect watching it **before** `setRecorder(null)` has run the cleanup that sets `cancelled`; the handler's own `if (!recorder) return` then reads the non-null recorder its closure captured, and `stop()` on an already-finished recorder hands back the same blob. One tap on «پایان ضبط» wrote **two identical rows** — measured in a browser: two 5757-byte rows and a counter of 2 / 1 against a ceiling of 1. Video behaved the same. The guard is `createCaptureGuard()`, a closure held in a ref: React state cannot see a second call in the same tick, which is exactly when this one arrives.

- **A media field's id list must be answered from the device, never subtracted from or appended to the `ids` this render closed over.** **And never drop an id only because this device has no row for it** (issue S-41): the file is on another tablet, in the panel, or was purged here with a delivered round, and dropping it removed the photograph from the answer at the next save. Only a deletion made here removes one. Two writes in one tick both read the same stale list, so the second overwrites the first and one row ends up named by nothing. That row is then **invisible and countable at once**: the item list is built from the reference, while the ceiling is counted from `getAttachmentsForEntry`. A one-clip field therefore read as full with nothing on screen to delete — the operator could not record, could not delete, and had no way out. `fieldReferenceFor(deviceRows, currentIds)` is the one answer, used by capture *and* delete, and it **adopts** an unreferenced row rather than dropping it: that adoption is the only route by which a tablet already carrying an orphan is freed, and it happens the moment the field is opened. Regression: `attachmentCapture.test.ts`.

- **A `409` from the delete queue means "not this one, not yet" — skip it, never stop the pass.** The server freezes an approved round's attachments: `DELETE /api/attachments/{id}` answers `409` until somebody withdraws the approval. `drainPendingDeletes` treated everything except `404` and offline as *"leave it queued and stop"*, so one frozen sheet would have held up every unrelated deletion on the device — the wedge gotcha #109 fixed for a different cause. The row still stays queued, because the deletion is still wanted and becomes possible the moment the approval is withdrawn; what changed is that the pass continues past it.<br><br>Worth knowing the refusal is reachable at all: the drain already skips a sheet the device knows is delivered (that branch keeps the server's copy). But a round completed and approved **on the web** while this tablet still holds it as a local draft goes down the server branch, and only learns better on the next bundle. Regression: `attachmentDelete.test.ts` § *keeps a frozen one queued but does not let it hold up the rest of the queue*, which is order-deterministic on purpose — with the ids the other way round a `break` would pass.

- **`npm audit` reports two moderate advisories against `react-router`, and neither is reachable from this app — check that before anyone "fixes" it into a breaking major.** Both are bounded by `>=6.0.0 <7.18.0`, and the remedy `npm audit fix --force` offers is `react-router-dom@7`, a breaking upgrade. Verified against the code rather than the version number:<br><br>**GHSA-337j-9hxr-rhxg** (arbitrary constructor injection via `deserializeErrors()`) is in the **SSR hydration** path. This app renders entirely in the browser — `App.tsx` mounts a plain `BrowserRouter`, and there is no `StaticRouter`, `createStaticHandler`, `renderToString` or `hydrateRoot` anywhere in `src`. The vulnerable function is never called.<br><br>**GHSA-wrjc-x8rr-h8h6** (open redirect via a backslash in `<Link>` / `useNavigate`) *would* be reachable in a client-only SPA, so it was checked target by target rather than dismissed. Every navigation destination is a hardcoded literal or a locally generated id: `postLoginPath()` returns the constant `'/'` (this is the same rule README states as "login never restores a previous user's deep link"), `Sidebar.handleNav` is only ever called with literals or a `path` from a hardcoded array, and the dynamic ones are `/logsheets/${localId}` where the id is a UUID this device minted. **Nothing routes a server- or user-supplied string into navigation.**<br><br>What would make either live: adding SSR, or introducing a `?redirect=`/`?next=` parameter, a deep link restored from storage, or any `navigate()` fed from an API response. If you add one of those, upgrade first. Until then the upgrade is hygiene — worth doing to keep `npm audit` quiet, not worth a rushed major.

- **nginx: an `add_header` in a location erases every inherited one, and `X-Forwarded-For` must be overwritten, not appended.** Both were found while building `docker/`, and both fail silently.
  - **Headers.** A location that sets its own `Cache-Control` (`/assets/`, `sw.js`, the manifest) drops the server-level security headers entirely. That is why `docker/nginx/snippets/security-headers.conf` is included in the server block **and** in every location that has an `add_header`. Adding a location with its own header and no include ships it without a CSP.
  - **Client address.** `$proxy_add_x_forwarded_for` keeps whatever the client sent and appends the real peer. The backend (`AuthApiController`, `RequestMdcFilter`, `WebSessionMetadataStore`, `IntegrationApiKeyFilter`) records the **first** entry, so any caller could choose the IP that sessions and the audit trail show. Measured: a client header `1.2.3.4` arrived at the backend as `1.2.3.4, 172.21.0.1`. nginx is the first hop here, so it sets `X-Forwarded-For $remote_addr`. The documented systemd and WinSW configs were fixed the same way.
  - **Certificates under `cap_drop: ALL`.** The container's root cannot read a key file it does not own (no `CAP_DAC_OVERRIDE`): a `key.pem` owned by uid 1000 with mode 600 stops nginx with `Permission denied`. Measured both ways. `docker/DEPLOY.md` §4 has the `chown root` step.
  - **`proxy_pass` with a URI inside an exact-match location rewrites the whole path.** Since 1.0.2 the sign-in endpoints have their own `location = /api/auth/login { … }` blocks (rate limit). In `location /api/ { proxy_pass UPSTREAM/api/; }` the URI part replaces the matched *prefix*, which happens to be the same path; in `location = /api/auth/login { proxy_pass UPSTREAM/api/; }` it replaces the *whole* matched path, and every sign-in would reach Spring as `POST /api/`. So the exact locations carry **no URI** (`proxy_pass ${PWA_BACKEND_UPSTREAM};`), and the shared proxy settings live in `snippets/api-proxy.conf` so the four blocks cannot drift. Verified: login, `/api/auth/challenge` and the enrolment call all reach their handlers through nginx.
  - **A rate-limit `429` must be JSON, or the app reports a dead network.** nginx's own error page is HTML; the client parses `{"message": …}` (`services/api/client.ts`). `error_page 429 @pwa_rate_limited` returns the backend's shape with a Persian sentence, `Retry-After` and the security headers.
  - **The log directory must be a bind mount, and logrotate wants names.** Two traps found while adding file logs in 1.0.3. (a) In the official image `/var/log/nginx/access.log` and `error.log` are **links to `/dev/stdout` / `/dev/stderr`**. A *named* volume mounted there is filled from the image on first use — links included — so it silently keeps logging to `docker logs` and never writes a file; only a host path (bind mount) replaces the links. `entrypoint.d/05-pwa-logs.sh` prints which of the two is happening on the first start-up line, and refuses an unwritable directory with a `FATAL` that names the `chown`. (b) `create 0640 101 101` in a logrotate file fails with `unknown group '101'`: logrotate resolves owner and group by **name**, and uid/gid 101 usually has no name on the host. `docker/logrotate/mfdcs-pwa` gives the mode alone; logrotate then copies the owner of the file it rotated (nginx's 101). Also: a permission test that re-chowns a directory **while a container still holds the volume** proves nothing — the old volume survives `docker volume rm`, and files created earlier stay writable.
  - **busybox `command -v` remembers a command you have just deleted.** In the image's build step `apk del apk-tools` removed `/sbin/apk`, and `command -v apk` in the same `sh -c` still answered `/sbin/apk`, failing the check meant to prove it was gone. Test the file (`[ ! -e /sbin/apk ]`). And never write a check as `! command …` under `set -e`: a negated command never stops the script, so the check cannot fail.

- **`main.tsx` interpolates into `innerHTML`, and it is safe only because of where the string comes from.** The database-version-mismatch screen is deliberately plain DOM — the database the app is built on is unavailable, so the failure screen must not depend on React. It builds its markup with a template literal that includes `${error.message}`. That message is constructed by this app inside `DatabaseVersionMismatchError`, never fetched, so there is nothing to escape today. It is listed here because the sink is real: the moment that screen shows text that came from the server, an API response, or a filename an operator chose, it becomes an XSS hole in the one code path that runs before any of the app's own defences.

- **A browser API is not a WebView API — Web NFC is the one that bites.** `window.NDEFReader` is a
  Chrome feature. Android's WebView does not implement it, so the moment the PWA was packaged with
  Capacitor, tag scanning did not break: it *vanished*. `isNFCSupported()` answered false, the app
  offered manual entry, and every reading came in through the fault-report path as though every
  tag in the plant had failed. There is no error, no console warning, and nothing in the APK build
  that hints at it. `services/nfc/nativeNfc.ts` + `NfcPlugin.java` put `NfcAdapter` behind the same
  door; `isNFCSupported()` now asks the plugin first. Anything else the app reaches for should be
  checked the same way before it is assumed to work inside the APK.

- **The native NFC plugin must send what *Web NFC* would have sent, not what is on the tag.** The
  shared decoder builds several candidate decodings and returns `pickLongest`. Hand it a raw NDEF
  text payload and the raw UTF-8 read (`\u0002enASSET-42`, 12 chars) beats the correct one
  (`ASSET-42`, 8) — so the language header rides into the asset id, matches nothing, and the
  operator sees a tag that "does not scan". Web NFC strips a text record's status byte and language
  code, and expands a URI record's prefix byte, before the page ever sees them; the Java side does
  exactly those two things and nothing more. Everything past that is heuristics learned from tags
  here and stays in `decodeRecordData` — two decoders would drift and a tag would read differently
  in Chrome than in the app. `nativeNfc.test.ts` pins the contract *and* the failure mode.

- **`display-mode: standalone` is false inside the packaged app.** A Capacitor WebView applies no
  manifest and has no browser chrome to hide, so every "is this an installed PWA" check comes back
  false — and `InstallPwaPrompt` told operators who had installed the APK a minute earlier to go
  and install the app. The test for "packaged app" is `isNativeApp()` in
  `services/device/nativeApp.ts`, which reads the `window.Capacitor` global rather than importing
  `@capacitor/core` — so the packaged app costs the browser build ~1.5 KiB in the app chunk and
  nothing else: every vendor chunk, font, icon and `manifest.webmanifest` builds byte-identical to
  the build before the APK existed, so no PWA install criterion moved. Do not upgrade that into
  "`dist/` is unchanged": the app chunk *does* change, `index.html` and `sw.js` follow its content
  hash, and `dist/` still has to be redeployed alongside every APK (see `docs/apk.md` §9, §10).

- **A permission missing from `AndroidManifest.xml` is denied with no prompt and no error.**
  Capacitor's `BridgeWebChromeClient` maps a `getUserMedia` request onto the matching Android
  permission and asks at the moment of use — but only if the app declared it. Undeclared, the
  request is refused outright: the page's promise rejects, and to the operator the button simply
  does nothing. That was the entire cause of camera and microphone being dead in the first APK.
  And the mirror trap: a `<uses-feature>` implied by a declared permission is **required** unless
  you write `android:required="false"`, which would keep the app off every tablet here that has no
  NFC or no rear camera.

- **An Android app ignores a CA the user installed — including one Chrome on the same tablet
  trusts.** Since API 24 an app trusts only the *system* store; a hand-installed CA lands in the
  *user* store. So the packaged app failed every request with `CertPathValidatorException` against
  the very nginx the browser was talking to happily, and the operator saw «ارتباط با سرور برقرار
  نشد» — indistinguishable from a dead network, and a long way to chase from that symptom. Fixed by
  `res/xml/network_security_config.xml` trusting `system` *and* `@raw/plant_ca`, with the CA copied
  from `certs/` by `npm run ca:apk` on every build (never committed — a stale second copy is the
  failure this prevents). Bundling it also removes the per-tablet CA install entirely.

  **The source path is hardcoded, not configured: `scripts/bundle-site-ca.mjs` always reads
  `certs/rootCA.crt` and always writes `res/raw/plant_ca.crt`.** To bundle a different CA (a
  different site, a re-issued root), overwrite `certs/rootCA.crt` in place — same filename, new
  content — then `npm run ca:apk` (or the full `build:apk`, which runs it first). There is no
  setting for a different source filename or a second CA; two CAs would need
  `network_security_config.xml` extended by hand. See `docs/apk.md` §5.

- **`setup:mkcert` on the wrong machine replaces the plant's CA with a stranger, and nothing
  fails.** mkcert keeps its CA per Windows user (`mkcert -CAROOT`), not per project.
  `setup-mkcert.ps1` runs `mkcert -install` first, and on a machine whose CAROOT is empty that
  creates a new CA without a word. It then copies that CA over `certs/rootCA.crt`, and the next
  `build:apk` bundles it: a green build of an app that trusts nothing nginx serves. The same
  applies to renewing nginx's certificate there. This is live here, not hypothetical: the
  development laptop's own mkcert CA is not the plant's CA that `certs/` holds. Building the APK
  needs only `certs/rootCA.crt`. Copy it from the CA machine and check its `-subject` before a
  build that reaches tablets. Never "fix" a missing `certs/` by running `setup:mkcert` on a build
  machine. Full rules in `docs/apk.md` §5 *"Which CA ends up in the APK"* and
  `docs/deployment.md` § Renewal.

- **A platform capability that is *downloaded on demand* is not a capability on an air-gapped
  device — and `BarcodeDetector` is the worst case of it, because every feature check says yes.**
  Scanning was built on `window.BarcodeDetector`. On Android that API is backed by a Google Play
  Services module fetched over the network; these handhelds have none, ever. The failure is
  silent and total: the constructor exists, `getSupportedFormats()` answers with a real list,
  `detect()` resolves without throwing, and returns an **empty array for every frame for ever**.
  Measured on the device: 434 frames, no errors, no reads, while the phone's own camera app read
  the same label instantly. Four increasingly careful defences were built and **none could ever
  fire** — a `typeof` check, an empty-format-list gate, a trial `detect()`, a failover on the
  first frame error, and finally a 2-second rescue that re-read the frame off a canvas (through
  the *same* dead module) and through `jsqr` (QR only). Each waited for a signal that never
  arrives. The fix was not a fifth check: the decoder is now `zxing-wasm` compiled into the app,
  and «offline» stopped being a condition scanning can fail under. **Do not reintroduce
  `BarcodeDetector` as a fast path.** It is reported on the device-check page, labelled «استفاده
  نمی‌شود», only so a tablet with this history can still be recognised. Background: `docs/roadmap.md`
  §12 and `docs/device-features.md`.

- **`wasm` must stay in `vite.config.ts`'s workbox `globPatterns`, and an oversized precache entry
  is dropped in silence.** The scanner's decoder is `zxing_reader.wasm` (925 KB). The glob list
  covered `js,css,html,ico,png,svg,woff,woff2,webmanifest` — no `wasm` — so without that one
  addition the service worker precaches every chunk, font and icon and leaves out the only file
  QR and barcode reading cannot run without: scanning works at the desk and dies the moment the
  tablet leaves Wi-Fi, which is where it spends its life. The check is that
  `zxing_reader-<hash>.wasm` appears in `dist/sw.js`'s precache manifest (34 entries → 35).
  `maximumFileSizeToCacheInBytes` is raised to 3 MiB for the same class of reason: workbox's
  default is 2 MiB, and a file over it is omitted with no error — 925 KB is comfortable today,
  but this is by far the largest asset here and a ZXing upgrade could cross that line with no
  symptom until a tablet is offline.

- **`locateFile` is called even when `wasmBinary` is supplied, so it proves nothing about whether
  a fetch happened.** Emscripten computes the path it *would* use while setting the module up and
  only later prefers the supplied bytes. Two consequences, in opposite directions: a `locateFile`
  that throws fails during setup even though no request was ever going to be made (so it cannot
  be used to assert offline safety), and seeing `locateFile` consulted is **not** evidence that
  anything was downloaded. The only way to tell is an address that would fail if it were fetched
  — `zxingDecode.test.ts` points it at `http://127.0.0.1:1/` and still decodes, which is what
  proves the decoder never reaches for jsDelivr. `zxing-wasm`'s own default `locateFile` is a
  jsDelivr URL baked in at *its* build time, so this is not a theoretical CDN: it is the shipped
  default, and the app overrides both `wasmBinary` and `locateFile` to be sure.

- **`registerPlugin()` must run before `super.onCreate`.** The bridge is built there and the plugin
  registry frozen. Registered after, `window.Capacitor.Plugins.Nfc` is undefined, `isNFCSupported()`
  answers false, and scanning disappears from the app with nothing logged anywhere — the same
  symptom as the WebView trap above, from a different cause.

- **The Capacitor template's `drawable-v24/ic_launcher_foreground.xml` beats any PNG you generate.**
  It is a vector, and `-v24` wins on API 24+, which is every device this app runs on. Generate
  launcher icons all day and the icon will not change until that file is deleted —
  `scripts/generate-apk-assets.mjs` deletes it, and that deletion is load-bearing, not tidying.

- **`.env.mobile` is gitignored, and a missing one used to build a working-looking, unreachable
  app.** Only `.env.mobile.example` is committed, so a fresh clone has no `VITE_SERVER_URL`;
  the packaged app falls back to `http://localhost:8081` (`services/settings/deliveryServerUrl.ts`;
  the browser follows its own origin and never reads it), and **the build succeeds**. The
  APK installs, opens, and fails every request with «ارتباط با سرور برقرار نشد» — the same words a
  dead network produces, traced back eventually to a file that was never on the build machine.
  `vite.config.ts` (`assertMobileServerUrl`) now exits non-zero on `vite build --mode mobile` when
  the value is absent **or not `https://`**. Cleartext is refused rather than warned about because
  it cannot work either way: the APK blocks it (`cleartextTrafficPermitted="false"`) and
  `getUserMedia` needs a secure context. `dev:mobile` and `preview:mobile` are deliberately not
  gated — they produce nothing that reaches a tablet. Do not soften this to a warning; the whole
  point is that the failure it replaces was silent until it reached the plant.

- **`android/local.properties` needs forward slashes.** It is a Java `.properties` file, where `\`
  starts an escape, so `sdk.dir=C:\Android\Sdk` fails with *"The filename, directory name, or
  volume label syntax is incorrect"* — which reads like a Gradle or PATH problem and is neither.
  Write `sdk.dir=C\:/Android/Sdk`. **This file is committed**, against the Capacitor template's own
  gitignore and against the usual convention, so that a fresh clone builds rather than failing on a
  file nobody knew to create; the working default and the other platforms' forms are in its
  comments. A machine needing a different path keeps the edit out of git with
  `git update-index --skip-worktree android/local.properties` — do not commit a personal SDK path,
  and do not "tidy" the file back into `.gitignore` without reading `docs/apk.md` §11, which states
  the trade and the condition for reversing it.

- **A build script that cannot fail is worse than no build script.** `build:apk` was once
  `cd android && gradlew.bat assembleDebug`. npm does not hand a script the shell you are typing
  in, so it printed `'gradlew.bat' is not recognized as an internal or external command` — **and
  exited 0**. `npm run build:apk` reported success, produced no APK, and anyone reading the tail of
  that output would have shipped a stale file to the tablets. It is now `scripts/build-apk.mjs`,
  which picks the wrapper from `process.platform` and exits with Gradle's own status. Note the
  Windows detail if you touch it: Node 20 refuses to spawn a `.bat` directly (CVE-2024-27980) and
  fails with a bare `EINVAL`, so the wrapper goes through `cmd.exe` — which is why the path is
  quoted and the task name is pattern-checked before it is spliced into a command line.

- **`npx cap add android` refuses whenever `android/` exists, even empty.** The guard is a bare
  `pathExists`. If the directory cannot be removed — a shell sitting inside it is enough on Windows
  — the escape hatch is that `cap add` is only `extractTemplate` (mkdir + untar, it never deletes)
  followed by `editProjectSettingsAndroid` and a normal `cap sync`. Calling those two directly from
  `@capacitor/cli/dist` produces a byte-for-byte identical platform without the guard. Do not
  hand-scaffold the directory instead; the template is the thing that must match the CLI version.

- **`debuggable false` renames every file under `res/`, and the CA looks like it vanished.** Setting
  `debuggable false` on the debug build type (which this project does — the debug key names the
  signing arrangement, not the audience; see `docs/apk.md` §3) switches on AGP's resource path
  shortening. `res/raw/plant_ca.crt` becomes `res/GT.crt`, `res/xml/network_security_config.xml`
  becomes `res/8G.xml`, and the APK sheds ~0.9 MB. **Nothing is broken** — `resources.arsc` maps
  `raw/plant_ca` to the new path and the compiled network config references it by resource id, so
  trust resolves at runtime exactly as before. It is here because the obvious verification,
  `unzip -l app-debug.apk | grep plant_ca`, now returns **nothing**, which reads as "the CA is
  missing from the APK" — the one failure this project spent an afternoon on (§5 of `docs/apk.md`),
  and the wrong answer to be handed while checking for it. Verify by size
  (`unzip -l … | awk '$1==1744'`) or through `aapt2 dump resources … | grep -A1 raw/plant_ca`.
  Hit exactly this way while confirming the hardening change, before anything shipped.

- **`debuggable` gates three things, and two of them are Capacitor's.** Turning it off closes the
  USB debugger, and — because `CapConfig` derives `isDebug` from `ApplicationInfo.FLAG_DEBUGGABLE`
  — also stops `chrome://inspect` seeing the WebView and silences Capacitor's logging. That is the
  intended trade for a tablet in a plant, but it means the way back for a device that genuinely
  needs inspecting is `android.webContentsDebuggingEnabled: true` in `capacitor.config.ts`, **not**
  re-enabling `debuggable`. The two are not equivalent: the first opens the WebView inspector and
  can reach no more than the page already could; the second additionally attaches a JDWP debugger
  to the process, where the session JWT and every unsynced reading live. Recipe and the rest of the
  comparison in `docs/apk.md` §3. Both are **baked into the APK** — `cap sync` compiles
  `capacitor.config.ts` into `assets/capacitor.config.json`, there is no runtime switch — so an
  inspectable build left on a tablet in service is an inspectable tablet, and the flag produces no
  symptom on a working device to remind anyone it is still on.

- **`npm error could not determine executable to run` from `npx cap sync android` means
  `node_modules` has drifted from the lockfile, not that Capacitor is broken.** `@capacitor/cli` is
  a real `package.json`/`package-lock.json` dependency, but on a machine where `node_modules` was
  never fully installed against the current lockfile — a fresh clone, an interrupted install, a
  dependency added without a follow-up install — the `cap` binary is simply absent and `npx` has
  nothing to resolve. `npm run build:apk` does not run `npm install` for it; it assumes the install
  already happened, the same as every other npm script here. The fix is a plain `npm install`, not
  a Capacitor reinstall or a `cap` version pin. See `docs/apk.md` §2.3.

- **Gradle's own daemon cannot start on JDK 25, and the error points at the wrong file.** This
  project's JDK note ("21 or 25, both verified") is about the JDK that *compiles this project's
  Java* — not the JDK that launches Gradle 8.14.3's daemon, which fails on 25 with `BUG!
  exception in phase 'semantic analysis' ... Unsupported class file major version 69`, reported
  against `android/settings.gradle` even though that file is not the cause. "69" is JDK 25's class
  file version; Gradle 8.14.3 does not run on it yet. If the machine's default `JAVA_HOME` points
  at JDK 25 (likely if it is the most recently installed one), point the build at a JDK 21 install
  instead — per-command (`$env:JAVA_HOME = "..."; npm run build:apk`) or permanently if APK builds
  are routine on that machine. See `docs/apk.md` §2.2.


### Form saves and delivery acknowledgements (review F-01/F-03/F-05)

Read/check/put must share one Dexie transaction; an edit-stamp comparison outside it cannot
stop an acknowledgement from putting an old answer over a new save. Dirty stamps must
advance even within the same millisecond. After uploading media, reload the entire final
payload because collision recovery can rewrite attachment ids. A parked upload is not a
delivered upload. Keep persisted `syncing` forms retryable with the original action id.


### Form unit and history follow-up (F-01/F-04/F-11)

The server mirrors subject to reporter: never restore a second observation-unit picker.
Intersect cached form links with caller scope before choosing the default filing unit; a
primary unit may not be linked. Start the draft explicitly before mounting media controls.
History read/check/put must join the same transactional discipline as local writes. Failed
form retention follows the same `deviceRetention` windows as rounds (unsynced switch / legacy
7-day window). Forms still have no `kept` receipt — the default switch-off is what keeps a
refused final on the tablet.


### Frozen form versions and reopened drafts (F-02/F-06)

Never repin a local form's schemaVersionId from a refreshed catalog. Backend V34 resolves it
to a server-owned snapshot. Missing ids on old drafts do not prove their answers match today's
definition. A DRAFT in history can be a supervisor reopen; clear the old local final action,
but never replace dirty/unsent work. Correction after validation refusal must be explicit and
must not auto-send the rejected payload. An ambiguous network error is not a validation refusal.


### Parent-cache upgrades and date-window clocks (2026-11-25)

An interrupted upgrade of an already-complete lookup cache must mark it incomplete until the
backfill finishes. Otherwise the unchanged list revision and renewed lease suppress the next
fetch and leave some children permanently without parentCode. Regression: lookups.test.ts.
Form date validation and persistence must receive one recordedAt; never recalculate it while
syncing. Even a millisecond difference can reject an inclusive boundary. Regression: formSync.test.ts.

### The bundled PDF viewer (backend V60, 2026-12-08)

`pdfjs-dist` is pinned (6.5.438) and its data files are **copied, not imported**:
`scripts/copy-pdfjs-assets.mjs` runs before every `dev` and `build` script (`predev`, `prebuild`,
`prebuild:mobile`; `build:apk` goes through `build:mobile`) and writes cmaps, standard fonts, ICC
profiles, the decoders' wasm and the licence into `public/vendor/pdfjs/` with a `VERSION.txt`
stamp. The folder is git-ignored, ESLint-ignored (`public/vendor/**`) and left out of the precache
(`globIgnores`): it is only needed while the document itself is being read from the server. A
build that skipped the copy still opens most PDFs and fails on CJK text or a JPEG 2000 scan, so
do not call `vite build` directly.

The worker is emitted as **`.js`, not `.mjs`** (`build.rollupOptions.output.assetFileNames`).
nginx 1.30's `mime.types` has no `mjs` entry, answers `application/octet-stream`, and a browser
refuses that for a module worker — the viewer then reports a load failure with nothing in the
server's error log. `loadPdfJs` is lazy and retryable: a failed first import is not cached, so
reconnecting and pressing the button again works without a reload.

Do not reintroduce `isEvalSupported`; 6.x removed it, and `tsc` rejects it. An HTTP error from
pdf.js is a `ResponseException` with `.status` (`pdfErrorStatus`), and it goes through
`apiClient.reportStatus` so a 401 in the viewer ends the session like any other call.

**Do not disable a server-only button on `serverReachable === false` alone.** Until 2026-12-12
nothing probed the server on an idle tablet, so the flag stayed false until some request succeeded.
Reference documents first disabled their buttons on it, and in a live test they stayed disabled with
the site server back up. They now disable only on `isOnline === false` (or a round with no server
id). On a merely unreachable server they show the note, still try, and let a success restore the
flag. `useServerReachabilityRecovery` now heals the flag within a minute (issue S-01), but a tap
that tries is still quicker than a button that waits for it.

### A sticky column must not be as wide as its scroll box (asset card history, 2026-12-08)

The asset card's history (`AssetCardPanel`) is one row per parameter with the name in a sticky
first column. That column used to be `nowrap`. On a phone a name such as «DE- Mechanical
Seal-TEMPERETURE» made it as wide as the whole box, and a sticky cell that wide covers every value
that scrolls under it. In the APK the history then looked like a list of names that would not
scroll sideways. The column is now capped (`maxWidth` 136 px), wraps long names
(`overflowWrap: anywhere`), and the values themselves stay `nowrap`. Keep that cap on any sticky
column you add.

### A picture is not handed to pdf.js (reference documents, backend V64, 2026-12-12)

Since backend V64 a reference document may be a JPG or PNG. pdf.js refuses one as «فایل این سند
خراب است یا PDF نیست», which is what an app built before V64 shows for a picture — the server only
adds `mimeType` to the listing; it cannot stop an old build from choosing the wrong viewer.
`ReferenceDocumentList` picks the viewer from `documentMimeType(document.mimeType)`, which takes
only `image/jpeg` and `image/png` as pictures and everything else, absent included, as a PDF.
Do not widen that set to whatever starts with `image/`: the server refuses SVG because it can carry
script, and the device must not be the place that rule is undone. `ImageViewerDialog` downloads
through `apiClient.fetchBlob`, never `<img src={url}>`: the endpoint needs the bearer header.

### A read-only text is anchored to a field; it never reorders the form (backend V62–V63, 2026-12-12)

`formLayoutSlots` must keep `fields` in their own order and only *insert* the layout's texts, each
before the next field the layout names that is present. Do not go back to walking the layout and
appending what it did not name: a class layout names only class fields, so an asset's own parameters
were pushed to the end of its form as soon as the class had one text. The panel's `FormLayout.rows`
applies the same rule, and the two must stay identical or the panel and the tablet show a form in
different orders. Regression: `formLayout.test.ts`.

### Only a request may say the server is down; the recovery probe may only say it is back (issue S-01)

`useServerReachabilityRecovery` asks `/api/health` while the network is up and `serverReachable`
is false, and writes `true` through `attemptReachabilityRecovery` only if the flag is **still**
false when the answer lands. Never let it write `false`: a slow or timed-out probe would then mark
a working server as down, and every gated button and the inbox pull would stop for nothing. Never
write `true` over a `null`: `useOnlineStatus` sets `null` on an online/offline event to mean «not
known yet», and the next real request answers that. It does not run while the page is hidden.
Regression: `useServerReachabilityRecovery.test.ts`.

### A `useWatch` that a check reads must not be switched off by an unrelated condition (issue S-04)

`useWatch({ control, disabled })` with `disabled` true does not return nothing — it returns the
values the form **opened** with, and keeps returning them. `SignatureFieldWithVerdict` copied
`disabled: readOnly || !fields.some(f => f.validation?.lookupFilterByParent)` from the lookup parent
filter, so on any form without such a filter the signature fingerprint was taken over the opening
values: a valid signature read as «changed after signing» once the filing was final, and a real
change after signing was never flagged. Disable a watch only for the condition of the reader that
owns it (here `readOnly`). Regression: `components/forms/signatureWatch.test.ts` and
`utils/signatureVerdict.test.ts`.

### Never word a filing or a round as «sent» before the server holds it (issue S-05)

A read-only page is read-only for two different reasons: the server has it, or a final submit is
waiting on this device. Word the notice from `syncStatus` (`formReadOnlyNotice`), never from
`status === 'submitted'` alone; an operator who reads «ارسال شده» signs out or hands the tablet on.

### Every delete of operator work has a condition, and is listed in `docs/sync.md` (backend roadmap §62)

Do not add a convenience delete of a round, a filing or an attachment by id. Three such functions
existed with no caller (`deleteLogSheet`, `deleteFormSubmission`, `deleteAttachmentsForLogSheet`)
and were removed, because the next screen to want a «حذف» would have deleted the only copy of
undelivered work through them (issue S-02). A new deletion goes through the purge rules, or names
its server-confirmed condition, and gets a row in *Who may delete operator work* (`docs/sync.md`).

### The per-asset override merge must follow the server's key list (rate of change, 2026-12-13)

`overrideValidation` in `utils/sheetFieldDefinitions.ts` copies an asset's own thresholds over the
class's, key by key. The server reads the same delta through `AssetFieldResolver.PER_ASSET_KEYS`,
and `rateOfChange` joined that list in backend V41 without reaching this function: an asset's own
rate limit was judged by the server and never seen by the tablet, whose info mark printed the class's
limit on exactly the asset the administrator had singled out. A key added to the server's list is
added here in the same change, with a case in `sheetFieldDefinitions.test.ts` (backend AGENTS.md #285).

### A history cursor over two lists starts after the newer of their last records (asset card, 2026-12-13)

The card carries the newest N rounds and the newest N form filings. Those are not the newest 2N of
the merged order: when the rounds are recent and the filings old, rounds older than the card's last
round but newer than its last filing exist and are not on the card. `historyStart(card, 'ALL')`
therefore continues after the **newer** of the two last records, and `appendOccasions` drops by
kind and id whatever the page repeats. At one instant a round comes before a filing, so a tie picks
the round. Keep the order in one place (`compareOccasions`), equal to the server's
`AssetCardService.Occasion.NEWEST_FIRST`.

### Back closes the top MUI overlay with Escape, and the APK asks the page (2026-12-17)

`@capacitor/app` is not installed, so before `MainActivity` registered its own
`OnBackPressedCallback` every press of Android's back button finished the activity. The callback
asks `window.__mfdcsHandleBack()` and leaves the app on anything but `"handled"`. Keep that
default: a page that has not loaded must never leave the button dead.

Overlays are closed by dispatching Escape on the last open `.MuiModal-root` that is neither
`MuiModal-hidden` nor `aria-hidden`, never by calling a component's setter. That way a dialog that
withholds `onClose` while saving, or sets `disableEscapeKeyDown`, keeps its own rule. A new overlay
that is not an MUI `Modal` is invisible to back.

An asset form's «unsaved» is `utils/unsavedAnswers.ts`, a comparison with the stored answers, not
`formState.isDirty`. Controllers that register their own defaults after `reset()` make `isDirty`
true on a form nobody touched, which was measured live: every untouched asset form asked before
closing. In the browser the guard entry copies React Router's state (`idx` included), so a pop
onto it is a same-location move the router ignores. Hold `useNavigate` in a ref: it changes on
every route, and an effect depending on it would rebuild `BackHistoryGuard` and lose count of its
own pending pops. Rules: [docs/apk.md §9a](docs/apk.md#9a-the-back-button).

### An approved form's number is looked up online only, and nothing of it is stored (backend V74, 2026-12-19)

`FormVerifyPage` writes nothing to IndexedDB and has no offline fallback, on purpose: «is this
permit valid now» has no cached answer, because a supervisor may have revoked it a minute ago. Do
not add the lookup to the sync queue or keep its result past the page. «ثبت» is offered by
`canRecordUse` only for a `VALID` answer with the filing id the server returns only then, while
`canReachServer`, and for five minutes after the answer *arrived on this device* — measured on the
device clock against its own arrival time, never against the server's `checkedAt`, which a wrong
tablet clock would distort. The server re-judges the filing when the use arrives.

One press of «ثبت» keeps one `clientActionId` across its retries (a lost answer retried is one
use); changing the action or the note starts a new one. `ScanFieldAdornment.onValue` now receives
the reader as a second argument; existing callers pass `value => f.onChange(value)` so the extra
argument never reaches a react-hook-form handler. Like `FormFillPage`, the page hands
`lastScannedTag` to `offerTagToField`, or an NFC read by the scan button would never reach it.

A form's `approvalPolicy` and a filing's `approvalPolicy` / `verificationNumber` are additive
properties on existing Dexie rows (`formDefinitions`, `formSubmissions`), not indexed, so no
schema version was added; a row pulled before V74 simply lacks them and reads as `OPTIONAL`.

### A stage's values and photographs live in page state only (backend V75, 2026-12-19)

A stage is recorded online, so `FormVerifyPage` keeps what is being entered in React state and a
photograph is uploaded the moment it is taken (`StageFieldInput` → `uploadStageFile`, id minted on
the device so a retried upload is one row); the thumbnail is an object URL of the compressed blob.
Do not move either into Dexie or the media queue: an unsent stage has no meaning once the
connection is gone, and the server removes an unclaimed photograph with its nightly sweep.

Two rules decide what survives. A **fresh lookup of the same filing that still offers the stage
being entered keeps the draft** (`sameFilingStillOffers`): filling a stage with photographs can
outlast the five-minute freshness, and the server lets a use claim photographs from any of the
person's own lookups of that filing within half an hour. Anything else — another filing, a stage no
longer offered — starts the stage afresh. After a use is recorded the next stages come from the
**server's answer** (`UseResult.stages`), never from a client-side replay of `once` / `requires`:
the tablet sees only the latest twenty uses and cannot judge them. A date-and-time value is sent as
`DateTimeFieldInput` stores it (`{type:'datetime', epochMs}`); `DateTimeFieldInput` adds its own
asterisk to a required label, so `StageFieldInput` passes it the plain label (a double «* *» was
found in the live check).

The richer stage types (2026-12-20) keep the same rule: a reference-list or asset search goes to
the server through the lookup (`searchStageListItems` / `searchStageAssets`) and its rows live in
component state only — never `lookupStore` or the offline asset directory, whose leases and
revisions belong to rounds and forms. A signature, video or sound is uploaded when it is made, like
a photograph. `stageValuesPayload` sends codes and `{assetId}` and never a label: the server takes
the label from its list and register and refuses a choice that is not active now, so a label typed
or kept on the device could only ever be wrong.

### Where a form is filed (backend V76, 2026-12-20)

`formFilingGate(form, online)` is the one place that decides whether the tablet may start a filing
and press «ارسال نهایی». `tabletFiling: false` («فقط پنل») hides «فرم جدید» but keeps the form in the
catalogue: removing it would make a draft already on the device unopenable. `onlineOnly` (every
form with a lookup) disables both offline. The start is judged once when the page opens — a
connection that drops mid-fill must not lock the draft being typed — and the final submit is judged
again in the confirm handler, so a dialog left open while the connection dropped queues nothing.
The server is still the boundary: a refused new filing comes back `VALIDATION_ERROR` and stays on
the device as failed, never deleted.

### The two ways to say work was left travel differently (backend V79, 2026-12-24)

«نتوانستم انجام دهم» is a lane of its own (`excuseSync.ts`); «پایان ناتمام با دلیل» travels inside the submission. Never
send the second through the first: a completion that arrives without its reason reads as an ordinary finished round.
A pending reason is work: every new purge, wipe or «is there anything unsent» rule asks `holdsUndeliveredWork`, not
`holdsUndeliveredReadings`. See `docs/sync.md`.

### The final submit reads the questions card, not the stored answers (backend V79, 2026-12-24)

`SheetQuestionsCard` keeps typed answers in its own form until «ذخیره پرسش‌ها». A completion that read the stored round
refused a question the operator was looking at the answer of, and without the refusal it would have sent the older answers.

### A request with no answer may have been carried out (2026-12-24)

Keep its id and send it with the next one (`unansweredDraftIds`). Without it, one dropped connection during a draft save made
the operator's own next save a conflict with themself.

### A queued completion belongs to the submit queue alone (issue S-24, 2026-12-26)

Every path that writes a round from a server answer checks `isQueuedCompletion` **inside its transaction**, on the row as it is
then. The merge after the bundle did not, and it gave a finished, unsent round to the new assignee: nobody's queue sent it any
more. Ownership of outbound work is `ownerUserId` only, never the assignee the server names now.

### A status has one meaning, and a new lane does not get its own list (issues S-25, SA-04, 2026-12-26)

Ask `failureClassifier.ts`. A `catch` that names a few statuses and lets the rest fall through turns a refusal into a silent retry
every thirty seconds. Decide in every lane what `forbidden`, `missing` and `conflict` do, and test one of them.

### One item never ends the pass for the others (issue S-31, 2026-12-26)

Leave the loop only when `stopsThePass(err)` says so. A 500 may belong to one form alone and repeat for ever: a `break` there
kept every later form on the tablet, with nothing on the screen. Test each lane with a bad item **followed by a good one**.

Stopping has its own trap (issue S-33). A lane that ends at a 503 or 504 and always starts from the same end meets the same bad item
first on every pass. Whoever stops must also change the order: files go by `failedUploads`, fewest first. It is a count, because
the tablet's clock may be wrong. And a 503 for a file says the file store is down, not the server: only the filing that needs the file waits.
**Status 0 is two things** (issue S-35): no link, or our own time limit, which one large body can meet every time. Ask `isClientTimeout`.

### A form that is hidden still holds what was typed (issue S-32, 2026-12-27)

`display: none` kept the operator's password in the login form behind the one-time code, and «بازگشت» showed it to the next person on
a shared tablet. Clear a secret when the step that needed it is over. The device enrolment card keeps the password on purpose: the
form stays on the screen in front of whoever typed it.

### A new kind of local work is added to `localWork.ts` (issue SA-01, 2026-12-26)

The queue may be right and the header still say «همگام‌سازی شد». The list there also carries the permission, so work that waits
for one the user has lost is shown as blocked and not as nothing. Ask as well whether the two purges
(`holdsUndeliveredWork`, `dataAgeCeiling.ts`) and the pre-wipe inventory know it: `localWorkProtection.test.ts` asks all of
them, and fails until the new kind has a sample there. A new Dexie store fails it too, until it says whether it can hold work.

### A rule the server applies too has shared cases (backend issue A-05, 2026-12-26)

What a number is, severity and state gates, entry limits, date windows and the ids a file answer names are written here and in
the backend. `utils/field-rule-vectors.json` is the backend's file, copied; `fieldRuleVectors.test.ts` runs it here and
`FieldRuleVectorsTest` there, which also fails when the copies differ. Change the cases in both, then the code. Read a number
with `decimalNumber`, never with `Number()`: that one also accepts `0x10`, which the server refuses at sync.

### A countdown does not use the clock (2026-12-26)

The tablet's clock may be hours wrong, and may be set while the operator reads a page. The one-time code's countdown takes seconds
from the server and counts on `performance.now()`. The same goes for any other «N seconds left». And `serverNow()` can stand still:
a tablet behind its last contact (`clockBehindMs`) gives the same time again and again, so never use it to tell two moments apart.

### A server answer about one user is stored with that user (2026-12-27)

`settings` is one row for the whole tablet. `tabletVisibility` depends on the user's role, so it carries `userId`, and
`tabletVisibility()` ignores it for anybody else. Any later setting the server decides per user needs the same, or the next
operator of a shared tablet inherits it. Read it through `useTabletVisibility`, never from the settings row.

### A refused write is thrown, not returned (2026-12-31)

`saveLocalFormDraft` used to return the stored row when it wrote nothing, and the page said «ذخیره شد» over answers that were about to be deleted. A write that did not happen throws
(`FormSaveRefusedError`), and the page keeps what was typed.

### A new row from the server must say it is delivered (2026-12-31)

An absent status reads as «not sent». A draft pulled from another tablet had no `draftSyncStatus` and was counted as unsent work for good (S-53). The same holds for a copy: when work is delivered from
one row, settle its marks in the archive too (S-54). After any change here, look at `unsentByOwner()`: it feeds the sign-out question, the sign-in page, the panel and the age ceiling.

### An id from the server is not a name for ever (2026-12-31)

After a restored backup the server gives the same ids to other records. Compare a filing by its `serverId` **and** its `localId` (`isSameFiling`), and never delete local work because the server does not
know an id.

### An empty asset may have been read (2026-12-31)

`entry.rejection` says a supervisor rejected its reading (backend V87). It is the server's, like `assetCard`: thread it through `mapServerEntryToLocal` from the server's entry only, never keep the
local one, never send it. Show it through `rejectedReading`, which is null once something is recorded here.

### A field that waits for another answer is judged in `fieldDependencies.ts` only (backend roadmap §84, 2026-12-31)

Required checks, bands, counts («۲ از ۳»), calculated previews, the signature's fingerprint and the photographs of a field all ask
it which fields are asked. The rule has a twin on the server and shared cases in `field-rule-vectors.json`. The typed answer of a
field that is hidden stays in the open editor and is dropped at the save, never before: a slip must cost nothing. The client says
it knows the rule with `conditional-v1` in `X-Client-Features`; an older app is refused such work before it starts.

### A press on a button is one request, whatever the network does (backend V89, 2026-12-31)

`pressOnce` mints the id once and keeps it until the server answers. After a press with no answer it **reads the record first**,
because the earlier press may have arrived. A test that loses «the next call» therefore loses the read, not the press: name the
path of the POST. Only the id is stored, before the POST (`pendingPresses.ts`): in memory it was lost with a restart and the next press made a
second work order (issue S-56). Nothing is queued: a request that leaves on the next shift surprises both sides.

### «Synced» is a fact about one life of the server (backend V91, 2027-01-02)

After a restored backup the server may hold none of what it confirmed, and its next inbox would replace the last copy. Any new kind of delivered work must be added to
`restoredServer.ts`, or listed in `docs/sync.md` as something that does not come back (issue S-61). A clean-up that empties or deletes delivered rows must ask «still
delivered?» **inside the write**, not in the read before it (issue S-62).

### A test that drives the panel follows its markup and its addresses

`liveSyncScenarios.test.ts` posts the panel's own forms. The attributes of a button may change their order and an endpoint may be
split, so read the button's tag and then its attributes, and check that the POST was accepted.
