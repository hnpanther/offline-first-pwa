# Open issues — review of 2026-11-16

**Latest review.** [V91 follow-up review of 2027-01-02](#v91-follow-up-review-of-2027-01-02)
held 12 findings across the backend (R-85 to R-91) and PWA (S-63 to S-67), all fixed the same day (backend V92).

**Prior rollout review.** [V89 review for the first tablet rollout](#v89-review-for-the-first-tablet-rollout)
covers S-55 to S-62 and R-73 to R-84, including the 20-record offline workload.

**Previous review.** [December 30 review of offline data integrity and delivery](#december-30-review-of-offline-data-integrity-and-delivery)
includes the shared priority list for S-42 to S-52 and R-66 to R-70.

A read-only review of this PWA and its backend
(`H:\Project\offline-first-project\backend-offline-first`) for **offline sync, data loss,
security, bugs and performance**, plus the production container image. The backend's half is in
that repository's `docs/issue.md`; the two files cross-reference each other by id (`P-nn` here,
`B-nn` there).

**How it was done, and what that means for trusting it.** By reading the code. Nothing was run:
no Vitest suite, no device, no build, no `npm audit`. Every entry names the file and line it was
read from. An entry that could not be confirmed from code alone says so.

**Nothing here has been fixed.** Each entry carries a proposed fix; none is applied. When one is,
`docs/sync.md`, `docs/storage.md` and `AGENTS.md` change in the same commit and the entry is
marked `Fixed` with the commit, not deleted.

## Summary

| Id | Severity | Kind | Title | Status |
|---|---|---|---|---|
| [P-01](#p-01) | High | Data loss | An expired draft's readings are never sent, and are deleted 24 h after the deadline | **Fixed** — not deleted (V24) and now sent and kept (V25) |
| [P-02](#p-02) | High | Data loss | A round completed after its deadline is never sent, and is deleted after 7 days | **Fixed** — not deleted (V24) and now sent and kept (V25) |
| [P-03](#p-03) | Medium | Data loss | `DUPLICATE` is trusted as "delivered" even when the server voided the work | **Fixed** by backend B-03 (V25) |
| [P-04](#p-04) | Medium | Bug | Every failure of the submit batch is treated as a network blip, silently, forever | **Fixed (2026-11-18)** |
| [P-05](#p-05) | Medium | Data loss | A failed row is purged after 7 days whether or not the server holds its readings | **Fixed (2026-11-18)** — purged only once the server holds it; clearing by hand not built |
| [P-06](#p-06) | Low | Bug | An upload answered 403 because its id is taken retries forever | **Fixed (2026-11-18)** with backend B-10 |
| [P-07](#p-07) | Low | Bug | `toBatchPayload` invents an idempotency key it does not store | **Fixed (2026-11-17)** |
| [P-08](#p-08) | Low | Performance | The whole `logSheets` table is read several times per 30 s tick | **Fixed (2026-11-18)** |
| [P-09](#p-09) | Info | Security | What the device holds, and what protects it | Accepted, restated — the eviction warning, **wipe on revoke and the offline-session lock are built (2026-11-18, backend V28)** |
| [P-10](#p-10) | High | Sync | Restored form input is marked a conflict after this device’s own draft upload | **Fixed (2026-12-06)** |
| [P-11](#p-11) | Medium | Sync / Performance | The inbox merge is one transaction over every table, and one incomplete bundle stops the whole pull | **Fixed (2026-12-06)** |
| [P-12](#p-12) | Medium | Storage | Editor recovery rows outlive their round or filing | **Fixed (2026-12-06)** |
| [P-13](#p-13) | Medium | Bug / Performance | Offline asset search is not Persian-aware, one failing field stops the others, no page cap | **Fixed (2026-12-06)** |
| [P-14](#p-14) | Medium | Security / Operations | A downloaded build waits for every window to close, which an installed app rarely does | **Fixed (2026-12-06)** — offered on pages without an editor |
| [P-15](#p-15) | Low | Data integrity | Cancelling a final whose submit is on the wire ignores the server’s acceptance | **Fixed (2026-12-06)** |
| [D-01](#d-01--nothing-limits-the-rate-of-login-attempts-medium) | Medium | Deployment | Nothing limits the rate of sign-in attempts | **Fixed in 1.0.2** |
| [D-02](#d-02--no-hsts-lowmedium) | Low–Medium | Deployment | No HSTS | **Fixed in 1.0.2** |
| [D-03](#d-03--the-cipher-list-is-nginxs-default-low) | Low | Deployment | Default cipher list (CBC on TLS 1.2) | **Fixed in 1.0.2** |
| [D-04](#d-04--the-upstream-is-clear-text-when-the-hosts-differ-medium-conditional) | Medium (conditional) | Deployment | nginx → backend is clear text across hosts | **Administrator check** ([administrator checklist](deployment.md#administrator-checklist)) — a firewall rule on the backend host |
| [D-05](#d-05--body-size-disagrees-with-the-backend-low) | Low | Deployment | Body size disagrees with the backend | **Fixed (2026-11-22)** — both 64 MB, documented as a pair |
| [D-06](#d-06--pinned-by-tag-default-tag-latest-low) | Low | Deployment | Base pinned by tag; compose defaults to `latest` | **Fixed in 1.0.2** |
| [D-07](#d-07--the-cas-private-key-is-the-root-of-trust-for-every-tablet-info) | Info → **High on the server** | Deployment | The CA's private key | **Administrator check** ([administrator checklist](deployment.md#administrator-checklist)) — found on the PWA server by the security unit (report 6-4); remove it there |
| [D-08](#d-08--modules-and-packages-the-site-never-uses-low) | Low | Deployment | nginx modules and packages the site never uses | **Fixed in 1.0.2** |
| [D-09](#d-09--nginx-logs-are-lost-whenever-the-container-is-re-created-medium) | Medium | Deployment | nginx logs are lost whenever the container is re-created | **Fixed in 1.0.3** |
| [D-10](#d-10--the-csp-may-block-the-qr-and-barcode-decoder-in-the-browser-high-unverified) | **High** | Deployment / Bug | The CSP had no `'wasm-unsafe-eval'`: QR and barcode scanning failed in the browser delivery | **Confirmed 2026-11-19; fixed in the next image (1.0.4)** — the retest is an **administrator check** ([administrator checklist](deployment.md#administrator-checklist)) |
| [D-11](#d-11--systemd-and-winsw-nginx-send-no-security-headers-medium) | Medium | Deployment | systemd / WinSW nginx configs send no security headers (no CSP) | **Fixed in the documents (2026-12-22)** — the systemd and WinSW configs include `security-headers.conf`; an installed site must take the new config ([administrator checklist](deployment.md#administrator-checklist)) |

**Status on 2026-11-17.** `mfdcs-pwa:1.0.2` is built and verified (`docker/DEPLOY.md` § "Verified
on 2026-11-17"). It closes D-01, D-02, D-03, D-06 and D-08. **No application code changed** — the
image serves the same `dist/` as 1.0.1 — so P-01 … P-08 are all still open.

**P-01, P-02 and P-03 are one change across both repositories** with backend B-01, B-02 and
B-03. Do not ship the device half first: a device that starts sending late work to a server that
still discards it has gained nothing. **Built together on 2026-11-17 (backend V25)** — each entry
below says how, and what is left. Deploy order: the server first.

**Update 2026-11-17 — backend roadmap §41 (V24), the purge half of P-01, P-02 and P-05.** How long
a round stays on the tablet is now three server settings delivered on bootstrap
([sync.md](sync.md) «How long a round stays on this device»). The default for a round that never
reached the server — `failed`, or a draft past its deadline — is **never purged**, so the
deletions these three issues describe no longer happen unless an administrator turns
`device.unsynced_purge_enabled` on (then after 72–8760 hours, 168 by default). A tablet that has
never talked to a server with V24 keeps the old constants (7 days / 24 h). **What is still open
is delivery**: an expired draft is still not pushed, a late completion is still not sent, and the
server still does not keep either (B-01, B-02). Keeping the rows buys the time for that change;
it is not that change.

---

## P-01

**An expired draft's readings are never sent, and are deleted 24 hours after the deadline.**

*Where.*
- `src/services/sync/progressSync.ts:87` — `if (isLogSheetExpired(sheet)) return false`: an
  expired draft is not pushed.
- `src/services/sync/logSheetSync.ts` `expireStaleLocalDrafts` — marks an open draft `EXPIRED`
  on the device's own clock, with no server involved.
- `src/services/sync/cleanupLogSheets.ts:54` — an expired draft is deleted once
  `now − dueAt > 24h` (`EXPIRED_DRAFT_RETENTION_MS`); `deleteLogSheet` is a plain row delete,
  with no archive copy.
- Backend: a progress push after `due_at` is refused on the server clock (B-02).

*What.* An operator walks thirty of forty assets with no signal and reconnects after the
deadline. Every route is closed at once: the device will not push progress, the server would
refuse it, completion is impossible because the round is not complete, and a day later the row
— readings included — is gone. The only rescue is a supervisor extending the deadline *and*
this tablet pulling its inbox inside that day.

`docs/roadmap.md` §7 records the wrong-clock variant of this (a clock that is ahead deletes a
round the server still has open) and notes that it "breaks the first non-negotiable in
`CLAUDE.md`". It needs no wrong clock. A correct clock and a dead zone are enough.

*Fix.* In this order; each step is safe to ship without the next.

1. **Never hard-delete a row that still holds undelivered answers.** In
   `cleanupLocalLogSheets`, a sheet with any entry carrying `locallyEditedAt`, or with
   `sheetFormLocallyEditedAt`, is not eligible — whatever its age. That one condition removes
   the loss; everything below is about getting the data to the server.
2. **Send it once, late.** Let the progress lane push an expired draft whose markers are set.
   The server (B-02) answers `EXPIRED` with `kept: true` after storing the payload as a void row
   for the supervisor. On `kept`, clear the markers; the row then ages out under the ordinary
   rule. On `EXPIRED` without `kept` (an older server) keep the row and keep the markers.
3. **Archive before any delete that discards answers** — `archiveLocalWorkBeforeClear`, the
   function the takeover path already uses, so "بازیابی کارهای بایگانی‌شده" can show it.
4. **Use the server's clock for every deadline decision.** `serverTime` already arrives on
   `/api/bootstrap` and `/api/log-sheets/inbox` and "drives no decision" (roadmap §7). Store
   `offset = serverTime − Date.now()` at each pull and make `isLogSheetExpired`,
   `expireStaleLocalDrafts`, the `extended` test in `mergeInboxIntoLocalSheets` and the cleanup
   anchors read `Date.now() + offset`. Between pulls the offset is as good as the device's
   monotonic clock, which is what a battery-drained tablet still has.
5. **Say it on screen.** An expired round with undelivered readings shows "N قرائت به سرور
   نرسیده است" until step 2 clears it, not the same chip as an untouched expired round.

*Fixed (2026-11-17, backend V25).* Step 2 is built: the progress lane sends an expired draft's
edits once per state of its markers (`lateProgressSentMarker`), the server keeps them as the
round's late-progress row (B-02) and answers `kept`, recorded as `lateProgressKeptMarker` /
`lateProgressKeptAt`. **One departure from the text above, on purpose: the markers are NOT
cleared on `kept`.** Kept is not applied; if the supervisor extends the deadline the bundle brings
back the server's older values, and only the markers make this device's readings win that merge.
The extension clears `lateProgressSentMarker` instead, so the same readings then go out as
ordinary progress and are applied — verified live. Step 3 (archive before a discarding delete) is
already how a handover works; nothing deletes these rows by default (V24). Step 4 (server clock
offset) and step 5 (a per-round «N قرائت به سرور نرسیده» chip) are **not built**; the dashboard
card «ارسال‌نشده» and the panel's per-session count cover the visibility half. Tests:
`lateWorkRoundTrip.test.ts`, `undelivered.test.ts`, `progressSync.test.ts`.

*Status of step 1 (2026-11-17).* Met by default, and more broadly than written: with the server's
`device.unsynced_purge_enabled` off — the V24 default — **no** expired draft is purged, marked
entries or not (`cleanupRetention.test.ts`). With the switch on, an administrator has chosen to
purge them after `device.unsynced_retention_hours` (≥ 72 h); this step's narrower rule — keep a row
with marked entries whatever the switch says — is not built, and belongs with step 2, when a
`kept` outcome exists to release it.

*Verify.* Vitest: a draft with marked entries and `dueAt` three days ago survives
`cleanupLocalLogSheets`; after a `kept` outcome it does not; a clock ten days ahead with a
stored offset does not expire an open round.

*Docs.* `docs/sync.md` (expiry, retention table), `docs/storage.md`, `AGENTS.md` retention
table (:437), `docs/roadmap.md` §7.

## P-02

**A round completed after its deadline is never sent, and is deleted after seven days.**

*Where.* `src/services/sync/index.ts:391`–405 (`markExpiredSheets` marks it `failed` /
`EXPIRED` locally), :432–440 (`getPendingLiveLogSheets` filters out
`isLogSheetExpiredForSync`), `cleanupLogSheets.ts` (`FAILED_RETENTION_MS`, seven days from
`submittedAt`).

*What.* The device mirrors the server's deadline rule "so it does not queue work the server is
certain to refuse". But the server's documented behaviour for that refusal is to **keep** the
payload as a void submission (backend `log-sheets.md` §6). By not sending, the device removes
the one chance the work had of being kept — and then deletes it. (The backend does not in fact
keep it today either; that is B-01.)

*Fix.*
1. Send a locally-expired completed round **once**. Outcome `EXPIRED` with `kept: true` → mark
   `failed` with the expiry message exactly as now, plus a stored `serverKeptAt`.
2. `markExpiredSheets` keeps marking the row for the UI, but no longer stands in for the
   server's answer: a row with no `serverKeptAt` stays in the outbound queue.
3. Retention follows P-05: only a row the server has confirmed it holds may be purged.
   *(2026-11-17: by default no `failed` row is purged at all — backend §41 / V24.)*

*Verify.* Vitest on `SyncManager`: a submitted sheet with `completedAt > dueAt` is in the batch
on the first pass and not on the second after a `kept` outcome.

*Fixed (2026-11-17, backend V25).* `markExpiredSheets` is gone and `getPendingLiveLogSheets` no
longer filters on the deadline; the inbox merge re-labels only a row the server already answered.
The completion goes out once; any refusal leaves the queue as `failed` (as before), now with
`serverKeptAt` when the server kept it. Step 2's "stays in the outbound queue without
`serverKeptAt`" was **not** built: against an older server it would resend every 30 s forever,
and that server cannot keep it anyway — the row stays on the device (V24) and is counted
«ارسال‌نشده». After an extension the existing re-queue (new `clientActionId`) delivers it. Tests:
`lateWorkRoundTrip.test.ts`; `logSheetLifecycle.test.ts` (its old case asserting the local
failure was rewritten — it pinned this bug).

## P-03

**`DUPLICATE` is trusted as "delivered" even when the server voided the work.**

*Where.* `src/services/sync/index.ts:226`–244.

*What.* The server answers `DUPLICATE` for any `clientActionId` it has seen — including one it
recorded while *voiding* the submission (B-03). So when the first attempt is voided and its
response is lost on a weak link, the retry is told `DUPLICATE`, and this branch marks the sheet
`synced`, sets `serverStatus: 'SUBMITTED'`, clears the edit markers and lets the 24-hour purge
take it. The operator sees a delivered round. The server holds a refused one.

*Fix.* The correction is the server's (B-03 makes the replay answer `SUPERSEDED`), and this
branch then does the right thing unchanged. Two things to do here anyway:

1. Do not write `serverStatus: 'SUBMITTED'` from a `DUPLICATE`. Leave `serverStatus` as it was
   and let the next bundle say what the sheet is — the bundle is the authority, and
   `applyLogSheetBundle` already reconciles it.
2. Until B-03 is deployed everywhere, treat a `DUPLICATE` for a sheet this device had marked
   `failed` with an ownership error as *unknown* rather than success: refresh the bundle before
   clearing anything.

*Fixed (2026-11-17) by backend B-03 (V25)*: a replay of a refused submission is now answered
with the refusal (and `kept`), never `DUPLICATE`, so this branch is right unchanged. Neither
device step was built: step 1 would make a genuine `DUPLICATE` look like a reopened round to
`isReopenedAfterSync` (synced + an open `serverStatus`), and step 2 only matters against a
server older than V25, which the deploy order excludes. Test: `lateWorkRoundTrip.test.ts` (a kept
`SUPERSEDED` stays failed; a genuine `DUPLICATE` is delivered).

## P-04

**Every failure of the submit batch is treated as a network blip, silently, forever.**

*Where.* `src/services/sync/index.ts:317`–325 — one `catch` for the whole pass, emitting
`{ type: 'error', failedCount: 0, transient: true }`.

*What.* A dropped connection and a `400`, a `413` or a persistent `500` all take the same path:
nothing is marked, nothing is shown, and the same body is sent again in thirty seconds. Three
ways to reach it:

- more than 500 pending items → the server's `400` for the whole batch;
- a body over nginx's `client_max_body_size` (32 MB then; both are 64 MB since D-05 / backend B-16) →
  `413`;
- any server fault that is deterministic for this payload.

The backend already isolates each *item* in its own transaction so one bad sheet cannot fail the
others. This catch undoes that at the transport level: all pending work is sent in one request
with no chunking, so one oversized body blocks every sheet behind it.

*Fix.*
1. **Chunk.** Send at most N sheets per request (20 is plenty) *and* stop adding to a chunk past
   a byte budget (say 8 MB of serialised JSON). Results are already keyed by `localId`, so the
   loop over chunks needs no other change. This also removes the 500-item ceiling as something
   that can be hit.
2. **Classify.** `ApiError.status === 0`, `408`, `429`, `502`–`504` → transient, as now.
   `413` → halve the chunk and retry; a single sheet that is still too large is marked `failed`
   with a message that names it. Any other `4xx` / `500` → emit a non-transient error with the
   server's message, so the operator and the supervisor can see that sync is stuck and why.
3. Count consecutive non-transient failures and surface them on the sync indicator after three.

*Verify.* Vitest with a mocked `submitLogSheetsBatch`: 45 pending sheets → three calls; a `413`
on a chunk of 20 → retried as two of 10; a `400` → a visible error, rows left `pending`.

*Fixed (2026-11-18).* `services/sync/submitChunks.ts` (`chunkForSubmit`, `classifySubmitFailure`,
`submitInChunks`), used by `SyncManager` for log sheets and fault reports alike. Exactly the fix
above, with two decisions made explicit: each request's answer is **applied as it arrives**, so a
later failure never loses an earlier request's outcomes; and a refused request (`400`, `500`, …)
does not stop the pass — its rounds stay `pending`, the other requests still go, and the indicator
shows the message after `REFUSED_PASSES_BEFORE_SHOWING` (3) refused passes in a row. A round too
large on its own is `failed` with `SYNC_OUTCOME_MESSAGES.TOO_LARGE`, kept and counted «ارسال‌نشده».
Tests: `submitChunks.test.ts` (26), `submitBatchFailures.test.ts` — all three *Verify* cases, plus
a dead link after a delivered request, `502` as transient, and the count resetting.

## P-05

**A failed row is purged after seven days whether or not the server holds its readings.**

*Where.* `src/services/sync/cleanupLogSheets.ts` — `FAILED_RETENTION_MS`, anchored on
`submittedAt`.

*What.* `failed` covers outcomes with very different meanings:

| Outcome | Does the server hold the readings? |
|---|---|
| `SUPERSEDED`, `CANCELLED` | Yes — a void row |
| `EXPIRED` | No (B-01), and with P-02 it was never sent |
| `VALIDATION_ERROR` | No — refused, awaiting the operator's correction |
| `ERROR` ("not found": the sheet was deleted on the server) | No, and it never can |

Seven days after `submittedAt` all of them are deleted alike. For the last three that is the
only copy.

*Fix.* Purge a `failed` row only when the server has said it holds the work (`kept`, or the
outcome is `SUPERSEDED` / `CANCELLED`). Everything else stays until the operator dismisses it
explicitly, after being offered the archive (`archiveLocalWorkBeforeClear`). Add the count of
such rows to `DeviceCheckPage` so a tablet being retired is checked for them.

*Status (2026-11-17).* Mitigated by backend §41 / V24: `failed` rows are purged only when an
administrator switches `device.unsynced_purge_enabled` on, and then all of them alike after the
configured hours — the per-outcome rule above is still the better design for that switch. The
explicit dismissal and the count on `DeviceCheckPage` are not built; with the purge off, a tablet
whose rounds keep failing now accumulates them, which is what that count would show.

*Fixed (2026-11-18).* The per-outcome rule, through the one definition the count already used:
`isEligibleForLocalPurge` asks `isUndeliveredRound` first and never purges what it covers — for a
failed row and an expired draft alike, under the server's settings and under the shipped constants.
"Held by the server" is `isRefusalHeldByServer`: `serverKeptAt`, or `SUPERSEDED` / `CANCELLED`
**unless the server said `kept: false`** — which backend V26 now says when its per-person cap
declines to keep a refusal, and which the device records as `serverKeepRefusedAt`. The count on
`DeviceCheckPage` was built with V25 («ارسال‌نشده» in the storage check). **Not built**: dismissing
one round by hand — such a round now leaves the tablet only by being delivered. How it may ever
leave otherwise was backend roadmap §42: **the hard ceiling set in the panel is built since backend V77**
(2026-12-22, off by default — [sync.md](sync.md#data-age-ceiling)); clearing by hand is not. Tests: `cleanupRetention.test.ts` («rounds that are never purged» — six new cases),
`retentionRoundTrip.test.ts`, `submitBatchFailures.test.ts` («kept: false»),
`handoverWithEvidence.test.ts`.

## P-06

**An upload answered 403 because its id is taken retries forever.**

*Where.* `src/services/sync/attachmentSync.ts` — `isPermanentFailure` excludes 403 on purpose
(a shared tablet with the wrong person signed in). Backend B-10. *Read from code; not
reproduced.*

*What.* If another user has already uploaded a file under this attachment's id, the server's
idempotent branch answers 403 to the real owner on every pass. The row is neither delivered nor
parked.

*Fix.* Once B-10 answers a distinct `409` (`ATTACHMENT_ID_TAKEN`): mint a new id, rewrite the
reference in the entry's `formData` (and mark the entry edited so the next progress push carries
it), and retry. One retry per file; a second collision is parked with its reason.

*Fixed (2026-11-18)* with backend B-10: `services/sync/attachmentIdTaken.ts`. As above, plus one
rule the issue did not name: a re-mint only helps while the round can still **carry** the new
reference to the server (a draft, or a completion not yet sent). On a delivered or refused round
the server's answers are final, so the file is parked at once with its reason and its bytes. The
move of the row and the rewrite of the reference (entry `formData`, or the round's `sheetFormData`
for media with no asset) are one Dexie transaction. A plain `409` (field full) is unchanged. Tests:
`attachmentIdTaken.test.ts` (6).

## P-07

**`toBatchPayload` invents an idempotency key it does not store.**

*Where.* `src/services/sync/logSheetSync.ts:591` — `sheet.clientActionId ?? uuidv4()`.

*What.* The fill page sets the key at completion (`LogSheetFillPage.tsx:1044`), so this
fallback is rarely reached. When it is, each pass sends a fresh key, and the server's replay
check can never match — every retry of a voided submission writes another void row.

*Fix.* Persist it: if the sheet has none, `updateLogSheet(localId, { clientActionId })` before
building the payload (in `getPendingLiveLogSheets`, which is already async), and make
`toBatchPayload` throw on a missing key the way it does on a missing `serverId`.

*Fixed (2026-11-17)* — the first half: `getPendingLiveLogSheets` persists a key on any queued row
without one before it is sent, so every retry carries the same key. It matters more since backend
V25, whose replay rule (B-03) is what keeps a lost-response retry of a refused round from being
kept twice. `toBatchPayload`'s fallback is kept rather than turned into a throw, because the
archive path builds payloads from snapshots too and a throw there would fail a whole batch. Test:
`lateWorkRoundTrip.test.ts` («one idempotency key per completion»).

## P-08

**The whole `logSheets` table is read several times per tick.**

*Where.* `src/services/sync/index.ts` — `markExpiredSheets`, `getPendingLiveLogSheets`,
`getPendingCount` (twice a pass), plus `cleanupLocalLogSheets` and the progress lane each call
`getAllLogSheets()`.

*What.* Each call deserialises every sheet with its full `entries` array — up to 300 assets a
sheet — on the main thread of a tablet that is also rendering a form. Five or six times every
thirty seconds. Fine for a dozen sheets; it is the first thing to feel slow on a tablet that
has been collecting for a week.

*Fix.* Read once per pass and hand the array down; for the queue, query the existing `status`
index (`db.logSheets.where('status').equals('submitted')`) instead of filtering in memory. If
`syncStatus` joins the index that is a Dexie version bump — do it together with another schema
change rather than alone.

*Fixed (2026-11-18), no Dexie version bump.* `getLogSheetsByStatus(status)` reads through the
existing `status` index: the queue (and the pending badge, every 15 s) reads `submitted` rows, the
progress lane `draft` rows. The pass reads the whole table once, after the submit, for the purge
(`purgeLocalLogSheets`), and hands the survivors to the backlog report. Not done: `syncStatus` in the
index (the version bump the issue warns against alone).

## P-09

**Restated, not new: what the device holds, and what protects it.**

- The bearer token, the readings, captured media and (for a leased round) reference lists live
  in IndexedDB, unencrypted by the app. Protection is Android's storage encryption, the screen
  lock, `allowBackup="false"`, device enrolment and the CSP that keeps foreign script out.
- Nothing is in `localStorage` or `sessionStorage` (checked) — except, since backend V28, a wipe
  order being carried out (`mfdcs.deviceWipe`: device id and order timestamp, no data) and the
  one-shot «this device was wiped» notice.
- *Built (2026-11-18, backend V28):* **wipe on revoke** — a revoked device ordered wiped deletes
  everything the app holds at its next contact with the server and confirms with its own key; and
  the **offline-session lock** — a session the server has not answered for N hours (a plant setting,
  off by default) locks and needs the password and the network again, deleting nothing. Neither
  protects a tablet that is never opened again; that remains Android's encryption and screen lock.
  [sync.md](sync.md), «Wipe on revoke» and «The offline-session ceiling».
- The device key for enrolment is a non-extractable WebCrypto key, protected by the browser and
  not by hardware (backend roadmap §30).
- `navigator.storage.persist()` is requested at start-up (`main.tsx`); a `false` there means the
  browser may evict the database under pressure. **Worth surfacing on `DeviceCheckPage` as a
  warning rather than a fact** — on a tablet that is collecting video, eviction is a data-loss
  path this app cannot see coming. *Built (2026-11-18):* the storage check on `DeviceCheckPage` asks
  `isStoragePersisted()` (asks only, never requests) and, on `false`, shows a **warning** state —
  a new `warn` outcome beside ok/fail — saying the browser may evict everything, undelivered
  rounds included, and to run the installed app. `null` (the browser cannot say) is not a warning.
  *Corrected (2026-12-17):* in the **Android app** (Capacitor) the warning was a false alarm on every
  tablet. Android's WebView does not implement persistent storage, so `persist()` always answers
  `false` there, while the app's data lives in its own private storage, which only uninstalling the
  app or «پاک کردن داده‌ها» in Android's settings removes. `describeStoragePersistence`
  (`utils/storageQuota.ts`) now shows that case as information rather than a warning. In a
  **browser** the warning stays, and the page now also *requests* persistence (Chrome grants it to an
  installed app or by its engagement heuristics, so the answer to a tab that is not installed may
  still be «no»: install the app). **Tests:** four cases in `storageQuota.test.ts`.

---

# Container image

`docker/Dockerfile`, `docker/docker-compose.yml` and `docker/nginx/`. Verdict first: **this is a
well-hardened image** — an exact nginx-stable/Alpine pin, security upgrades at build with a
guard that fails the build if nginx itself moves, a non-root user from the first instruction,
unprivileged ports, an allow-list `.dockerignore` that keeps `certs/` (the CA's private key) and
`.env` files out of the build context, certificates mounted at run time rather than baked in,
and a compose file with a read-only root, tmpfs, `cap_drop: ALL` and `no-new-privileges`. What
follows is what is left.

## What is already right

| | |
|---|---|
| Base | `nginx:1.30.6-alpine3.24`, stable branch |
| User | `101:101` throughout; listens on 8080/8443 |
| Context | `*` then `!dist/`, `!docker/nginx/` |
| Secrets | none in any layer; `./ssl` mounted read-only |
| Runtime | `read_only`, tmpfs for the two paths nginx writes, `cap_drop: ALL`, `no-new-privileges`, memory and CPU limits |
| TLS | 1.2 and 1.3 only, session tickets off, HTTP redirects to HTTPS |
| Headers | CSP with `script-src 'self'` (`'wasm-unsafe-eval'` since D-10, for the decoder), `frame-ancestors 'none'`, `nosniff`, `Referrer-Policy: no-referrer`, a `Permissions-Policy`; re-included in every location that sets a header of its own |
| Proxy | `/api/` only — the panel, `/integration/`, `/actuator` and Swagger are not reachable through it; `X-Forwarded-For` **overwritten**, not appended |
| Build guard | the build fails if `dist/` has no `index.html`, `sw.js` or manifest |
| Source maps | none in `dist/` |

## D-01 — nothing limits the rate of login attempts (Medium)

This proxy is the only place request volume can be bounded, and it is not. The backend locks a
username after five failures, which an attacker can use to keep any account locked (backend
B-06). **Fix**, in `nginx.conf` (`http {}`):

```nginx
limit_req_zone $binary_remote_addr zone=auth:10m   rate=20r/m;
limit_req_zone $binary_remote_addr zone=enrol:10m  rate=6r/m;
limit_req_status 429;
```

and in the template, above the general `/api/` location (each needs the same `proxy_*` lines —
put them in a snippet and include it in all three):

```nginx
location = /api/auth/login                           { limit_req zone=auth  burst=10 nodelay; include snippets/api-proxy.conf; }
location = /api/auth/challenge                       { limit_req zone=auth  burst=10 nodelay; include snippets/api-proxy.conf; }
location ^~ /api/devices/enrollment-requests         { limit_req zone=enrol burst=5  nodelay; include snippets/api-proxy.conf; }
```

Size the rate for the site: tablets behind one NAT share an address, so a shift change of thirty
operators must fit inside it. The login page must show a 429 as "too many attempts, wait" and
not as a wrong password.

**Fixed in 1.0.2**, as proposed with three refinements: one zone for all four endpoints (sign-in,
challenge, both enrolment calls), rate and burst configurable (`PWA_AUTH_RATE` 60/min,
`PWA_AUTH_BURST` 30 — renamed `PWA_LOGIN_RATE` / `PWA_LOGIN_BURST` in 1.0.4), and the `429` returned as the backend's own JSON shape with a Persian
message — the app shows the server's `message`, so no client change was needed. The four
locations carry `proxy_pass` with **no URI** (AGENTS.md: an exact location with a URI rewrites the
whole path) and share `snippets/api-proxy.conf`. Measured: 45 rapid sign-ins → 33 answered, 12
refused; `/api/health` and signed-in calls unaffected throughout.

## D-02 — no HSTS (Low–Medium)

`security-headers.conf` has no `Strict-Transport-Security`. The HTTP listener redirects, but the
first request of every session can still be answered by whoever is on the path. **Fix:**

```nginx
add_header Strict-Transport-Security "max-age=31536000" always;
```

in the snippet (HTTPS server only). No `includeSubDomains` unless every host under the name
serves HTTPS; no `preload` for an internal name.

**Fixed in 1.0.2**, with the lifetime in `PWA_HSTS_MAX_AGE` (rendered from
`templates/hsts.inc.template`, pulled in by the snippet through a glob so a site that mounts its
own templates does not fail at start). `docker/DEPLOY.md` § "HSTS" records the two limits — no
effect for an IP address or the APK — and the cost: an expired certificate becomes a hard stop.

## D-03 — the cipher list is nginx's default (Low)

`ssl_protocols` is set and `ssl_ciphers` is not, so TLS 1.2 still offers CBC suites. **Fix:**
Mozilla's "intermediate" list (AEAD suites only), or drop TLS 1.2 altogether if every tablet's
WebView is recent — TLS 1.3 has no weak suite to configure.

**Fixed in 1.0.2** with the ECDHE-AEAD half of that list (the DHE suites would need a dhparam
file). Probed with `openssl s_client`: TLS 1.0, 1.1, `AES128-SHA`, `ECDHE-RSA-AES128-SHA` and
`ECDHE-RSA-AES256-SHA384` refused — 1.0.1 accepted the last three on 1.2; ECDHE-GCM, ChaCha20 and
TLS 1.3 accepted.

## D-04 — the upstream is clear text when the hosts differ (Medium, conditional)

`PWA_BACKEND_UPSTREAM` defaults to `http://host.docker.internal:8081`, which never leaves the
machine. Point it at another host and every password and token crosses the LAN unencrypted
between nginx and Spring. **Fix:** keep them on one host, or put that hop on a dedicated
interface / firewall rule that admits only the nginx host to 8081 (backend B-08). State the
condition in `docker/DEPLOY.md`.

## D-05 — body size disagrees with the backend (Low)

`PWA_MAX_BODY_SIZE=32m`; the backend parses JSON up to 64 MB. See P-04 / B-16. **Fix:** chunk
the batch; until then set both to the same number and document them as a pair.

*Fixed (2026-11-22).* `PWA_MAX_BODY_SIZE` defaults to `64m` in the Dockerfile, `docker-compose.yml`
and `.env.example`, and the template, `.env.example` and `docker/DEPLOY.md` say it is paired with
the backend's `app.http.max-json-body-bytes`; the backend's `application.properties` says the same
from its side. The chunking half is P-04's (8 MB a request), so a normal sync never comes near
either number. An installation with its own `.env` still carrying `32m` keeps it — change it there.

## D-06 — pinned by tag, default tag `latest` (Low)

`nginx:1.30.6-alpine3.24` can be re-pushed; append `@sha256:…`. And `docker-compose.yml` falls
back to `mfdcs-pwa:latest` when `PWA_IMAGE_TAG` is unset, which makes "which build is running" a
question with no answer. **Fix:** `${PWA_IMAGE_TAG:?set PWA_IMAGE_TAG}` so compose refuses to
start without one. Scan the image on the build machine before it leaves
(`trivy image --severity HIGH,CRITICAL`) — `apk upgrade` means two builds of one commit can
differ.

**Fixed in 1.0.2:** `nginx:1.30.6-alpine3.24@sha256:901e593c…` (recorded 2026-11-16; a base that
arrived by `docker load` must be built with the tag alone, `docker/DEPLOY.md` §3), and
`PWA_IMAGE_TAG` is required — verified, compose stops with the message. The scan is still to do:
the security unit's reports contain no vulnerability scan of this image.

## D-07 — the CA's private key is the root of trust for every tablet (Info)

`certs/` is git-ignored and excluded from the build context — good. But the APK trusts the CA
whose key sits in that directory on a developer's machine
(`network_security_config.xml`, `@raw/plant_ca`). Whoever has that key can impersonate the server
to every tablet. **Fix:** keep the CA key offline (a removable medium, or the plant's own PKI),
issue the server certificate from it, and keep only `cert.pem` / `key.pem` for the server name
on the nginx host, readable by uid 101 and nobody else.

**The security unit found exactly this on the PWA server (report 6-4, 2026-11-17)**, which makes
it High rather than Info: `tempssl-gen/localCA.key` (the CA key) and `tempssl-gen/nginx.key` (a
second copy of a server key) sit on the host beside `mfdcs/ssl/key.pem`. **What to do, on the
server:** move `localCA.key` to offline storage (encrypted removable media, kept with whoever
issues certificates) and delete it from the host; delete the whole `tempssl-gen/` directory with
`shred -u`; keep `mfdcs/ssl/key.pem` — it is nginx's own TLS key and must be there — owned by
uid 101 with mode `0400`, and report it to the security unit as the one key that has to exist.
None of the three is inside the image (verified: no `.key`, `.pem`, `.env` or source map in it).

## D-08 — modules and packages the site never uses (Low)

The official image is nginx for every purpose: five dynamic modules (xslt, image-filter, geoip,
njs, acme) installed but never loaded — there is no `load_module` anywhere in `docker/nginx` —
which pull in libxml2, libxslt, libgd, libpng, libjpeg-turbo, libtiff, libwebp, libavif, GeoIP, a
JavaScript engine and the X11 client libraries; plus `curl` and the package manager.

**Fixed in 1.0.2**: all removed, 71 packages → 19. The health check is busybox's own `wget`;
`envsubst`, which the entrypoint needs to render the templates, stays; nginx's version is checked
unchanged. The build fails if anything removed is still present. No setuid file before or after.

## D-09 — nginx logs are lost whenever the container is re-created (Medium)

nginx logged only to the container's stdout, which Docker keeps **with the container** (5 × 20 MB):
every `docker compose up -d` with a new image re-created it and took the previous version's access
log with it, and a busy week overflowed the cap anyway. Nothing could be handed to Logstash later
because nothing was kept. The text format also lacked what an investigation needs — which request
reached the backend, how long the backend took, which TLS was used, whether a sign-in was
rate-limited — and had no way to find the same request in the backend's log.

**Fixed in 1.0.3** (`docker/DEPLOY.md` §7a): files on the host (`docker/logs/`, a bind mount),
`PWA_LOG_FORMAT=json|main`, 22 fields including the upstream, TLS and rate-limit status, nginx's
`request_id` sent to the backend as `X-Correlation-Id` so one id finds the request in both logs, a
start-up check with a precise message for every wrong owner or mode, and `docker/logrotate/mfdcs-pwa`
(USR1 reopen, no `copytruncate`). Every owner/mode row in `docker-compose.yml` and the rotation were
tested against the running image. The backend image is unchanged: it already accepted
`X-Correlation-Id`.

## D-10 — the CSP may block the QR and barcode decoder in the browser (High, unverified)

> **Confirmed and fixed, 2026-11-19.** Behind the image's nginx the scanner said «رمزگشای کد در این
> دستگاه بارگذاری نشد»; under `npm run preview:mobile` it scanned QR and barcodes — because
> `vite preview` sends no CSP. `'wasm-unsafe-eval'` is now in `script-src`
> (`docker/nginx/snippets/security-headers.conf`). **Takes effect only in a rebuilt image (1.0.4)**;
> retest with QR and a barcode through nginx, then mark this closed.
> **A browser that already installed the app may keep the old policy**: the service worker answers
> navigations from its precache, and a cached `index.html` carries the headers it was cached with.
> A new image whose `dist/` is unchanged does not change the precache, so test with a hard reload
> (Ctrl+Shift+R bypasses the service worker) or a fresh profile, and ship the fix to sites together
> with an app build so the precache is refreshed. Lesson: a scan test under
> `vite preview` or on the APK says nothing about the CSP — only the image does.

*Raised 2026-11-19 while reviewing the CSP for the plant's security unit. Not run — **test before
anything else in this file that touches scanning.***

*Where.* `docker/nginx/snippets/security-headers.conf` :18 — `script-src 'self'`, with no
`'wasm-unsafe-eval'`; `src/services/scan/zxingModule.ts` — the QR / 1-D decoder is `zxing-wasm`,
WebAssembly fetched from `/assets` and instantiated in the page.

*What.* Chrome (and every current browser) refuses `WebAssembly.compile` / `instantiate` on a page
whose CSP has a `script-src` that names neither `'wasm-unsafe-eval'` nor `'unsafe-eval'`. If that
holds here, **every QR and barcode scan in the browser delivery behind nginx fails**, while the
APK — which never goes through nginx — works, so a test on a tablet will not show it. The CSP was
verified on 2026-10-21 for service-worker install and offline start only; scanning under it is
not recorded as tested.

*How to test.* Open the image's browser delivery (`https://<server>/`), sign in, start a round
whose scan mode is `QR` or `NFC_OR_QR`, open the scanner, and watch the console for «Refused to
compile or instantiate WebAssembly module». Also `DeviceCheckPage`, which exercises the decoder.

*Fix, if confirmed.* Add `'wasm-unsafe-eval'` to `script-src` in `security-headers.conf`. It permits
WebAssembly compilation only — it does **not** permit JavaScript `eval` or `new Function`, so the
policy keeps what it protects. Rebuild the image, re-run the test, and record the result here and
in `docker/DEPLOY.md` §7's checks. If a `<meta>` CSP is ever added to `index.html` (for the APK —
see D-11), it needs the same keyword, because a meta policy also applies to the browser delivery
and the two are combined.

## D-11 — systemd and WinSW nginx send no security headers (Medium)

*Where.* The nginx configs of the non-Docker deployments (`docs/deployment.md`); `docs/roadmap.md`
records it: every `add_header` there is `Cache-Control`.

*What.* The CSP, `nosniff`, `X-Frame-Options`, `Referrer-Policy` and `Permissions-Policy` exist only
in the Docker image. A site installed with systemd or WinSW serves the PWA with none of them.

*Fix.* Include the same `security-headers.conf` (with D-10's keyword) in those configs, re-included
in every location that sets its own `add_header`, exactly as the Docker template does.

*Fixed 2026-12-22.* Both configs in `docs/deployment.md`, and the two in the README, include the file at
server level and in each such location, and serve the manifest with its own type. The Linux one was run
in nginx 1.30.8 as printed: the policy was on `/`, an asset, `sw.js`, the manifest and an `/api` answer.
The Windows one was not run.

*The APK, for the record.* It needs no CSP to work: its files load from inside the package, never
through nginx, and React escapes what the server returns. A `<meta>` CSP in `index.html` would be
the one policy a compromised nginx cannot remove (backend `roadmap.md` §15) and is optional
hardening; its `connect-src` cannot be just `'self'`, because the server address is editable on the
tablet — it must name the site's server (one build per site already) or stay broad.

---

# Not reviewed

This review predates the ad-hoc form carrier (Dexie `version(5)`). Form draft-then-media-then-submit,
the FILL-able lookup lease, sign-out via `clearAllLookups`, form history, and form retention are
described in `docs/sync.md` and `docs/storage.md`. They are not covered by the bullets below.

- `LogSheetFillPage.tsx` and the form components beyond the lines cited;
- `mergeLogSheetBundle.ts` and `logSheetWorkflow.ts` in detail — the merge rules were read at
  the level of `applyLogSheetBundle`, not proved;
- restore of archived work, the lookup lease, NFC and QR scanning, media capture;
- the Android project beyond the manifest and the network security config;
- dependency advisories — run `npm audit --omit=dev` on a machine with internet;
- anything that needs a device: storage eviction, behaviour under a real weak link, timings.


## Form review and implementation checkpoint — 2026-11-24

This section supersedes the read-only scope statement above for the new F-* findings.
No commit or branch is created. The companion repository tracks the same identifiers.

| Id | Severity | Finding | Status |
|---|---|---|---|
| F-01 | Critical | Local read/put race overwrites a newer answer | Fixed: local mutations and per-submission history merges are transactional |
| F-02 | Critical | Offline schema differs from the first server snapshot | Fixed: pinned versions and exact server-side recovery of legacy snapshots |
| F-03 | High | Interrupted final remains syncing and is never retried | Fixed in working tree: interrupted finals remain retryable |
| F-04 | High | PWA filing unit does not match server contract | Fixed: one searchable filing-unit picker, linked units intersect caller scope |
| F-05 | High | Attachment remint submits stale ids; parked media bypasses delivery gate | Fixed: correctable rejection, scoped replacement and server-confirmed final references |
| F-06 | High | Rejected finals cannot be corrected; reopened server drafts are ignored | Fixed: draft/reopen pull, explicit correction and durable final receipts |
| F-07 | High | Server mutations have neither row lock nor optimistic version | Fixed: row lock, expected version and visible conflict recovery |
| F-08 | High | Reopen erases deduplication history; duplicate lookup lacks owner binding | Fixed: V36 durable actor/filing/cycle receipts |
| F-09 | High | Omitting reporterUnitId bypasses fill gate on an existing draft | Fixed in working tree: effective filing unit always checked |
| F-10 | Medium | History is unbounded; catalog performs per-form queries | Fixed: V37 owner cursor, paged writes and batched catalog |
| F-11 | High | Failed form retention may delete the only copy | Implemented policy: conflicts and validation refusals stay on the device. Other failed finals follow the failed-retention window. |
| F-12 | Medium | Rejected final may commit a changed filing unit | Fixed in working tree: unit mutation follows validation |

### F-01: Local read/put race overwrites a newer answer

Source: `formSubmissions.ts`. Remediation and acceptance: Serialize read-modify-write in Dexie transactions; test overlapping save and acknowledgement.

### F-02: Offline schema differs from the first server snapshot

Source: `FormSubmissionService / FormFieldService`. Remediation and acceptance: Version form definitions on the server; carry a trusted version in requests; never silently discard stale-schema answers.

### F-03: Interrupted final remains syncing and is never retried

Source: `formSubmitSync.ts`. Remediation and acceptance: Keep interrupted work eligible using the same action id; test restart recovery.

### F-04: PWA filing unit does not match server contract

Source: `FormFillPage.tsx`. Remediation and acceptance: Choose from form units intersected with user scope before creating the draft; subject mirrors reporter.

### F-05: Attachment remint submits stale ids; parked media bypasses delivery gate

Source: `formSubmitSync.ts / attachments.ts`. Remediation and acceptance: Reload answers after uploads and block final delivery while referenced local media is unconfirmed.

### F-06: Rejected finals cannot be corrected; reopened server drafts are ignored

Source: `FormFillPage.tsx / formHistorySync.ts`. Remediation and acceptance: Implement explicit correction and reopened lifecycle without overwriting local unsent work.

### F-07: Server mutations have neither row lock nor optimistic version

Source: `FormSubmission entity / repository`. Remediation and acceptance: Serialize state transitions and answer changes; test competing database transactions.

### F-08: Reopen erases deduplication history; duplicate lookup lacks owner binding

Source: `FormSubmissionService`. Remediation and acceptance: Persist action receipts across reopen and bind them to author/submission/cycle.

### F-09: Omitting reporterUnitId bypasses fill gate on an existing draft

Source: `FormSubmissionService.submitFinalInternal`. Remediation and acceptance: Always authorize the effective filing unit, including inactive definitions and removed links.

### F-10: History is unbounded; catalog performs per-form queries

Source: `FormApiController / formHistorySync.ts`. Remediation and acceptance: Cursor pagination, incremental sync, batch catalog queries and IndexedDB writes.

### F-11: Failed form retention may delete the only copy

Open drafts, conflicts, pending or syncing finals, and validation refusals awaiting correction stay on the device. Delivered finals follow the synced retention window. Other failed finals stay while the configured unsynced purge is off. When enabled, they age out after the configured failed window. A device that never received a policy uses the legacy seven-day failed window. In those last two cases cleanup can remove the only copy of a refused final.

### F-12: Rejected final may commit a changed filing unit

Source: `FormSubmissionService.submitFinalInternal`. Remediation and acceptance: Validate detached inputs before mutating managed state; test rollback/unchanged state.

### Implementation checkpoint (no commit)

First bounded delivery: F-01 local storage mutation transaction coverage, F-03 interrupted
final retry, F-05 reload after attachment remint and refusal gate, F-09 mandatory effective
filing-unit authorization, F-12 validate before mutating the unit. No schema migration,
external UI asset, CDN, dependency, commit or branch was introduced.

Remaining work, in order: F-02 trusted schema versioning (requires a new migration and a
coordinated wire contract), finish F-01 history merge concurrency, F-04 filing-unit picker,
finish F-05 correction UX/reference reconciliation, F-06 lifecycle, F-07 database concurrency,
F-08 durable idempotency, F-11 retention safety, F-10 bounded history/catalog performance.
Do not mark the whole review resolved or deploy assuming complete data-loss protection.

Validation: PWA focused tests: 29 passing across formSync, formMediaOrder, formHistorySync,
cleanupFormSubmissions. Five new regressions cover overlapping save/ack, a stationary clock,
interrupted retry with ownership, reminted attachment ids, and permanent upload refusal.
Backend: `FormSubmissionServiceTest` passed (2 tests, no failures/errors/skips).
PWA: `tsc --noEmit` passed. No PostgreSQL integration run, browser/device run or load test
was performed in this checkpoint. Backend `git diff --check` passed.

### Second implementation checkpoint (2026-11-24, no commit)

F-01 completed: each history row is read, checked and written in one Dexie transaction,
serializing against local mutations. Regression tests exercise both orderings of a history
merge and a local metadata patch. This does not provide a multi-tab network lock or fix
out-of-order server snapshots (separate lifecycle/version work).

F-04 completed: the PWA has a single searchable filing-unit picker. Choices come from
cached operational units intersected with definition links and caller scope; plant-wide
access skips only caller scope, never form links. Missing scope fails closed for new filing.
The primary unit is preferred only when eligible. Explicit start creates the draft before
media fields mount. Existing drafts may correct the unit; saving mirrors subject to reporter.
The subject/observation picker is removed; the wire column remains for compatibility.

F-11 updated (2026-11-24): failed submissions follow the same retention windows as rounds
(legacy 7-day / unsynced switch). Delivered retention is unchanged. The missing `kept` receipt
is documented; the default switch-off remains the protection.

Validation: 36 PWA tests passed across formFilingUnits, formSync, formHistorySync,
cleanupFormSubmissions and formMediaOrder. No live browser/device or database test in this
checkpoint. No dependency/CDN/network asset, migration, commit or branch added.

### Third implementation checkpoint (2026-11-24, no commit)

F-02: V34 adds immutable form_schema_versions. Catalog publishes/reuses a version; new PWA
local drafts pin it and both push lanes carry it. The server resolves the version within its
form, freezes it and refuses a different version on an existing draft. Unknown keys are refused
without a write, and empty snapshots do not fall back to live fields. Compatibility retains
unversioned requests; legacy same-key semantic changes are still open. Deploy backend first.

F-06: history accepts server DRAFT, including a fresh device and a reopened delivered form.
Dirty drafts and unsynced finals remain protected; known older server timestamps and other
operators' DTOs are ignored. Reopen clears the old local action id and does not auto-push answers.
A definite VALIDATION_ERROR has an explicit correction button that preserves answers/schema,
clears the failed action and waits for deliberate save. Ambiguous failures and other owners
cannot use it. F-08 (old requests replaying after server reopen) still requires durable receipts;
do not treat this checkpoint as full concurrency/idempotency protection.

Validation: 44 PWA tests and TypeScript passed. PostgreSQL Testcontainers applied all 34
migrations; FormSubmissionIntegrationTest passed 11 tests and FormSubmissionServiceTest passed
2 tests. Final rerun with the panel render suite is recorded below. No live browser/device/load
test. No CDN, dependency, commit or branch added. Next: legacy F-02 recovery, remaining F-05,
F-07/F-08 together, then F-10 performance.

Final verification: rerun passed 22 backend tests (11 submission integration, 9 panel render, 2 service), with zero failures/errors/skips. Backend and PWA diff checks passed. No live deployment performed.


### Reference filters and date windows — completed implementation (2026-11-25)

- R-01: numeric lookup titles and codes remain distinct. Panel/PWA options use isolated
  parentheses; PWA plain text uses an explicit code label.
- R-02: the form editor saves an optional parent filter. The panel and PWA filter child options
  by selected sibling parent codes, clear stale child choices on parent changes, and preserve
  answers on initial display. Independent mode remains available. The API supplies parentCode;
  the offline cache upgrades/resumes without pretending a partial backfill is complete.
- R-03: fixed min/max dates and relative before/after minutes apply together, inclusively, on
  draft/final writes. The chosen policy is device recording time: one timestamp is captured for
  validation/persistence and reused through sync retries. Late delivery alone cannot reject it.
  Missing legacy timestamps use server time. Client time is not security/audit attestation.
- R-04: filing-unit scope remains enforced in the service for every write. Crafted JSON tests
  reject a foreign filing unit on creation and finalization, including create-on-submit, and
  verify that refusal does not move an existing row. subjectUnitId cannot bypass this check.

No dependency, CDN, database migration, commit or branch was added. The parent option filter
does not change the established unknown/retired-code policy and is not an authorization boundary.
Deploy the backend before the PWA; existing drafts retain their frozen definition. This follow-up
does not close the unrelated remaining F-series concurrency/legacy/history items above.

Verification: final PWA suite passed 1,615 tests (14 existing skips); 43 panel JavaScript tests
passed. TypeScript and lint of the changed runtime files passed (the one cleanup warning was
fixed and the affected file rechecked with --max-warnings 0). Full Maven package and APK build
results are recorded in the final verification entry below. No physical tablet/browser end-to-end
session or production load test was performed; automated panel rendering and event tests ran.

### Final verification of reference/date follow-up (2026-11-25)

- Backend: `.\mvnw.cmd clean package` completed with BUILD SUCCESS. All 3,015 tests passed;
  zero failures, errors or skips. The clean run includes PostgreSQL/Flyway integration,
  forged filing-unit JSON, delayed recording time, editor POST/render, parent device payload,
  shared plant-timezone and CSP checks. Two failures found in the earlier full run were fixed:
  the old contiguous label/code render expectation and a duplicated timezone literal.
- PWA: final `npm test` passed 1,615 tests; 14 pre-existing skips. Changed runtime files
  passed ESLint with --max-warnings 0. Parent changes now clear both the chosen child and the
  previous suggestions immediately; cancelled requests cannot restore the old options.
- Panel JavaScript: 43 tests passed.
- Final `npm run build:apk` completed successfully, including TypeScript, mobile Vite build,
  service-worker generation, Capacitor sync and Gradle assembleDebug. APK size is about 4.4 MiB.
  Non-fatal Vite chunk-size and Gradle flatDir warnings remain; no build step was skipped.
- Artifacts: backend `target/backend-offline-first-0.0.1-SNAPSHOT.jar`;
  PWA `android/app/build/outputs/apk/debug/app-debug.apk`.
  APK SHA-256: `7BDE573F56BBA2FE681784F703F83AEF3D970613EBF5096C4E348294B8727E98`.

No commit, branch or deployment was made. Physical-device interaction and production load
testing were not performed. The existing F-series items outside this follow-up remain open.

## F-02 and F-05 recovery (2026-11-25)

Legacy drafts send their frozen field definitions for an exact server-side match. Unverifiable
drafts keep their original answers for manual review. A permanently refused attachment makes
the filing correctable. Saving a replacement queues scoped removal and delivers the revised
references. The updated PWA requests server verification of referenced uploads before final
acceptance. No database migration or external UI asset is required.

Practical verification included a fresh Edge profile with real IndexedDB, a page reload and an
HTTP test fixture. The browser retained the old five-point answer and refused file, then sent
only the replacement after correction. Separate backend integration tests use PostgreSQL and
file storage to check the real schema-match, upload and final-submit decisions.

### Form entry and last saver follow-up (2026-11-25)

A populated Jalali date/time can be cleared. Missing required answers on final submission
show inline feedback and a summary next to the action buttons. Partial draft saves remain
available. The PWA and panel show the last answer saver separately from review actions.
V35 backfills historical records where a save can be attributed. An Edge browser exercise
cleared a date, saved an incomplete draft, reloaded it, checked the saver, then verified
field-level and footer feedback before correcting the answer and submitting locally.

### Final verification of form recovery and entry (2026-11-25)

- `mvn clean package` passed all 3,019 tests, including Flyway/PostgreSQL, last saver and user
  deletion integrity, scoped media removal, schema recovery and strict final delivery.
- The packaged JAR was started against a separate temporary PostgreSQL 16 database. Real JWT
  HTTP requests recovered a published five-point schema after changing the live form to ten,
  rejected an unknown original schema, and kept a filing in draft while its photo was missing.
  A multipart upload allowed final submission. Downloading the accepted photo returned the same
  bytes. The detail API returned the original scale, recorded answer and last saver.
- The PWA suite passed 1,619 tests; 14 pre-existing skips. ESLint passed on changed TypeScript
  files. The Edge exercises used real IndexedDB and a reload; the UI case covered clear, draft,
  required-field feedback, correction and local finalization.
- `npm run build:apk` completed the mobile bundle, service worker, Capacitor sync and Gradle
  debug build. APK SHA-256: `2A36C3D4D50545764CD653E68C2BA238F92B260803E98EA7F89257661AB99DCE`.
  Hardware installation was outside this verification. Deploy backend V35 before the updated PWA.

## Current form release status

F-06, F-07, F-08 and F-10 are complete. The current PWA uses the paged changes feed. For staging, physical tablet acceptance and rollout see the [shared release checklist](../../backend-offline-first/docs/issue.md#current-form-release-checklist).

### Mobile delivery priorities 12–17

Open editors retain recovery data in IndexedDB and service-worker activation waits for the last open client. Session-bound inbox pulls share in-flight work. Equipment directories retain their last complete revision during interrupted downloads. The round queue backs off on a transient item response and submits late archives under the original owner's action ID. Wipe reports include independent counts for archives, forms, photos and other files, NFC reports and editor recovery. See the [paired issue register](../../backend-offline-first/docs/issue.md#delivery-notes-for-priorities-1217) for the wire changes and regression cases.

## December 6 review of the working branches

A read-only review of PWA `654da73` and backend `5a2774a` on
`feat/cbm-log-sheet-parameter-rules` raised six tablet findings (P-10 to P-15) and four
backend findings ([R-29 to R-32](../../backend-offline-first/docs/issue.md#december-6-review-of-the-working-branches)).
All six tablet findings are fixed below, each with a regression test. Nothing was committed.

### P-10

**Restored form input was marked a conflict after this device's own draft upload.** High: it
blocks the final submit. `FormFillPage` compared the recovery record's `base` with the row's
`serverUpdatedAt`. Here is the sequence. The operator saves, and `recoveryBase` takes the
`serverUpdatedAt` the row had before the draft lane ran. The draft lane is acknowledged and moves
`serverUpdatedAt` without changing an answer. The operator types on, and the app reloads or is
killed. On reopening, `stored.base !== row.serverUpdatedAt` set `syncConflict`, and
`isFormFinalOwnedByUser` refuses a conflicted row. A new filing was always affected: its first
record carried `base: undefined`. [Fill page](../src/pages/FormFillPage.tsx)

**Fixed.** The recovery record also carries `baseDigest`, a key-sorted JSON of the answers and
filing unit the editor stood on (`utils/formEditorRecovery.ts`). On reopening, a conflict means the
stored answers or unit differ from that digest. A draft upload changes neither, while a panel edit
merged through history changes the answers. After a save the editor rebases to the saved row. A
record written before the digest existed falls back to the old comparison, which errs towards a
conflict. Test: `utils/formEditorRecovery.test.ts`.

### P-11

**The inbox merge was one transaction over every table, and one incomplete bundle stopped the
whole pull.** Medium. `refreshBoundInbox` wrapped all of `mergeInboxIntoLocalSheets` in one
`commitPull`, which is `db.transaction('rw', db.tables)`. An operator's save waited for every
bundle. `applyLogSheetBundle` throws for an incomplete `entrySchema`. That throw rolled back every
bundle and skipped the form catalogue, the lookup lease and the asset directories. The pull failed
the same way on every pass. [Inbox hook](../src/hooks/useInboxSync.ts) · [Merge](../src/services/sync/logSheetSync.ts)

**Fixed.** `mergeInboxIntoLocalSheets` takes a `commit` option. The inbox pull passes
`work => commitPull(scope, work)`, so each round, and then the revocation pass, is its own
session-checked transaction. A session change still stops the merge at the next unit. An
incomplete bundle throws `InvalidLogSheetBundleError` before any write. The merge skips that round
and returns it in `skipped`. The round still counts as assigned, so it is not marked revoked.
Opening it shows the message. Any other error still propagates. Tests: the «one round the server
described incompletely» block in `services/sync/logSheetLifecycle.test.ts`.
`hooks/inboxSessionRace.test.ts` passes unchanged.

### P-12

**Editor recovery rows outlived their round or filing.** Medium. `roundEditor` and
`FormFillPage` write `form-editor:*` rows to `syncMeta`, and only the editor removed them, on a
save or a cancel. A row whose round was purged, or whose filing was delivered, discarded or
deleted, stayed for good. The version-mismatch guard counted such rows as unsynced work, so after
a rollback the tablet refused to start. They also inflated `editors` in the pre-wipe inventory.

**Fixed.** `services/storage/editorRecovery.ts` adds `purgeOrphanEditorRecovery`. It runs after the
retention purges in every sync pass, before the backlog report, and when the device comes online.
In one transaction with the reads that decide it, it removes three kinds of row: a round row whose
`logSheets` row is gone; a saved filing's row whose `formSubmissions` row is gone; and an unsaved
new filing's row 30 days after its last keystroke. A row written before `savedAt` existed is
stamped and ages from then. A row whose parent exists is kept at any age. Archived-view and
unrecognised keys are left alone. Test: `services/storage/editorRecovery.test.ts`.

The per-keystroke write was looked at and kept: debouncing it would mean a delete could be
overtaken by a pending write.

### P-13

**Offline asset search was not Persian-aware, one failing field stopped the others, and a
directory had no page cap.** Medium. `searchAssetDirectory` only lower-cased the text. On every
keystroke it read the whole directory row, every parameter list included. `pullAssetDirectories`
had one `try`, so a field that answered 404 stopped every later field and the stale-row sweep.
`readPages` had no page limit. [Asset directory](../src/services/forms/formAssetDirectory.ts)

**Fixed.**
- Search folds text with `utils/persianSearch`: «ي/ی», «ك/ک», ZWNJ, harakat, and Persian or Arabic-Indic digits.
- The folded text is built once per directory revision and kept for the page. A row removed by any path, or a new revision, rebuilds it.
- Each field downloads in its own `try`. A failure keeps that field's last complete copy, and a session change still stops the pull.
- `MAX_DIRECTORY_PAGES` (2,000 × 100 = 200,000 assets) stops a server that never ends a cursor, and the previous copy is kept.

Tests: three cases in `services/forms/formAssetDirectory.test.ts`.

### P-14

**A downloaded build waited for every window to close.** Medium. Prompt mode with no
`skipWaiting` meant a deploy could not reload an open editor (R-03). But `onNeedRefresh` only
logged, and an installed Android app is rarely fully closed. A tablet could therefore keep running
an old build without limit, through security fixes and wire changes such as `X-Entry-Schema`.

**Fixed.** `services/pwa/appUpdate.ts` keeps the function `registerSW` returned.
`AppUpdateNotice` shows «نسخهٔ جدید برنامه آماده است» ("a new version of the app is ready") with a
«به‌روزرسانی» ("update") button on every page that is not a fill route (`isFillRoute`), so an
operator inside a round or a form never sees it. The button activates the waiting worker and
reloads that window. Saved work is in IndexedDB, and unsaved input has its recovery rows.
`roadmap.md` §8 and `deployment.md` «Publishing a new build» say the same. Test:
`services/pwa/appUpdate.test.ts`.

### P-15

**Cancelling a final whose submit is on the wire ignored the server's acceptance.** Low.
`queueFormDraftDiscard` turned any undelivered final into a discard and dropped its
`clientActionId`. `applyFormFinalSyncResult` then ignored the in-flight OK, because its action id
no longer matched. The server kept the filing while the operator had been told «لغو شد»
("cancelled"). Both buttons are shown only for drafts, so this needed a race. It is still closed.

**Fixed.** The cancel reads and writes in one transaction. It answers `'busy'` while
`syncStatus === 'syncing'`, and the page says «ارسال نهایی این فرم در جریان است…» ("the final
submit of this form is in progress…"). Test: `services/sync/formDraftDiscard.test.ts`.

### P-16 — sign-in showed no round until every form's asset directory had downloaded (Medium, fixed 2026-12-13)

Reported for k.sadeghi on the backend's test plant: a slow sign-in and a slow first pickup.
`refreshBoundInbox` published the inbox only after the round merge, the form catalogue, the
operator's filings, the reference lists **and `pullAssetDirectories`**. Form PERF-INSP has an
offline asset field covering the unit's hierarchy, 7,316 assets fetched 100 at a time: 74
sequential requests, every sign-in, because sign-out clears the directory. Fixed in two halves:
the inbox is published first and the directories follow in the background
(`pullDirectoriesInBackground`, one per session), and a page asks for 500 assets (the backend
accepts up to `DIRECTORY_MAX` = 500 since the same date; an older one answers 100). Test:
`inboxSessionRace.test.ts` — the inbox is published while a directory download is still
running. The backend half and the SQL measurements are in its `docs/performance.md`.

### Lint

`npm run lint` (`--max-warnings 0`) failed before this review on two `react-hooks/exhaustive-deps`
warnings in `FormFillPage`. Both are intended: the user dependency reloads the page for a different
session, and the generation counter is what invalidates an in-flight load. They are now marked as
such, and lint passes.

### Verification on 2026-12-06 (December 6 review)

`tsc --noEmit`, `npm run lint` and all 1,705 Vitest cases (14 skipped fixture cases) passed. The
production build passed, and the generated `sw.js` answers `SKIP_WAITING`. The paired backend suite
passed all 3,125 tests, V49 included. Not run: a physical Android tablet, the update notice on a
live nginx deployment, and an offline round trip with the site server disconnected. Run them
before release.

## December 7 implementation

The tablet half of priorities 1 to 9 from the December 6 review. The backend half and the overall
table are in the [paired register](../../backend-offline-first/docs/issue.md#december-7-implementation).
Nothing was committed.

- **R-25, a re-minted attachment id.** `utils/attachmentReference.ts` replaces one id and keeps
  the answer's shape: the captured row and column of a repeating group, a signature's signer and
  hashes, and legacy lists and scalars. `remintTakenAttachment` uses it for rounds and filings
  alike, and parks the file with its bytes when no answer names it
  (`ATTACHMENT_REFERENCE_NOT_FOUND_MESSAGE`). Tests: `attachmentReference.test.ts`,
  `attachmentIdTaken.test.ts`.
- **R-21, the idle tick.** `localWorkVersion` counts writes to the work stores, and the backlog
  report skips a tick that wrote nothing until the session changes, a local deadline passes or the
  hourly resend is due. NFC enrichment reads a round's assets by key. Tests:
  `localWorkVersion.test.ts`, `undelivered.test.ts`.
- **The app build (backend V52).** `__APP_VERSION__` is set by `vite.config.ts` and sent with the
  backlog report; a new build reports once. The panel shows it beside the session. Test:
  `undelivered.test.ts`.
- **A forced password change (backend R-12).** The tablet needs no change: the login refusal (403,
  `PASSWORD_CHANGE_REQUIRED`) carries its Persian message, and the sign-in page shows it.

### Verification on 2026-12-07

`npx vitest run`: 1,720 passed, 14 skipped, none failed. `npx tsc -b` and `npm run lint` are clean. `npm run build` succeeds and stamps the build `1.0.0+20261207.0406`, the value the backlog report now sends as `appVersion`. Not run live against a tablet; the PIN idle lock (R-13), clearing a round by hand (roadmap §42) and excusing a missed round (roadmap §47) wait for a product decision.

## Sync review (backend roadmap §62) — 2026-12-12

The first pass of the review the backend's roadmap §62 makes the current priority: every place
operator work is deleted, the reachability flag, and the bounds of what one sync can store — read
in both repositories, with the fixes run through the suites — and, the same day, the **live
disconnect test** in the browser (*Verification on 2026-12-12* below), which found S-04 and S-05.
The fault-injection matrix is **not run yet**; what is left is listed in that roadmap section.

### S-01 — the server stayed «unreachable» after it came back (Medium, fixed)

**Invariant 6.** `serverReachable` turns false when a request through `apiClient` fails, and only a
later request that succeeds turns it back. On an idle tablet nothing makes that request: the sync
tick sends nothing when nothing is queued, and `useInboxSync` and the device watch both skip while
the flag is false. So after the site server went down and came back, «سوابق بیشتر», plant-wide
asset search and the form list's online actions stayed disabled, and newly assigned rounds stayed
unpulled, until the operator pressed refresh. Found live on 2026-12-08.

**Fix.** `hooks/useServerReachabilityRecovery.ts`, mounted in `AppLayout`: while the network is up
and the flag is false, it asks `/api/health` (`probeServer`, no credentials) at 15 s, 30 s, then
every 60 s (`recoveryProbeDelayMs`), never while the page is hidden, and once more the moment it
becomes visible. A healthy answer writes `true` — only the false → true edge, so a request that
failed or succeeded meanwhile is never overwritten, and the probe never writes `false`. The inbox
pull, the device watch and every gated button already react to the flag. One consequence by
design: with the flag true an access token past its expiry is enforced (`isSessionValid`), exactly
as the first successful request after the outage would have done.
**Test:** `useServerReachabilityRecovery.test.ts`.

### S-02 — unguarded deletes of a round, a filing and a round's files (Low today, data loss when used; fixed)

**Invariant 1.** Three exported functions deleted operator work with no condition at all:
`deleteLogSheet` (`services/storage/index.ts`, exported again by `useLogSheets` as `removeLogSheet`)
deleted a round by local id and left its attachments orphaned; `deleteFormSubmission`
(`formSubmissions.ts`) deleted a filing whatever its state; `deleteAttachmentsForLogSheet`
(`attachments.ts`) deleted every file of a round, waiting uploads included. Nothing in the app
called any of them, so nothing was lost — but the next screen that wanted a «حذف» would have found
a ready-made way to delete the only copy of undelivered work.

**Fix.** All four removed (the last one's own test with it). The one path that may delete a round is the retention purge
(`cleanupLogSheets.ts`, re-checked inside its transaction), and clearing a round by hand is backend
roadmap §42, still undecided. **Test:** the purge's own (`cleanupRetention.test.ts`,
`retentionRoundTrip.test.ts`).

### S-03 — a free-text answer had no length (Medium, security and performance; fixed in the backend)

A `text` / `textarea` answer was checked for presence only, so a client holding the sync
permission could store tens of megabytes, or an object, in one key of `form_data`, read again by
every bundle and report. The server now refuses a free-text answer that is not one string or is
longer than 8,000 characters (`FormDataValidationSupport.MAX_FREE_TEXT_LENGTH`), on rounds and
forms, header and line cells, as `VALIDATION_ERROR`. The tablet stops typing at the same number
(`MAX_FREE_TEXT_LENGTH` in `utils/fieldValidation.ts`, on `DynamicFormField` and both
`LineGroupInput` text inputs), so the refusal is reached only by an older build — and that refusal
is the correct-and-resubmit one, never a lost round. The longest answers measured were 151
characters in a round and 347 in a filing.

### Checked, no finding

- The purge rules for rounds and filings, and the re-check of each inside its own transaction.
- `openDatabase`: a database from a newer build is deleted only when `countUnsyncedWork()` is 0.
- Attachment rows: deleted only for the operator's own delete of a file never uploaded, a delivered
  owner, a confirmed server delete or a 404; a 403-parked file is kept as the only copy.
- Form drafts: deleted only after the server answers `OK` or `NOT_FOUND` to the discard; a transport
  failure keeps the row and its intent.
- The backend bounds: `batchMaxItems` per batch, `LineGroups.HARD_MAX_ROWS` per group, the 64 MB /
  64 KB JSON ceilings, unknown keys stripped on rounds and filings.

### S-04 — a signature read as «changed after signing» when nothing changed, and a real change was missed (Medium, fixed)

**Invariant 4** (what the operator saw is what the server keeps). Found by the live test: a filing
with a photo, a line row and a signature, signed offline and submitted, showed «پاسخ‌ها پس از امضا
تغییر کرده‌اند» on its read-only page while it waited to be sent. The signature was valid.

**Cause.** `SignatureFieldWithVerdict` (`DynamicClassForm.tsx`) read the answers through
`useWatch({ control, disabled: readOnly || !fields.some(f => f.validation?.lookupFilterByParent) })`
— a condition copied from the lookup parent filter, where it belongs. On a form without such a
filter the watch was off, and a disabled `useWatch` keeps the values the form opened with. So the
`localFingerprint` stamped at signing covered the answers the form *opened* with, not the photo and
the row given before signing; the read-only page then compared it with the stored answers and said
stale. The same snapshot meant that, while editing, an answer changed **after** signing never
turned the signature stale — the warning that exists for exactly that case could not fire. Rounds
use the same component.

**Fix.** The watch depends on `readOnly` alone. **Tests:** `signatureVerdict.test.ts` (*the
fingerprint taken at signing must cover the answers given before it* — the false stale, the valid
read-back, and a real change still caught) and `components/forms/signatureWatch.test.ts`, a source
guard on the one line, because the PWA has no DOM test environment. Signatures stamped by an older
build keep their wrong fingerprint until the server's verdict replaces it at the next sync; the
server never read `localFingerprint`, so nothing it holds was wrong.

### S-05 — a final submit still on the device said it had been sent (Low, fixed)

**Invariant 6** (the operator is told the truth about delivery). After an offline final submit the
form page said «این فرم ارسال شده و دیگر قابل ویرایش نیست» ("this form has been sent…") while the
filing was only on the device — only its photo said «در انتظار ارسال». An operator who believes it
was sent may sign out or hand the tablet on. A round in the same state already says «تکمیل شده — در
انتظار ارسال».

**Fix.** `formReadOnlyNotice` (`utils/formReadOnlyNotice.ts`) words the notice from the filing's
`syncStatus`: «ارسال شده» only when `synced`; «ثبت شده و روی همین دستگاه در انتظار ارسال است…» while
`pending` or `syncing`, as a warning; for a failed delivery, that the answers are kept and it will be
sent again; nothing for a refused one, which has its own «اصلاح پاسخ‌ها» alert. The old
`forms.immutable` string is gone. **Test:** `formReadOnlyNotice.test.ts`.

### S-06 — a voided round's photo stayed «در صف ارسال» for ever after a takeover (High, data loss in practice; fixed 2026-12-13)

**Invariant 1** (nothing the operator captured is lost) and **6** (they are told the truth). Found on
sheet 408: operator A picked the round up and finished it offline with a photo; a supervisor
reassigned it and operator B completed it. When A came back online the server recorded A's
submission as a void — correct — and its review page said the photo «هنوز به سرور نرسیده است؛ با
سینک بعدی دستگاه اپراتور ارسال می‌شود». The tablet showed the photo «در صف ارسال» and never sent it.

**Why.** The bundle merge saw the round `SUBMITTED` by B, archived A's work in
`logSheetUserArchives` (the void, `lastSubmitOutcome: SUPERSEDED`) and released the live row
(`localOwnerUserId` cleared), so the live row's owner became B. The upload queue's owner check
(`isAttachmentUploadableByUser`) reads only the live row, so the photo was A's file on B's round:
counted in the pending list, never offered to the upload. The server would have accepted it (backend
V15, `AttachmentService.voidNaming`).

**Fix.** `ownWork` and the 403-parking rule also consult A's archived copy of the round
(`getArchivedLogSheet`, `isArchivedVoidEvidence` in `utils/attachmentOwnership.ts`): voided by the
server, owned by A, and naming this file under the same asset — or the round's own answers when it
has no asset — and field. Nothing else changes: no file of another operator, no unnamed file, no
file of an archive the server has not answered yet; a 403 parks the file with its bytes, as for a
voided live row. No server change. **Tests:** six cases in `attachmentSync.test.ts` («a void the
merge moved into the archive»); three of them fail without the fix.

**On a tablet that already has such a photo**: the next sync after updating the app sends it, and the
panel's void review shows it.

### S-07 — an online final submit kept saying «در انتظار ارسال» until the page was reopened (Low, fixed 2026-12-13)

**Invariant 6.** S-05 made the notice above a final filing follow its `syncStatus`, but the form page
read the filing once, at the submit, while it was `pending`. The sync that delivered it a second
later changed the stored row, not the page, so an operator online saw «ثبت شده و روی همین دستگاه در
انتظار ارسال است…» until they left and came back.

**Fix.** The page watches the filing on screen with `liveQuery` — the route's, or the one a new form
just created (the old subscription watched only the route's id, so a new form had none) — and
`withDeliveryState` (`utils/formReadOnlyNotice.ts`) copies the stored row's delivery fields into the
page: status, `syncStatus`, `syncError`, `lastSubmitOutcome`, `serverId`, `serverStatus`. Only for a
final filing, which the page cannot edit; a draft still takes nothing but `syncConflict`, so an
answer being typed is never overwritten. **Tests:** five cases in `formReadOnlyNotice.test.ts`.

### S-08 — a delivered round read «قابل بازگشایی» in History until the page was reopened (Medium, fixed 2026-12-17)

**Invariant 5.** An inbox pull read the server *before* the batch that delivered the round reached it,
so its answer still said `IN_PROGRESS` with a due date in the future. `markLogSheetDelivered` then set
the round synced and `SUBMITTED`, and the pull's merge, committed a moment later, wrote `IN_PROGRESS`
back (`serverSheetMetadataPatch`, `mergeAssignedBundle`). A synced round that is `IN_PROGRESS` is
exactly what `isReopenedAfterSync` calls a reopened round, so History offered «بازگشایی شده — قابل
ادامه» on a round the server held as submitted. The post-submit pull did not repair it: the in-flight
pull was deduplicated, so the stale answer was reused. Leaving the page and coming back ran a fresh
pull, which is why it «fixed itself».

**Fix.** `services/sync/deliveryOrder.ts` keeps an in-memory sequence. A reader of the server takes a
mark *before* it asks (`markBeforeServerRead`); a delivery records the sequence for its round
(`noteRoundDelivered`, from `markLogSheetDelivered`); a merge skips a round delivered after its mark
(`deliveredAfterRead`) — the inbox merge, the single-bundle refresh and the fill page's open-refresh.
A sequence and not a clock, because the device clock may move. A read with no mark behaves as before,
and a real reopen, read after the delivery, still shows as reopened. **Tests:** four cases in
`deliveryOrder.test.ts`, two of which fail without the delivery note.

### S-09 — a full device showed the browser's own message (Low, fixed 2026-12-17)

**Invariant 4.** An IndexedDB write refused for lack of space surfaced as `QuotaExceededError` or
Dexie's wrapper of it, in English, on the fill pages. `utils/storageError.ts` recognises the error
(the name, Firefox's `NS_ERROR_DOM_QUOTA_REACHED`, the legacy codes 22 and 1014, and a wrapped
`inner` or `cause`) and words it in Persian: the device's space is full, and **do not clear the
app's data**, because that would delete what has not been sent. Used on every save path of the round
and form pages, the attachment field and the round list. **Tests:** `storageError.test.ts` (5).

### S-10 — a manual sign-out did not say what was still unsent (Low, fixed 2026-12-17)

**Invariant 6.** Nothing is lost at sign-out — the work stays on the device and is sent at that
operator's next sign-in — but an operator handing the tablet over had no way to know it. The sidebar's
sign-out now counts what is unsent (rounds and archives, forms, files, NFC reports — the same
`wipeInventory` the wipe report uses) and, if anything is, asks first in «خروج با کارهای
ارسال‌نشده», saying how much and that signing out deletes nothing. **Tests:** `SignOutDialog.test.ts` (3).
**Since 2026-12-31** (backend roadmap §81) the dialog counts the person's own work only; see `docs/sync.md`, «Whose unsent work is said to whom».

### S-11 — a form's final submit had no confirmation (Low, fixed 2026-12-17)

A final submit cannot be undone by the operator — only a supervisor's reopen makes the filing
editable again — but one tap sent it. The form page now validates first, exactly as before, and only
then asks in «ارسال نهایی فرم» (`components/forms/FinalSubmitDialog.tsx`), which also says that an
offline submit goes out at the next connection. The submit itself re-validates after the
confirmation, so an answer changed behind the dialog is still checked.

### S-12 — deleting an asset deleted the field data recorded against it (High, data loss; fixed in the backend 2026-12-17)

**Invariant 1, server half.** Four tables recorded against an asset reference it `ON DELETE CASCADE`:
form readings (`form_parameter_readings`), alarms, asset condition events and maintenance needs.
The master-data delete refused an asset that rounds or status requests named, but not one these
named, so deleting it silently removed the readings and history with it. `AssetFieldRecords.existFor`
now joins the guard; the panel tells the administrator to deactivate the asset instead. **Tests:**
`MasterDataDeleteIntegrationTest.anAssetWithARecordFromFieldDataIsNotDeletedWithIt`,
`MasterDataDeleteServiceTest.anAssetWithFormReadingsOrAlarmsIsKept`.

### S-13 — a reported state of a request to another system could be overwritten (Medium, fixed in the backend 2026-12-17)

**Invariant 3.** The delivery recorded the receiver's answer to the POST in a transaction that read
the request, checked `QUEUED` and saved; the receiver could report `COMPLETED` through the
integration API in between, and the save then put `ACCEPTED` over it. Both writes — and a resend —
now lock the request row first, request before need (backend AGENTS.md #301). The same review
refused a resend once the need is closed, as a press is.

### S-14 — a line-group cell holding `</script>` emptied the group in the panel (Medium, fixed in the backend 2026-12-17)

**Invariant 5, panel side.** The panel prints a filing's line rows as JSON in a
`<script type="application/json">` block through `th:utext`. A cell an operator typed with
`</script>` in it ended the block, the editor read a cut-off array and showed the group empty, and
the next supervisor save would have stored it empty. `FieldValidationViewHelper.writeJson` now
escapes `<`, `>` and `&` (backend AGENTS.md #300, `FieldValidationViewHelperJsonTest`).

### S-15 — an offline round submit said «ارسال شد» (Low, fixed 2026-12-17)

**Invariant 6, found live.** The round page's own status read «تکمیل شده — در انتظار ارسال», but the
message under it, on the offline branch of `handleSubmit` (`LogSheetFillPage.tsx`), said «Log Sheet
با موفقیت ارسال شد و در صف همگام‌سازی قرار گرفت» — the round wording S-05 had already fixed for
forms. It now says the round is recorded and waiting on this device, and goes out when the server is
reachable. Checked live after the fix.

### S-16 — the same moment showed two different times (Low, fixed 2026-12-17)

**Found live.** `formatDate.ts` pins `Asia/Tehran`; the round identity line, the round list, the form
list and the dashboard's clock used the device's zone. On a tablet whose zone was never set — common
on an Android tablet that never sees the internet — one submit read ۷:۱۷ on the round's page and
۴:۴۷ in History. All five now format in `Asia/Tehran` (`formatJalaliDateTime`, or the zone passed
explicitly). Checked live in a browser running in another zone.

### Verification on 2026-12-17

**Live, browser only** — the production build behind the same switchable proxy (502 when «down»),
backend on the test database `logsheet_perf`, the browser enrolled as a device:

- **A round of four assets** filled with the server down; a reload kept 3/4 answers; the final submit
  showed its confirmation and «تکمیل شده — در انتظار ارسال». With the server back it was delivered in
  **~5 s**, `SUBMITTED` with exactly the values typed. History showed «ارسال شده» at once (S-08).
- **A form filing** with a line row holding `</script>&<b>`, a photo and a signature, all offline.
  Equipment search answered from the offline directory; a reload kept every answer, the photo and the
  signature, with no «changed after signing» (**S-04 re-run live: pass**). The new «ارسال نهایی فرم»
  dialog appeared; «انصراف» left the draft editable; the confirmed submit read «در انتظار ارسال». The
  sign-out dialog counted «1 فرم، 2 فایل پیوست». With the server back the filing arrived `SUBMITTED`
  with both files and raised its maintenance need. Reopened in the panel, the line block was escaped
  and the editor showed the row exactly as typed (**S-14 live: pass**).
- **Device check**, browser tab not installed: persistence refused, so the warning stays — as designed.
- **Asset delete** in the panel of an asset named only by two maintenance needs: refused with the
  Persian message, asset and needs kept (**S-12 live: pass**).
- Found S-15 and S-16, both fixed and re-checked live.

Not covered: the APK and a real Android tablet (the native storage text included).

### Verification on 2026-12-12

**Live disconnect test — browser only, not yet the APK or a real tablet.** The production build
(`npm run build`) served from a local static server whose `/api` proxy could be switched to answer
502, as nginx does in front of a stopped backend, while the device kept its network. Backend on a
test database. Two flows:

- **A round.** Filled offline, the page reloaded and the answers were still there; the header said
  «سرور در دسترس نیست»; the final submit left the round «تکمیل شده — در انتظار ارسال». With the
  server back, the S-01 probe turned the flag back on and the batch was delivered **14 s** later; the
  database held the round `SUBMITTED` with the values typed.
- **A form filing** with a line group, a photo and a signature. Equipment search answered from the
  offline directory; draft, photo and signature survived a reload. With the server back it was
  delivered **4 s** later in order — draft, both files, final submit — and the server raised the
  maintenance need its answers named.
- The 8,000-character cap (S-03) is on the text inputs and line cells and not on number fields.

Found: S-04 and S-05 above, both fixed after the run; the fix of S-04 has its tests but has not been
re-run live.

**Fault matrix.** Mapped the same day to the tests that pin each answer (backend roadmap §62,
*Fault matrix*): server down mid-batch, a lost answer, a double delivery, a killed tab, a wrong
clock, two tablets, a reassignment offline, sign-out and update with unsent work, a wipe, and a
definition changed mid-draft all have a test. Two low gaps, not yet issues of their own: a failed
IndexedDB write for lack of space shows the browser's own message, which nothing words as «فضای
دستگاه پر است»; and a manual sign-out does not say how much is still unsent (nothing is lost — it
is sent at that operator's next sign-in). *Both closed on 2026-12-17: S-09 and S-10.*

## December 22 review

A production-readiness pass over both repositories. The server half, with the access, load and replay
results, is in the
[backend register](../../backend-offline-first/docs/issue.md#december-22-review).

### S-17 — the dashboard called a tablet without a server «آنلاین» (Medium, fixed 2026-12-22)

**Found live with the server stopped.** The chip read only the device's network, and «آخرین همگام‌سازی»
("last sync") moved after a purely local clean-up at start, so an operator saw a sync of a minute ago on a
tablet that had reached nothing. The chip now has three states — online, server unreachable, offline — and
the time is the last answer the server gave, with its date. «ارسال‌شده امروز» ("sent today") counted rounds still
waiting on the device; it now says «ثبت نهایی امروز» ("final submissions today").

### S-18 — the final-submit question said nothing about empty assets (Medium, fixed 2026-12-22)

A round with untouched assets was submitted with the same question as a full one. The dialog now counts
them, and says when the server is out of reach that the round stays on this device. It informs and never
blocks: a round may be submitted with gaps. Pinned by `fillPageHints.test.ts`.

### S-19 — five bootstrap requests within a second of sign-in (Low, fixed 2026-12-22)

Sign-in, the inbox and the hourly check each asked before the first answer was stored. A
caller that needs only a fresh-enough copy now joins the pull its own session has in flight; a forced pull
still sends its own, and a pull of another session is never joined. Pinned by `bootstrapLimits.test.ts`.

### S-20 — a saved sync interval waited for the next start (Low, fixed 2026-12-22)

Settings said «ذخیره شد» ("saved") and the old timer kept running. `syncManager.changeInterval` moves it at
once. Pinned by `syncIntervalChange.test.ts`.

**Also**

- «Log Sheet» in the middle of Persian sentences is «لاگ شیت» everywhere, as the server's panel writes it.
- The side menu no longer shows a horizontal scroll bar.
- `i18next` and `react-i18next` were installed and never imported; removed.
- Every variable of the image and the compose file is explained with its default in `docker/.env.example`,
  and memory, processor and process limits can be set there. `dockerEnvExample.test.ts` keeps it so.

### Verification on 2026-12-22

- `npx tsc`, ESLint without a warning, 1,928 Vitest cases and the production build pass.
- Browser, the production build behind a proxy that can stop answering: a round and a filing completed with
  the server unreachable survived a reload and arrived once by themselves; with the site's web server
  stopped too, the installed app opened from its cache in 97 ms with its own font.
- Six screens at 800×1180, 1180×800 and 375×812: first paint 0.11–0.20 s, nothing wider than the screen, no
  console error.
- `npm audit` reports advisories in development tools only; none of them is in the build.
- **Not covered:** the APK, a real Android tablet, NFC and the camera.

## December 24 review

A second pass over both repositories with backend V79, against a real server. The server half is in the backend's
`docs/issue.md`.

### S-21 — a draft save whose answer was lost became a conflict (High, fixed 2026-12-24)

**Found live by dropping the answer of one draft save.** The server had stored it; the tablet's next save carried the
version from before and was refused as somebody else's edit, on a form nobody else had opened. Nothing was lost, but delivery stopped until the operator
compared two copies of their own work. The tablet now sends the ids of unanswered saves. Pinned by `formLostAnswer.test.ts`.

### S-22 — a refused form was visible only in the form history (High, fixed 2026-12-24)

The header and the dashboard counted refused rounds and not forms, so an operator could end a shift believing
everything had arrived. Both now show it. Pinned by `refusedCount.test.ts`.

### S-23 — the final submit used the stored round answers, not the typed ones (Medium, fixed 2026-12-24)

Answers typed in the questions card and not saved with its own button were left out of the submission. They are now read from
the card.

### Known, left as it is

- After a supervisor accepts a refused submission («پذیرش به‌عنوان ثبت اصلی»), the tablet that sent it still shows the refusal it was
  answered with. Nothing on the server's side is wrong; backend roadmap §47 records it.
- Not exercised here: a real tablet, NFC and the packaged APK.

## December 25 review

A read-only code audit of both repositories covering security, data leakage, offline/online sync,
data loss/corruption, and performance — focused especially on features added after the December 6/7
review (backend `V53`–`V80`: data-age ceiling, round excuses, offline session limits, form media
submission, and shared-tablet handovers). The audit itself ran no tests or
builds. Every finding was then checked against the code and, except S-26, fixed on 2026-12-26: see
[Outcome](#outcome-2026-12-26) for what each one turned out to be.

The server half is R-48 to R-56 (and architectural items A-01 to A-06) in the
[backend register](../../backend-offline-first/docs/issue.md#december-25-review).

### Summary (ordered by priority)

Every December 25 finding and architectural item is classified into one primary category
(**Security**, **Data Loss / Sync**, **Performance**, or **Architecture**) with its priority,
fix risk, and estimated implementation effort (including regression tests).

| Priority | Id | Category | Severity | Fix Risk | Est. Effort | Title | Status |
|---|---|---|---|---|---|---|---|
| **P0** | [S-24](#s-24) | **Data Loss / Sync** | High | **Low** (guarded by Vitest merge tests) | 0.5 d | `mergeAssignedBundle` overwrites metadata/assignee on `submitted + pending` rounds; `reset-draft` runs outside a Dexie transaction without re-reading `current` | **Fixed (2026-12-26)** |
| **P0** | [S-25](#s-25) | **Data Loss / Sync** | High | **Low** (localized error classification) | 0.5 d | `ensureDraftAndUploadMedia` returns `'held'` on `403`/`404`/`409` (infinite silent 30 s retry loop); revoking submit permissions hides queued offline rows from badges | **Fixed (2026-12-26)** |
| **P1** | [S-26](#s-26) | **Security** | Medium–High | **Medium** (APK rebuild + live CA test) | 0.5–1 d | Any operator can change `serverUrl` in Settings on a shared APK, and `network_security_config.xml` trusts system CAs alongside `@raw/plant_ca` | **Not a defect**; the APK half is open |
| **P1** | [S-27](#s-27) | **Data Loss / Sync** | Medium–High | **Low** | 0.25–0.5 d | `dataAgeCeiling` treats `pendingDelete` attachments as not at risk and deletes them locally without draining `DELETE /api/attachments/{id}` | **Fixed (2026-12-26)** |
| **P1** | [S-28](#s-28) | **Data Loss / Sync** | Medium | **Low** | 0.25–0.5 d | A refused offline round excuse (`excuseRequest.state === 'refused'`) is invisible to `getRefusedCount()` / backlog and can be purged without warning | **Fixed (2026-12-26)** |
| **P1** | [S-29](#s-29) | **Security** | Medium | **Very Low** | <0.25 d | `SettingsPage.onSubmit` omits `offlineSessionLimit` and `excuseReasons` when preserving server-owned settings from `stored` | **Fixed (2026-12-26)** |
| **P1** | [SA-01](#sa-01) | **Architecture** | — | **Medium** (touches sync/retention wiring) | 2–3 d | Unify offline work queues behind one `LocalWorkAdapter` / Delivery Ledger contract | **Fixed (2026-12-26)** |
| **P1** | [SA-02](#sa-02) | **Architecture** | — | **Medium** (incremental UI/service split) | 3–5 d | Break up oversized pages/files (`LogSheetFillPage` 2,252 LOC, `services/api/index.ts`, `types/index.ts`) and remove direct API calls from pages | Open: when a file is next changed |
| **P2** | [S-30](#s-30) | **Performance** | Low–Medium | **Very Low** | <0.25 d | `getOwnPendingExcuses` rescans the full `logSheets` table every 30 s on a shared tablet when another operator has a pending excuse | **Fixed (2026-12-26)** |
| **P2** | [SA-04](#sa-04) | **Architecture** | — | **Low** | 0.5–1 d | Consolidate HTTP/outcome retry vs refusal classification into one `failureClassifier.ts` backed by server `ErrorCode`s | **Fixed (2026-12-26)** |
| **P2 (Long-term)** | [SA-03](#sa-03) | **Architecture** | — | **High** (live tablet Dexie migration) | ~5 d + field test | Split `logSheets.entries[]` into a dedicated Dexie store (`logSheetEntries`) | Deferred (long-term) |

### Outcome (2026-12-26)

Each finding was read again in the code before anything was changed. The descriptions further down are the
audit's own text, kept as written; where the two differ, this table is right.

| Id | Real severity | What was found, and what was done |
|---|---|---|
| S-24 | High | True, and in one more place: `ensureLocalLogSheet` also rewrote a queued round. `isQueuedCompletion` now guards every write from a server bundle, and `reset-draft` re-reads the round inside the transaction that resets it. A round stranded by the old code, owned by one user and assigned to another, is delivered again after the update, because who may send a round is decided by its owner alone |
| S-25 | High | True. A form whose draft or files are refused with 403, 404 or 409 is now marked refused with the server's reason, and work that waits for a permission the user no longer has is counted: «{{count}} مورد بدون مجوز ارسال». The note about `PASSWORD_CHANGE_REQUIRED` is wrong: only a sign-in answers that |
| S-26 | None for the address, low for the APK | The main claim is wrong. The settings page is open only to a user with plant-wide scope (`PermissionRoute`), not to any operator. What remains is that the APK trusts the system's certificate authorities beside the plant's own; that needs a rebuild and a test on a real tablet, and is still open |
| S-27 | Low | Only an undelivered *deletion* was dropped, and the server's own copy stayed: nothing the operator recorded was lost. A waiting deletion now counts as unsent work, with its warning and its report |
| S-28 | Medium | True. A refused reason for a missed round is unsent work until the operator has seen it: it is counted, it keeps the round on the tablet, and «متوجه شدم» closes it |
| S-29 | Low | True, but the next sync restored the values. Every server-owned setting now comes from one list, `withDeviceSettings` |
| S-30 | Low | The scan is kept until local work changes |
| SA-01 | — | `services/sync/localWork.ts` lists every kind of local work once, with its permission; the header's counters and its badge read it. Whether work is protected from deletion is still decided in five other places, so `localWorkProtection.test.ts` puts a sample of every kind in front of each of them: the pre-wipe inventory, the ordinary purges, the age limit, the header, and a database that cannot be opened. It fails until a new kind, or a new store, has been thought of in all five |
| A-05 | Very low | The tablet's copy of the field rules differed from the server's in ten odd cases, none of which a form can produce today. Both now run the same 134 cases, `field-rule-vectors.json` ([server register](../../backend-offline-first/docs/issue.md#a-05)) |
| SA-04 | — | `services/sync/failureClassifier.ts` gives each HTTP status one meaning; every push lane asks it |
| S-31 | High | Found by a second review on the same day, not by the audit. One form the server failed on (a 500 that repeats for that form), or one file whose removal it refused, ended the pass: every form, draft and file behind it stayed on the tablet, pass after pass, without a word. Only a dead connection or an ended session stops a pass now; the item stays queued, the others go, and after three such passes the header says «سرور یکی از فرم‌ها را پردازش نکرد. فرم در صف مانده و دوباره ارسال می‌شود.» |

**Left as they are, on purpose.** SA-02 is refactoring with no fault behind it, done when one of those files is
next changed. SA-03 changes how unsent rounds are stored on tablets in the field and waits for a reason.

**Verification (2026-12-26).** Vitest: 2,073 passed and 14 skipped in 160 files. Types, ESLint without warnings and the production
build are clean.

**Verification of SA-01 and A-05 (2026-12-26).** Vitest: 2,283 passed and 20 skipped in 160 files; types, ESLint and the build are
clean. On 300,000 random inputs the number field and its verdicts are the same before and after the change. In a real browser with
both servers off, a round (values in the warning and danger bands) and two forms, one with a photograph, were filled, finally
submitted and reloaded, and each reached the server once, 11 seconds after it came back. Not tried: the APK, a real tablet, NFC and
the camera.

Then live, in a browser, with the production build and the real server, whose process was stopped twice while the app was in use:

- a round, a draft, a form and their photographs were made while the server was down, survived a full reload, and arrived 22
  seconds after it was back, once each, with no button pressed;
- S-24: a round completed offline was given to another operator meanwhile. The completion was still sent, the server kept it for
  review, and the second operator continued from the server's values on the same tablet;
- S-25: a form whose unit had been removed was shown as refused with its reason, counted in the header and on the dashboard, and
  was delivered by itself when the unit was back;
- S-28: a refused reason stayed with its message until «متوجه شدم».

**After the second review, the same day.** Vitest: 2,078 passed and 14 skipped; types, lint and the build are clean. Live again:

- S-31: two forms were submitted with the server down, and the server was made to answer 500 for the first of them only. The
  second arrived 14 seconds after the server was back, the header said «خطا در همگام‌سازی», and the first arrived by itself 12
  seconds after the fault was removed;
- in a headless Edge with **nothing** reachable, not even the web host: the app reloaded from its service worker, a claimed round
  was completed, and two forms, one with a photograph, were submitted. They survived another reload and all arrived within 11 seconds
  of the connection, once each. The browser pane of the desktop app does not run service workers, so this check needs a real browser.

**Not tested:** the APK on a real tablet, an NFC chip, the camera (a generated picture was used), and the age ceiling over real days.

### Classification by category (both repositories)

| Category | PWA / APK items | Backend items | Highest priority | Overall fix risk |
|---|---|---|---|---|
| **Security** | [S-26](#s-26) (P1, Med), [S-29](#s-29) (P1, Very Low) | [R-49](../../backend-offline-first/docs/issue.md#r-49) (P1, Med), [R-50](../../backend-offline-first/docs/issue.md#r-50) (P2, Low), [R-51](../../backend-offline-first/docs/issue.md#r-51) (P2, Med), [R-54](../../backend-offline-first/docs/issue.md#r-54) (P2, Low) | **P1** | **Low–Medium** (APK CA verification + localhost webhook/scope compatibility) |
| **Data Loss / Sync** | [S-24](#s-24) (P0, Low), [S-25](#s-25) (P0, Low), [S-27](#s-27) (P1, Low), [S-28](#s-28) (P1, Low) | [R-55](../../backend-offline-first/docs/issue.md#r-55) (P2, Low) | **P0** | **Low** (surgical guards backed by Vitest merge/retention suites) |
| **Performance** | [S-30](#s-30) (P2, Very Low) | [R-48](../../backend-offline-first/docs/issue.md#r-48) (P0, Med), [R-52](../../backend-offline-first/docs/issue.md#r-52) (P2, Low), [R-53](../../backend-offline-first/docs/issue.md#r-53) (P2, Low), [R-56](../../backend-offline-first/docs/issue.md#r-56) (P2, Very Low) | **P0** | **Low–Medium** (`S-30` is trivial; medium risk is on server `R-48`) |
| **Architecture** | [SA-01](#sa-01) (P1, Med), [SA-02](#sa-02) (P1, Med), [SA-03](#sa-03) (P2, **High** — defer), [SA-04](#sa-04) (P2, Low) | [A-01](../../backend-offline-first/docs/issue.md#a-01) (P0, Med), [A-02](../../backend-offline-first/docs/issue.md#a-02) (P1, Med), [A-03](../../backend-offline-first/docs/issue.md#a-03) (P1, Med), [A-04](../../backend-offline-first/docs/issue.md#a-04) (P2, Very Low), [A-05](../../backend-offline-first/docs/issue.md#a-05) (P2, Very Low), [A-06](../../backend-offline-first/docs/issue.md#a-06) (Deferred) | **P0** | **Medium** (safe incrementally; **High** only on deferred `SA-03` Dexie migration) |

### Effort and risk summary (PWA / APK half)

- **P0 Data Loss / Sync (`S-24`, `S-25`):** **~1 working day**, **Low risk**.
- **P1 Security & Sync (`S-26`, `S-27`, `S-28`, `S-29`):** **~1.5–2 working days**, **Low–Medium risk** (test APK TLS against `@raw/plant_ca` on a real tablet before removing system CA trust).
- **P2 Performance (`S-30`):** **<0.25 working day**, **Very Low risk**.
- **Architecture (`SA-01`, `SA-02`, `SA-04`):** **~5.5–9 working days** incremental, **Low–Medium risk**. Defer **`SA-03`** (**High risk** — schema upgrade on live tablets holding unsent offline work).
- **Combined PWA defect remediation (`S-24`–`S-30`):** **~2.5–3.5 working days** (both repos combined for all defects: **~7–11 working days**).

---

### S-24

**Category: Data Loss / Sync · Priority: P0 · Severity: High · Fix Risk: Low (surgical guard + Dexie transaction mirroring `mark-synced`, covered by Vitest merge/handover tests) · Est. Effort: 0.5 d — `mergeAssignedBundle` overwrites `assigneeUserId` on `submitted + pending` rounds, and `reset-draft` runs outside a Dexie transaction.**

*Where.*
- [logSheetSync.ts](../src/services/sync/logSheetSync.ts) — `applyLogSheetBundle` guard (`:109–111`), `reset-draft` branch (`:201–227`), `mergeAssignedBundle` (`:572–640`).
- [sessionContext.ts](../src/services/auth/sessionContext.ts) — `isLogSheetOutboundOwnedByUser` (`:292–299`).

*What.* Two related defects in the bundle merge path:
1. `applyLogSheetBundle` (`:109`) explicitly returns `existing` untouched when `existing.status === 'submitted' && existing.syncStatus === 'pending'` so that only the batch-submit endpoint resolves a queued completion. However, `mergeAssignedBundle` (`:576–640`) runs **immediately after** `applyLogSheetBundle`, re-reads `local` without checking `submitted + pending`, and unconditionally executes `updateLogSheet(local.localId, updates)` — overwriting `assigneeUserId`, `operatorName`, `serverStatus`, `dueAt`, and `syncError`. If `assigneeUserId` is overwritten to another user (for example on a shared tablet where `isolateSheetsNotOwnedBy` was deferred due to a bootstrap failure or during a concurrent handover), `localOwnerUserId` (operator A) and `assigneeUserId` (operator B) disagree, making `isLogSheetOutboundOwnedByUser` return `false` for **both** operators and permanently stranding the queued completion.
2. In `applyLogSheetBundle`, both the `mark-synced` branch (`:229`) and the ordinary refresh branch (`:291`) run inside a Dexie transaction and re-read `current` so an operator save or final submit made during prior `await`s (`mergeBundleContextToDb`, `getSessionUserId`, `archiveLocalWorkBeforeClear`) cannot be clobbered. The **`reset-draft` branch (`:201–227`)** does neither: it archives the stale `existing` snapshot and calls `resetLogSheetToOpenDraft(..., { clearEntryFormData: true })` outside a transaction, so a concurrent entry save or «ثبت نهایی» ("final submit") landing in between is wiped back to an empty draft.

*Fix.*
1. In `mergeAssignedBundle`, add an explicit guard right after reading `local`:
   `if (local.status === 'submitted' && local.syncStatus === 'pending') return` (and ideally perform the post-bundle metadata patch inside the same transaction or return a flag from `applyLogSheetBundle` when the merge was skipped).
2. Wrap the `reset-draft` branch of `applyLogSheetBundle` in `db.transaction('rw', [db.logSheets, db.logSheetUserArchives], ...)` (mirroring `mark-synced`), re-read `current` inside the transaction, re-check `alignLocalWorkflowWithServer(current, serverSheet) === 'reset-draft'`, and archive `current` (not stale `existing`) before resetting.

*Verify.* Vitest regression cases:
- `mergeAssignedBundle` against a local `submitted + pending` round with a different `bundle.sheet.assigneeUserId` must leave `assigneeUserId`, `operatorName`, `serverStatus`, and `syncStatus` untouched.
- Interleaving an operator final submit with an in-flight `applyLogSheetBundle` targeting `reset-draft` must preserve the submitted round and never reset it to an empty draft.

---

### S-25

**Category: Data Loss / Sync · Priority: P0 · Severity: High · Fix Risk: Low (localized error classification and refused-count inclusion) · Est. Effort: 0.5 d — `ensureDraftAndUploadMedia` loops forever on `403`/`404`/`409`, and revoked permissions hide queued offline work from badges.**

*Where.*
- [formSubmitSync.ts](../src/services/sync/formSubmitSync.ts) (`:58`, `:131–154` `ensureDraftAndUploadMedia`).
- [sync/index.ts](../src/services/sync/index.ts) (`:231–237`, `:742–775` `getPendingCount` / `getRefusedCount`).

*What.*
1. When a queued final form has unsent attachments or a signature (or an unknown draft base), `pushPendingFormFinals` calls `ensureDraftAndUploadMedia`, which calls `sendFormDraft(row, signal)`. In its `catch` block (`:148–154`), transient statuses (`0, 401, 408, 425, 429, >=500`) return `'transient'` and `[400, 413, 422]` return `'refused'`, but **HTTP `403`, `404`, and `409`** (including `409 CLIENT_UPGRADE_REQUIRED` when a form gains instructions/calculated fields, or `403` when `POST:/api/forms/drafts` is missing or `PASSWORD_CHANGE_REQUIRED` is active) fall through to `return 'held'`. Line `:58` simply `continue`s without changing `syncStatus`, incrementing `failed`, or recording `syncError` — causing an infinite silent 30-second retry loop with a stuck pending badge and no explanation to the operator.
2. Separately, if an operator queues a form final, NFC fault report, or round excuse offline and their role later loses `PERM_FORMS_SUBMIT`, `PERM_NFC_FAULT_REPORT`, or `PERM_ROUND_EXCUSE`, `executeSync` skips the queue AND `getPendingCount()` returns `0` while `getRefusedCount()` also returns `0` (because the rows remain `syncStatus: 'pending'`, not `'failed'`). The header therefore displays «همگام‌سازی شد» ("synced") while undelivered work sits silently in IndexedDB.

*Fix.*
1. In `ensureDraftAndUploadMedia`, classify `403`/`404`/`409` (non-transient 4xx outside `401/408/425/429`) identically to `pushPendingFormFinals` (`:89`): call `applyFormFinalSyncResult(row.localId, { outcome: isRejectedPayload(err) ? 'VALIDATION_ERROR' : 'DENIED', message: ... })` and return `'refused'` (with a clear upgrade message for `CLIENT_UPGRADE_REQUIRED`), leaving only genuinely in-flight/missing-media states as `'held'`.
2. Surface permission-blocked local queues in the undelivered/refused indicator (or count them in `getRefusedCount()` when owned local `pending` rows exist without the corresponding permission) so the header never claims «همگام‌سازی شد» over undelivered work.

*Verify.* Vitest tests in `formSubmitSync.test.ts` mocking `upsertFormDraft` with `ApiError(403)`, `ApiError(404)`, and `ApiError(409, 'CLIENT_UPGRADE_REQUIRED')` asserting the form transitions to `failed` with a Persian message instead of looping as `pending`; plus a test in `refusedCount.test.ts` for queued work after permission removal.

---

### S-26

**Category: Security (Shared APK · OWASP MASVS-NETWORK / A04 / A07) · Priority: P1 · Severity: Medium–High · Fix Risk: Medium (operational: requires APK rebuild and verifying plant TLS works solely with `@raw/plant_ca` on real tablets before removing system CA trust) · Est. Effort: 0.5–1 d — Any operator can redirect `serverUrl` in Settings on an Android APK, and the APK trusts all system CAs.**

*Where.*
- [SettingsPage.tsx](../src/pages/SettingsPage.tsx) (`:78–115`).
- [deliveryServerUrl.ts](../src/services/settings/deliveryServerUrl.ts) (`:28–35`).
- [network_security_config.xml](../android/app/src/main/res/xml/network_security_config.xml) (`:21–26`).

*What.* In browser production builds, `serverUrl` is locked to `window.location.origin`. Inside the packaged Android APK, however, **any signed-in operator** can open `/settings`, enter an arbitrary `https://` host, confirm the re-authentication prompt (which clears their own session and saves the new `serverUrl`), and leave the shared tablet on the login screen. Because `network_security_config.xml` trusts `<certificates src="system" />` in addition to `@raw/plant_ca`, any server with a publicly trusted TLS certificate passes validation; the next supervisor or administrator who logs in on that shared tablet sends their plaintext Active Directory username and password to that host.

*Fix.*
1. Gate editing `serverUrl` in `SettingsPage` on an administrative permission (or a device setup unlock/PIN) and show a prominent warning banner on `LoginPage` whenever the stored `serverUrl` differs from the build's `VITE_SERVER_URL`.
2. For air-gapped plant deployments where tablets only talk to servers issued by the plant CA, remove `<certificates src="system" />` from `network_security_config.xml` (leaving only `@raw/plant_ca`, or make system-CA trust an explicit build-time opt-in).

*Verify.* Unit test confirming a non-admin operator sees `serverUrl` read-only in the APK delivery; build/config verification of `network_security_config.xml` against the plant CA only.

---

### S-27

**Category: Data Loss / Sync · Priority: P1 · Severity: Medium–High · Fix Risk: Low (aligns `dataAgeCeiling` predicate with `cleanupLogSheets`/`cleanupFormSubmissions`) · Est. Effort: 0.25–0.5 d — `dataAgeCeiling` deletes `pendingDelete` attachment rows without draining `DELETE /api/attachments/{id}`.**

*Where.*
- [dataAgeCeiling.ts](../src/services/sync/dataAgeCeiling.ts) (`:125–127` `isUnsentFile`, `:225–235`, `:506–515`).

*What.* `cleanupLogSheets.ts` and `cleanupFormSubmissions.ts` both check `file.syncStatus !== 'synced' || !!file.pendingDelete` before deleting a parent row so queued server-side deletions are never dropped. In `dataAgeCeiling.ts` (V77), however, `isUnsentFile` is defined as `file.syncStatus !== 'synced' && !file.pendingDelete`. A queued server deletion (`pendingDelete: true`) therefore marks `atRisk = false`, receives no 3-day warning, and is removed by `db.table('attachments').bulkDelete(keys)` when the ceiling triggers (including at app start or on the hourly timer before `drainPendingDeletes` runs). Dropping that row leaves the file orphaned on the server counting against the field's per-field attachment ceiling — reintroducing the `409` dead end documented in `AGENTS.md § Attachments`.

*Fix.* Treat `file.pendingDelete === true` on an attachment whose parent round/form is still open on the server as unsent work in `dataAgeCeiling` (or keep `pendingDelete` rows out of `doomed` until `drainPendingDeletes` has had a chance to run online and only age them past the hard ceiling with `atRisk = true`).

*Verify.* Vitest case in `dataAgeCeiling.test.ts` with a `pendingDelete: true` attachment on a round/form past `maxDataAgeDays`, asserting it is warned/retained rather than silently dropped without notifying the server.

---

### S-28

**Category: Data Loss / Sync · Priority: P1 · Severity: Medium · Fix Risk: Low (additive predicate in refused-count and retention guards) · Est. Effort: 0.25–0.5 d — A refused offline round excuse («نتوانستم انجام دهم») is invisible to refusal counters and can be purged without warning.**

*Where.*
- [roundExcuse.ts](../src/utils/roundExcuse.ts) (`:32–34` `hasPendingExcuse`).
- [excuseSync.ts](../src/services/sync/excuseSync.ts) (`:56–58`).
- [undelivered.ts](../src/services/sync/undelivered.ts) (`:81–83`, `:110–131`).
- [cleanupLogSheets.ts](../src/services/sync/cleanupLogSheets.ts) (`:52`).
- [sync/index.ts](../src/services/sync/index.ts) (`:769–775` `getRefusedCount`).

*What.* When an operator submits «نتوانستم انجام دهم» ("could not do") offline and the server later refuses it (`outcome !== 'RECORDED' && outcome !== 'DUPLICATE'`), `excuseSync.ts` sets `excuseRequest.state = 'refused'`. Immediately:
- `hasPendingExcuse(sheet)` becomes `false`.
- `isUndeliveredRound`, `computeUndeliveredBacklog`, and `getRefusedCount()` all ignore `excuseRequest`, so the header badge reads «همگام‌سازی شد» ("synced") and the panel backlog shows `0`.
- On an expired draft with no readings, `cleanupLogSheets.ts` (`:52`) no longer protects the round, so retention deletes the round and its refused excuse text; `dataAgeCeiling.ts` likewise treats `atRisk = false` and deletes it with no 3-day warning and no purge report.

*Fix.*
1. Add `hasRefusedExcuse(sheet, userId)` in `roundExcuse.ts` and include it in `syncManager.getRefusedCount()` so the header and dashboard alert the operator that their excuse was refused.
2. Include `hasRefusedExcuse(sheet)` in `holdsUndeliveredWork` (for `dataAgeCeiling` warnings) and protect the round in `cleanupLogSheets` under the same retention rule as refused work until acknowledged or replaced.

*Verify.* Vitest tests in `refusedCount.test.ts`, `cleanupRetention.test.ts`, and `dataAgeCeiling.test.ts` for a round holding an `excuseRequest` with `state: 'refused'`.

---

### S-29

**Category: Security (Policy integrity · OWASP A07 / MASVS-AUTH) · Priority: P1 · Severity: Medium · Fix Risk: Very Low (inverts merge order in `SettingsPage.onSubmit` so only device-owned fields override `stored`) · Est. Effort: <0.25 d — `SettingsPage.onSubmit` omits `offlineSessionLimit` and `excuseReasons` when preserving server-owned settings.**

*Where.* [SettingsPage.tsx](../src/pages/SettingsPage.tsx) (`:128–145`).

*What.* `SettingsPage.onSubmit` re-reads `stored = await getSettings()` specifically so a stale form snapshot cannot overwrite server-owned policies updated by a background bootstrap, and explicitly preserves five fields (`attachmentLimits`, `nfcStrictSerialMatch`, `imageAnnotationEnabled`, `nfcManualEntryEnabled`, `deviceRetention`). However, it spreads `...data` (the stale form state) and omits two newer server-owned fields: **`offlineSessionLimit`** (V28 — the offline session lock ceiling) and **`excuseReasons`** (V79). Saving Settings after a background bootstrap enabled or tightened `offlineSessionLimit` silently overwrites it back to disabled/older until the next hourly bootstrap.

*Fix.* Invert the merge in `SettingsPage.onSubmit` to spread `...stored` first and apply **only** the device-owned fields (`serverUrl`, `syncIntervalMs`, `nfcMode`, `screenOrientation`) on top, so no future server-owned setting added to `AppSettings` can ever be accidentally overwritten by the Settings form.

*Verify.* Unit test exercising a settings save against a `stored` row containing updated `offlineSessionLimit` and `excuseReasons`, asserting both survive verbatim.

---

### S-30

**Category: Performance · Priority: P2 · Severity: Low–Medium · Fix Risk: Very Low (keys existing memoization on `{ version, userId }`) · Est. Effort: <0.25 d — `getOwnPendingExcuses` scans the entire `logSheets` table every 30 s on a shared tablet when another user has a pending excuse.**

*Where.* [excuseSync.ts](../src/services/sync/excuseSync.ts) (`:30–39`).

*What.* `getOwnPendingExcuses` caches `emptyAtVersion` only when `pending.length === 0` across **all** users on the tablet. If Operator A leaves a pending excuse on a shared tablet and Operator B signs in, `pending.length > 0` keeps `emptyAtVersion === null`, causing every 30-second sync tick and every badge refresh during Operator B's shift to call `getAllLogSheets()` and deserialize every sheet and its full `entries` array on the main thread.

*Fix.* Key the memoization on `{ version, userId }` (computed *after* filtering by `userId`), so once a scan proves the signed-in operator has zero pending excuses at the current `localWorkVersion`, subsequent ticks skip reading `db.logSheets` until a write or session switch occurs.

*Verify.* Unit test in `excuseSync.test.ts` with one pending excuse owned by user A while user B is signed in, asserting `getAllLogSheets` is called once across repeated ticks until `localWorkVersion` advances.

---

### Architecture review (2026-12-25)

**Macro verdict: sound.** Local-first Dexie storage, Workbox prompt-mode precaching with offline
fonts/WASM, server-clock offset (`serverNow()`), per-sheet frozen bundles, and shared React code
across browser PWA and Capacitor Android APK fit the air-gapped industrial workflow well.

**Micro verdict: unify offline queue invariants and shrink large page/service modules.** Every new
offline-syncable feature (forms, attachments, `pendingDelete`, round excuses, editor recovery)
currently has to be wired manually into six independent places, and `LogSheet` rows embed entire
`entries[]` arrays in one coarse IndexedDB object — which directly drove [S-24](#s-24),
[S-25](#s-25), [S-27](#s-27), [S-28](#s-28), and [S-30](#s-30). The server half of this review is
`A-01`–`A-06` in the
[backend register](../../backend-offline-first/docs/issue.md#architecture-review-2026-12-25).

#### Summary of architectural items (ordered by priority)

| Priority | Id | Category | Area | Fix Risk | Est. Effort | Title | Status |
|---|---|---|---|---|---|---|---|
| **P1** | [SA-01](#sa-01) | **Architecture** | Sync architecture | **Medium** (touches sync/retention wiring) | 2–3 d | Unify offline work queues behind one `LocalWorkAdapter` / Delivery Ledger contract | **Fixed (2026-12-26)** |
| **P1** | [SA-02](#sa-02) | **Architecture** | Modularity / Layering | **Medium** (incremental UI/service split) | 3–5 d | Break up oversized pages/files (`LogSheetFillPage` 2,252 LOC, `services/api/index.ts` 1,250 LOC, `types/index.ts` 1,142 LOC) and remove direct API calls from pages | Open: when a file is next changed |
| **P2** | [SA-04](#sa-04) | **Architecture** | Error classification | **Low** | 0.5–1 d | Consolidate HTTP/outcome retry vs refusal classification into one `failureClassifier.ts` backed by server `ErrorCode`s | **Fixed (2026-12-26)** |
| **P2 (Long-term)** | [SA-03](#sa-03) | **Architecture** | IndexedDB schema | **High** (live tablet Dexie migration) | ~5 d + field test | Split `logSheets.entries[]` into a dedicated Dexie store (`logSheetEntries`) | Deferred (long-term) |

#### SA-01

**Category: Architecture · Priority: P1 · Fix Risk: Medium (touches central sync, badge, and retention wiring; mitigate with full Vitest regression suite) · Est. Effort: 2–3 d — Unify offline work queues behind one `LocalWorkAdapter` / Delivery Ledger contract.**

*Where.* [sync/index.ts](../src/services/sync/index.ts), [sessionContext.ts](../src/services/auth/sessionContext.ts), [undelivered.ts](../src/services/sync/undelivered.ts), [cleanupLogSheets.ts](../src/services/sync/cleanupLogSheets.ts), [cleanupFormSubmissions.ts](../src/services/sync/cleanupFormSubmissions.ts), [dataAgeCeiling.ts](../src/services/sync/dataAgeCeiling.ts), and `wipeInventory`.

*Why it matters.* Every outbound-syncable data kind (`logSheets`, `logSheetUserArchives`, `formSubmissions`, `attachments`, `pendingDelete`, `nfcFaultReports`, `excuseRequest`, `editorRecovery`) currently duplicates ownership, pending/refused counting, purge protection, and data-age classification across six separate modules. Missing even one registration causes silent data loss or invisible stuck work (exact root cause of [S-27](#s-27) and [S-28](#s-28)).

*Refactor.* Define a single typed `LocalWorkAdapter` interface (`countPending(userId)`, `countRefused(userId)`, `holdsUndelivered(userId?)`, `isProtectedFromPurge`, `collectAgingItems`, `sync(signal)`) registered once per offline domain. `SyncManager`, header badges, `undelivered.ts`, retention purges, `dataAgeCeiling`, and `SignOutDialog`/`wipeInventory` all iterate that single registry so TypeScript enforces completeness for every future offline feature.

#### SA-02

**Category: Architecture · Priority: P1 · Fix Risk: Medium (UI state/hook extraction in a 2,252-LOC page; extract one hook per PR) · Est. Effort: 3–5 d incremental — Break up the largest frontend files and remove direct API calls from pages.**

*Measured sizes (2026-12-25):*
- [LogSheetFillPage.tsx](../src/pages/LogSheetFillPage.tsx) — **2,252 lines**
- [services/api/index.ts](../src/services/api/index.ts) — **1,250 lines**
- [types/index.ts](../src/types/index.ts) — **1,142 lines**
- [DynamicClassForm.tsx](../src/components/forms/DynamicClassForm.tsx) — **1,057 lines**
- [AttachmentFieldInput.tsx](../src/components/forms/AttachmentFieldInput.tsx) — **975 lines**
- [services/sync/index.ts](../src/services/sync/index.ts) — **871 lines**
- [LogSheetListPage.tsx](../src/pages/LogSheetListPage.tsx) — **840 lines**
- [services/sync/logSheetSync.ts](../src/services/sync/logSheetSync.ts) — **783 lines**

*Refactor.*
1. Extract cohesive hooks from `LogSheetFillPage.tsx` (`useRoundLoader`, `useRoundEntrySave`, `useRoundScanner`, `useRoundSubmit`, `useRoundExcuse`) and move direct API calls out of `LogSheetFillPage.tsx` and `LogSheetListPage.tsx` into `services/` (closing the layering exception noted in `AGENTS.md`).
2. Split `services/api/index.ts` and `types/index.ts` by domain (`logSheets`, `forms`, `attachments`, `auth`, `verification`, `lookups`), keeping barrel re-exports in `index.ts` so existing imports remain unchanged.
3. Add ESLint import-boundary rules preventing `pages/` from importing `services/api/client` directly.

#### SA-03

**Category: Architecture · Priority: P2 (Long-term / Deferred) · Fix Risk: High (runs a Dexie schema migration on live tablets that may hold unsent offline rounds; defer until entry sizes genuinely bottleneck) · Est. Effort: ~5 d + field testing — Move `entries[]` out of `db.logSheets` into a `logSheetEntries` store.**

*Where.* [db.ts](../src/services/storage/db.ts).

*Why it matters.* Embedding 40–300 asset entries plus frozen schemas inside each `db.logSheets` row forces full-sheet serialization on every single asset save, causes main-thread deserialization spikes whenever queues or `dataAgeCeiling` scan `db.logSheets` ([S-30](#s-30)), and widens the read-modify-write contention window between operator edits and inbox bundle merges ([S-24](#s-24)).

*Refactor.* In a planned future Dexie version bump (paired with an idempotent `.upgrade()` migration), move per-asset entries to `logSheetEntries: '[logSheetLocalId+assetId], logSheetLocalId, locallyEditedAt'`. Keep `logSheets` lightweight for list, badge, excuse, and retention queries.

#### SA-04

**Category: Architecture · Priority: P2 · Fix Risk: Low (pure helper consolidating existing HTTP status branching) · Est. Effort: 0.5–1 d — One `failureClassifier.ts` across all push lanes.**

*Where.* [formSubmitSync.ts](../src/services/sync/formSubmitSync.ts), [formDraftSync.ts](../src/services/sync/formDraftSync.ts), [attachmentSync.ts](../src/services/sync/attachmentSync.ts), [submitChunks.ts](../src/services/sync/submitChunks.ts), [excuseSync.ts](../src/services/sync/excuseSync.ts).

*Why it matters.* Each push lane currently implements its own ad-hoc `ApiError.status` branching (`[400, 413, 422]` vs `403/404/409` vs `401/408/425/429`), which is how `ensureDraftAndUploadMedia` fell through to `'held'` on `403/404/409` ([S-25](#s-25)).

*Refactor.* Extract one pure `classifyDeliveryError(err, lane)` helper covering transient transport, session expiry (`401`), upgrade required (`409 CLIENT_UPGRADE_REQUIRED`), permission/scope denial (`403`), payload rejection (`400/413/422`), and server-state conflict (`409`), paired with backend [A-02](../../backend-offline-first/docs/issue.md#a-02).

---

### OWASP Mobile & Web assessment (2026-12-25)

A code-verified assessment of the PWA and Capacitor Android APK against **OWASP Top 10 (2021)** and **OWASP MASVS (Mobile Application Security Verification Standard)**. The server matrix is in the
[backend register](../../backend-offline-first/docs/issue.md#owasp-security-assessment-2026-12-25).

| Standard / Control | Rating | Verified controls in code | Remaining gaps & cross-references |
|---|---|---|---|
| **Web XSS & DOM safety (OWASP A03)** | Strong | Zero `dangerouslySetInnerHTML`, `eval`, or `new Function` in `src/`; strict Docker nginx CSP (`script-src 'self' 'wasm-unsafe-eval'`, `connect-src 'self'`, `object-src 'none'`, `frame-ancestors 'none'` in [security-headers.conf](../docker/nginx/snippets/security-headers.conf)); `main.tsx` `innerHTML` uses only static hardcoded strings on DB boot failure. | Ensure systemd/WinSW deployments ship the same `security-headers.conf` (`D-11`). |
| **MASVS-STORAGE (Local data & shared tablets)** | Good (with documented trade-offs) | `android:allowBackup="false"` in [AndroidManifest.xml](../android/app/src/main/AndroidManifest.xml) blocks `adb backup` and cloud backup; sensitive reference lists (`lookupLists`, `lookupItems`, `formAssetDirectory`) are cleared on sign-out and offline lock (`clearUserSessionContext`); per-user isolation on `logSheets`, `formSubmissions`, `attachments`, `nfcFaultReports`, and `editorRecovery`; reference PDFs/images are never persisted to IndexedDB or Cache Storage; remote wipe on revoke (V28). | Bearer JWT and offline work live unencrypted in IndexedDB (`P-09`, relying on Android FBE + screen lock). For higher assurance on shared APK tablets, consider storing the session token via Android Keystore / EncryptedSharedPreferences in a small native plugin. |
| **MASVS-NETWORK (TLS, CA trust, origin binding)** | Needs fix in APK | `cleartextTrafficPermitted="false"` in [network_security_config.xml](../android/app/src/main/res/xml/network_security_config.xml); production mobile builds refuse non-`https://` `VITE_SERVER_URL` ([vite.config.ts](../vite.config.ts#L67-L76)); browser production builds lock API calls to `window.location.origin` ([deliveryServerUrl.ts](../src/services/settings/deliveryServerUrl.ts)); no Workbox runtime caching of `/api/**`. | **[S-26](#s-26)**: Any operator can edit `serverUrl` in APK Settings, and `network_security_config.xml` trusts `<certificates src="system" />` alongside `@raw/plant_ca`, allowing redirection of the next user's AD login on a shared tablet. |
| **MASVS-AUTH (Session & offline policy)** | Good (one regression) | Origin change stops sync and clears the session before saving (`applyServerUrlChange`); offline-session ceiling locks stale sessions without deleting queued work (V28); session-generation guards prevent stale in-flight pulls from leaking across user switches (`R-28`). | **[S-29](#s-29)**: `SettingsPage.onSubmit` omits `offlineSessionLimit` from the preserved `stored` fields, letting a stale Settings form silently overwrite or disable the offline-session lock policy. |
| **MASVS-PLATFORM (WebView, IPC, NFC bridge)** | Strong | `MainActivity` is `singleTask`; `FileProvider` is `exported="false"`; [NfcPlugin.java](../android/app/src/main/java/com/hnp/mfdcs/NfcPlugin.java) uses `enableReaderMode` (preventing intent hijacking / tag re-dispatch to external apps) and normalizes only well-known NDEF text/URI payloads before handing raw bytes to TypeScript; `debuggable` is off in shipping APK builds. | Hardware permissions are optional (`required="false"`), keeping attack surface minimal. |
| **MASVS-RESILIENCE / OWASP A06 & A08** | Moderate | Workbox precaches only bundled local assets (`pdfjs`, `zxing_reader.wasm`, fonts) — zero external CDN calls. | APK is still signed with the `debug` keystore (`docs/apk.md §3`); no SRI attributes on nginx-served `dist/index.html` (`roadmap.md §1`); build-toolchain `npm audit` advisories (`roadmap.md §5`). |

---

## December 26 review (V81, V82 and follow-up)

A read-only code audit of commits `ab87102`, `0a4e184`, and `a9785d5` (PWA) plus `5755cc5`,
`4d020b5`, and `9b31dc0` (backend), verifying the December 25 fixes (`S-24`–`S-31`, `SA-01`,
`SA-04`, `A-05`) and auditing the newly added **V81 tablet clock warning/evidence** and **V82
one-time sign-in code (OTP)** flow.

**S-32 to S-34 were checked against the code and fixed on 2026-12-27**, with no Dexie version bump. Each was real; what was done differently
from the proposal is under *Resolution*. [S-35](#s-35) was found while fixing S-33 and fixed the same day. S-32, S-33 and S-35 reach a
tablet with the next app build.

The server half is R-61 to R-64 in the
[backend register](../../backend-offline-first/docs/issue.md#december-26-review-v81-v82-and-follow-up).

### Summary (ordered by priority)

| Priority | Id | Category | Severity | Fix Risk | Est. Effort | Title | Status |
|---|---|---|---|---|---|---|---|
| **P1** | [S-32](#s-32) | **Security** | Medium | **Very Low** | <0.25 d | `LoginPage` hides the login form when entering `SignInCodeForm` without clearing `password`, leaving the previous user's plaintext password pre-filled on a shared tablet | **Fixed 2026-12-27** |
| **P2** | [S-33](#s-33) | **Data Loss / Sync** | Low–Medium | **Very Low** | <0.25 d | `attachmentSync.ts` `uploadOne` checks only `err.status === 0` instead of `stopsThePass(err)`, hammering the server and marking media `failed` on `401`/`408`/`429`/`502`/`503`/`504` | **Fixed 2026-12-27** |
| **P2** | [S-34](#s-34) | **Security** | Low | **Very Low** | <0.25 d | Non-Docker nginx deployment guide (`docs/deployment.md`) omits `location ^~ /api/auth/otp` rate-limiting added in Docker's `default.conf.template` | **Fixed 2026-12-27** |
| **P2** | [S-35](#s-35) | **Data Loss / Sync** | Low | Low | <0.25 d | An upload that never finishes in 120 s ends every pass at the same file | **Fixed 2026-12-27** |

### Classification by category (both repositories — December 26 follow-up)

| Category | PWA / APK items | Backend items | Highest priority | Overall fix risk |
|---|---|---|---|---|
| **Security** | [S-32](#s-32) (P1, Very Low), [S-34](#s-34) (P2, Very Low) | [R-61](../../backend-offline-first/docs/issue.md#r-61) (P2, Very Low), [R-62](../../backend-offline-first/docs/issue.md#r-62) (P2, Very Low), [R-63](../../backend-offline-first/docs/issue.md#r-63) (P2, Very Low) | **P1** | **Very Low** (localized fixes + nginx doc parity) |
| **Data Loss / Sync** | [S-33](#s-33) (P2, Very Low) | [R-64](../../backend-offline-first/docs/issue.md#r-64) (P2, Very Low) | **P2** | **Very Low** (reuses existing `stopsThePass` helper) |

### Effort and risk summary (PWA / APK half)

- **All December 26 follow-up items (`S-32`–`S-34`):** **~0.25–0.5 working day**, **Very Low risk** (combined with backend `R-61`–`R-64`: **~0.5–1 working day total**).
- **Previously recorded items intentionally still open:** APK system-CA pinning ([S-26](#s-26), requires rebuild and live tablet TLS verification against `@raw/plant_ca`), opportunistic file splits ([SA-02](#sa-02)), and deferred `logSheetEntries` Dexie store migration ([SA-03](#sa-03)).

---

### S-32

**Category: Security (Shared tablet credential hygiene · OWASP A07 / MASVS-AUTH) · Priority: P1 · Severity: Medium · Fix Risk: Very Low (clears `password` in React Hook Form while keeping `username`) · Est. Effort: <0.25 d — `LoginPage` leaves the previous operator's plaintext password inside the hidden form when moving to the one-time code step.**

*Where.* [LoginPage.tsx](../src/pages/LoginPage.tsx) (`:147–149` `useForm`, `:168–175` `onSubmit`, `:285–345` `SignInCodeForm` + hidden login `<form>`).

*What.* When `signIn` returns `result.codeRequired` (HTTP `202 OTP_REQUIRED`), `LoginPage` sets `awaitedCode` and hides the username/password form with `sx={{ display: awaitedCode ? 'none' : 'flex' }}` (comment: *"Kept mounted, so going back from the code finds the name still typed"*). Because `password` is never cleared, the plaintext password remains stored in React Hook Form state and in the hidden `<input type="password">` element.

*Why it matters.* On a shared plant tablet, if Operator A enters their password, reaches the OTP screen, and either taps «بازگشت» ("Back") or walks away and Operator B picks up the tablet (tapping «بازگشت» or arriving back after `OTP_ENDED`), Operator A's plaintext password is still pre-filled in the form — allowing Operator B to submit Operator A's credentials with a single tap (triggering OTP requests as Operator A) or inspect the field value.

*Fix.* Destructure `setValue` (or `resetField`) from `useForm<LoginForm>()` and clear only the password field (`setValue('password', '')`) immediately when `result.codeRequired` is received and inside `SignInCodeForm`'s `onBack` callback, preserving `username` as intended.

*Verify.* Component/unit test on `LoginPage` simulating a `codeRequired` response followed by clicking «بازگشت» (and `codeEnded`), asserting `username` is preserved while `password` is empty (`''`).

*Resolution (2026-12-27).* The password is cleared when the code step opens; coming back needs nothing more, because the hidden field cannot be typed into. Asking for another code does not need the password. The device enrolment step keeps it on purpose ([device-features.md](device-features.md)). Checked in a browser on the built app: «بازگشت» and `OTP_ENDED` both show the name and an empty password. `loginPassword.test.ts` guards the order of the two lines, because the PWA has no DOM test environment.

---

### S-33

**Category: Data Loss / Sync (Transient outage handling / Queue reliability) · Priority: P2 · Severity: Low–Medium · Fix Risk: Very Low (replaces `status === 0` with existing `stopsThePass(err)`) · Est. Effort: <0.25 d — `attachmentSync.ts` `uploadOne` checks only `err.status === 0` instead of `stopsThePass(err)`.**

*Where.*
- [attachmentSync.ts](../src/services/sync/attachmentSync.ts) — `uploadOne` (`:424–445`), compared with `drainPendingDeletes` (`:310`, `:344`).
- [failureClassifier.ts](../src/services/sync/failureClassifier.ts) (`:81–84` `stopsThePass`).

*What.* After `SA-04` and `S-31` introduced `failureClassifier.ts`, `drainPendingDeletes` and `formSubmitSync` were updated to abort the current pass via `stopsThePass(err)` (covering `0`, `401`, `408`, `425`, `429`, `502`, `503`, `504`). However, `uploadOne` still checks only `if (err instanceof ApiError && err.status === 0) return 'aborted'`. When an upload receives `502`/`503`/`504` (server restart or S3 outage), `401` (session expired mid-pass), `408` (timeout), or `429` (rate limit), `uploadOne` calls `markAttachmentFailed(attachment.id, message, false, err.status)` and returns `'failed'`, so `syncPendingAttachments` and `syncPendingFormAttachments` continue uploading every remaining queued photo/video (potentially dozens of 5–20 MB files) into the failing server instead of stopping the pass.

*Why it matters.* Wastes plant Wi-Fi bandwidth and battery during server restarts or brief storage outages, floods the server/proxy with doomed uploads, and stamps every queued attachment with a transient error message instead of leaving them cleanly queued for the next pass.

*Fix.* Replace `if (err instanceof ApiError && err.status === 0)` in `uploadOne` with `if (stopsThePass(err)) return 'aborted'`. Leave genuine per-file `500` (`server-fault`) and non-permanent `403`/`409` on the existing `markAttachmentFailed(..., false, status)` path so one bad file does not block healthy files behind it (`S-31`).

*Verify.* Unit test in `attachmentSync` tests mocking `uploadAttachment` with `ApiError(503)` and `ApiError(401)` across two queued files, asserting the second file is not attempted and the first file is not marked `failed`.

*Resolution (2026-12-27).* The proposed one-line change would have brought S-31 back: a file that gets 504 every time would be met first on every pass and hold back every file behind it, and a file store that is down (503) would hold back filings without any file. So the run of files ends, and also: the reason is still recorded on that file, files with the fewest failed uploads go first (`failedUploads`), and in the form lane only the filing that needs the file waits. 0 and 401 leave the file unmarked and end the pass. No file is ever dropped by any of this. Tests: `attachmentSync.test.ts`, `formMediaOrder.test.ts`; the rule is in [sync.md](sync.md).

---

### S-34

**Category: Security / Operations (Rate limiting parity · OWASP A07) · Priority: P2 · Severity: Low · Fix Risk: Very Low (documentation update for systemd/WinSW nginx configs) · Est. Effort: <0.25 d — Non-Docker nginx deployment guide omits `location ^~ /api/auth/otp` rate-limiting.**

*Where.*
- [default.conf.template](../docker/nginx/templates/default.conf.template) (`:186–192`).
- [deployment.md](deployment.md) (systemd / WinSW nginx configuration example).

*What.* Commit `a9785d5` added `location ^~ /api/auth/otp` under `limit_req zone=pwa_auth` in the Docker nginx template (`default.conf.template`), and backend `docs/deployment.md` notes that installations with custom nginx configs should add the two OTP paths beside `/api/auth/login`. However, the standalone nginx configuration snippet in `offline-first-pwa/docs/deployment.md` does not yet include the `/api/auth/otp` `limit_req` block.

*Why it matters.* Native systemd/WinSW installations configured by copying `docs/deployment.md` leave `/api/auth/otp` and `/api/auth/otp/resend` outside nginx's per-IP auth rate limit (still protected by 192-bit `challengeId` and per-user `MAX_PER_HOUR`, but without proxy-level flood protection).

*Fix.* Add the `location ^~ /api/auth/otp` rate-limited proxy block (matching `default.conf.template`) to the nginx configuration reference in `docs/deployment.md`.

*Verify.* Diff `docs/deployment.md` auth location blocks against `docker/nginx/templates/default.conf.template`.

*Resolution (2026-12-27).* The gap was wider: neither native example limited anything, `/api/auth/login` included. Both now carry the image's limit for all five calls, with the same Persian `429`. Both files were run as documented, on nginx 1.30.8 (Linux) and 1.30.4 (Windows): of 90 sign-in calls at once 34 passed and 56 got `429`, and other `/api/` calls were not limited. `nativeNginxLimit.test.ts` fails when the image limits a path the examples do not. An installed nginx changes only when its administrator copies the blocks. Tablets behind one NAT address share the limit; the guide says how to raise it.

---

### S-35

**Category: Data Loss / Sync (queue order) · Priority: P2 · Severity: Low · Fix Risk: Low · Found and fixed 2026-12-27 — An upload that never finishes in 120 seconds ends every pass at the same file.**

*What.* `apiClient.multipart` gives an upload `UPLOAD_TIMEOUT_MS` (120 s) and reports the timeout as status 0, the same as no link. The row is left untouched, so it keeps its place: a 25 MB video over a link slower than about 1.7 Mbit/s ends every pass, and files behind it, or filings behind its filing, wait until the tablet is on a faster link. Nothing is lost, and this is older than S-33.

*Fix.* Give the timeout its own `ApiError.code`, as `CLIENT_TIMEOUT` does for JSON calls, and treat it as the server's own 408: counted on the file, the run of files ends, only its own filing waits.

*Verify.* A file whose upload always times out, followed by a good one, in both lanes.

*Resolution (2026-12-27).* As proposed. `multipart` now reports its timeout with the code `CLIENT_TIMEOUT`, also on an older WebView that rejects with a plain `AbortError`; a cancelled pass and a dead link do not carry it. The upload is counted on the file, which goes behind the others on the next pass, and in the form lane only its own filing waits. No file is parked or dropped by it. **What stays as it was:** the 120 seconds themselves, so a file too heavy for the link is not delivered until the link is faster. Tests: `uploadTimeout.test.ts`, `attachmentSync.test.ts`, `formMediaOrder.test.ts`; the rule is in [sync.md](sync.md).

---

## December 27 review before production (data loss, corruption and sync)

One more read of the whole data path, tablet to database, for rounds and forms, before the first production
installation. Every item below was first proven by a test that failed, then fixed on the same day. No Dexie
version bump and no migration. The server half of S-38 is [R-65](../../backend-offline-first/docs/issue.md#r-65).

Checked and left as it is: receipts and `DUPLICATE`, kept submissions, late readings, form drafts and finals
with a lost answer, file ownership and quarantine, the retention and age-ceiling purges, the remote wipe, the
database-version guard, and every delete the server can run.

**Run, not only read.** The built app in a real browser against a server and database of its own: a round and
a form with photographs filled with the server gone, the app restarted in between, every answer of the server
lost at least once after it had committed, a completion undone, and two operators on one tablet. One
`COMPLETE`, one filing, one file each, nothing kept twice and nothing missing. The schema was upgraded to V82
from V30, V45, V60, V72 and V78 with those rows in it: no row of field data changed. **Not run:** the APK, a
real tablet, an NFC chip.

| Priority | Id | Category | Severity | Title | Status |
|---|---|---|---|---|---|
| **P0** | [S-36](#s-36) | **Data Loss** | High | «بازگشت به پیش‌نویس» on an undelivered completion empties the round at the next contact with the server | **Fixed 2026-12-27** |
| **P1** | [S-37](#s-37) | **Data Loss** | Medium | A second archive of a round replaces the first | **Fixed 2026-12-27** |
| **P1** | [S-38](#s-38) | **Data Loss / Sync** | Medium | Late readings are not sent again after a passing fault on the server | **Fixed 2026-12-27** |
| **P1** | [S-39](#s-39) | **Data Corruption / Sync** | Medium | A pass goes on after the operator signs out and sends their work under the next one's name | **Fixed 2026-12-27** |
| **P2** | [S-40](#s-40) | **Data Corruption** | Low | Finishing a round, or saving a form, that changed behind the open page | **Fixed 2026-12-27** |
| **P0** | [S-41](#s-41) | **Data Loss** | High | A photograph the server holds leaves the answer when the asset is saved on a tablet without its own copy | **Fixed 2026-12-27** |

### S-36

**«بازگشت به پیش‌نویس» on an undelivered completion empties the round at the next contact with the server.**

*What.* `resetLogSheetToOpenDraft` cleared every `locallyEditedAt`, on the reasoning that the work had already
reached the server. That is true of a delivered round the supervisor reopened, and false of the other two ways
in: a completion undone while offline, and one refused with `VALIDATION_ERROR` and opened for correction. An
entry without the marker loses to the server's copy in the bundle merge, so an operator who walked a round
offline, finished it, took it back to change one value and then came back into range lost every reading. The
progress queue was cleared too, so nothing had gone out before the merge.

*Fix.* The markers go only when the row was `synced`. Otherwise they stay and the readings are queued as
progress. What the server had said about keeping the earlier attempt (`serverKeptAt`, `serverKeepRefusedAt`) is
dropped, because it does not speak for the corrected round. The read and the write are one transaction.

*Tests.* `undoneCompletion.test.ts`; also run in the browser.

### S-37

**A second archive of a round replaces the first.**

*What.* `logSheetUserArchives` holds one row per round and operator, written with a plain `put`. A round is
taken from an operator with unsent readings (archived), comes back to them, they read some more without
restoring, and it is taken again or another operator signs in on the tablet: the second snapshot had only the
later readings, and the earlier ones were gone. It could also replace a completion still waiting for the
server's answer with a draft, which is never sent.

*Fix.* `archiveLogSheetForUser` merges in one transaction. Readings and round answers that only the earlier
archive holds are carried over; this device's own later reading of the same asset wins, a value that came from
the server does not. A completion still waiting stays a completion and gets a new `clientActionId`, because the
server may hold the first one under the old id without the additions. An archive the server already holds is
replaced as before.

*Tests.* `archiveKeepsEarlierWork.test.ts`.

### S-38

**Late readings are not sent again after a passing fault on the server.**

*What.* An expired draft is pushed once per edit, whatever the answer (`lateProgressSentMarker`). The server
answered `ERROR` for a deadlock or a lost database connection as it does for a real refusal, so a fault of one
second was the last it heard of those readings. They stayed on the tablet, counted under «ارسال‌نشده».

*Fix.* The server answers `RETRY_LATER` ([R-65](../../backend-offline-first/docs/issue.md#r-65)); the tablet records nothing for
it and sends again on the next pass. An older server or an older app behaves as before.

*Tests.* `lateWorkRoundTrip.test.ts` («S-38»).

### S-39

**A pass goes on after the operator signs out and sends their work under the next one's name.**

*What.* A request takes the token stored when it leaves. `SyncManager.stop()` aborted only the submit part of a
pass; progress, reasons, form drafts, the files of a pass with nothing to submit, and the immediate pushes had
no signal. With a slow request in flight at sign-out, the next operator signed in and the rest of the first
one's form drafts were created on the server as the second one's. The first operator's own final submit was
then refused for good, because the draft was not theirs.

*Fix.* One signal for the signed-in session, aborted by `stop()` and renewed by `start()`. Every pass and every
immediate push keeps the signal it began with, and the next operator's first pass runs when the old one has
ended.

*Tests.* `sessionEndsMidPass.test.ts`.

### S-40

**Finishing a round, or saving a form, that changed behind the open page.**

*What.* «ثبت نهایی» wrote `submitted` without looking at the stored row. If the round had been completed on the
panel or given to somebody else while the page was open, their readings were queued as this operator's
completion; the server would have kept them for review under the wrong name. And a form finalised in a second
window answered «ذخیره شد» to a save that had stored nothing, and removed what had been typed.

*Fix.* The final submit checks the stored row inside its write, as every other save on the page already does. The
form says the change was not saved and keeps the typed input.

*Tests.* None of its own: both are one check inside an existing write.

### S-41

**A photograph the server holds leaves the answer when the asset is saved on a tablet without its own copy.**

*What.* A media field of a round rebuilt its list of files from the rows this device held. A file with no row
here was dropped from the answer the moment the asset was opened, and the next save sent the shorter list. The
file stayed on the server with no reading naming it, and could later be reclaimed. It took nothing unusual: a
second tablet, a round reopened by a supervisor after the tablet had purged it, a photo added in the panel, or a
round handed over with a colleague's photo in it. The field also said «0 / 3» and «هنوز موردی ثبت نشده است.» for
an answer that named a photo. Found by the live run after backend V83; the defect is older than V83. Forms were
not affected, they already kept such files.

*Fix.* The field keeps every file the answer names unless the operator removes it here
(`fieldReferenceFor`). A file without a local copy is counted, an image is fetched and shown while the server can
be reached, and without a connection the field says it is not on this tablet. Removing it queues the deletion for
the server (`removeServerHeldAttachment`); a colleague's file that has not been sent yet is never touched. Forms
show such a file the same way instead of its id.

*Tests.* `attachmentCapture.test.ts` («S-41»). Live, in a real browser: a photo added beside one the server held, one
deleted from a second tablet, and two rounds reopened twice each, on a new tablet and on the one that delivered
them. Every photo stayed in its reading. A filing with a photo reopened from the panel was continued and sent from another
tablet, with its photo shown and kept.

*What it cannot repair.* An answer that lost a photo before this version is not rewritten. The file's row stays in
the server's `attachments` table, under its round, asset and field, until it is reclaimed.

## December 30 review of offline data integrity and delivery

**Status.** All 16 entries below are open. This review records findings and proposed work only.
The shared table keeps the original review numbers and orders the work by priority. P0 covers
possible loss or misattribution of work, P1 delivery and recovery, P2 local history and compatibility,
and P3 performance and capacity planning. The documentation correction can proceed independently. Each issue has one
detailed entry in its owning repository. Follow the ID to that entry.

**Scope and evidence.** Backend `3289618` and tablet `4877d9e` on `feat/cbm-log-sheet-parameter-rules`.
The backend ran 4,236 tests with Testcontainers PostgreSQL, all passing. The PWA ran 2,337 passing
tests with 20 skipped, including cases requiring server captures. Additional temporary tests used
synthetic records, fake IndexedDB and controlled ordering or simulated responses. They verified
the states described below and were removed. The proposed regression cases remain to be added.
The review did not use production records, a physical tablet, a live outage or a database restore.
An observed local state alone does not establish a production incident. Line numbers refer to
the reviewed revisions. Tablet paths are relative to the PWA root. Backend Java paths start under
`src/main/java/com/hnp/backendofflinefirst/`.

**All sixteen were fixed on 2026-12-31**, the deferred ones included. Each entry below starts with what was done. The live test of that day
found four more, which are fixed too: [S-53](#s-53), [S-54](#s-54), [R-71](../../backend-offline-first/docs/issue.md#r-71) and [R-72](../../backend-offline-first/docs/issue.md#r-72).

| Priority | Review item | ID | Finding | Evidence or reason for deferral |
|---|---:|---|---|---|
| P0 | 1 | [S-42](#s-42) | An offline draft edit can silently overwrite another edit | Reproduced |
| P0 | 2 | [S-43](#s-43) | A draft can be saved while queued for deletion | Reproduced through queue state |
| P0 | 3 | [S-44](#s-44) | Correcting a refused final removes its protection against history refresh | Reproduced |
| P0 | 4 | [S-45](#s-45) | Missing author metadata weakens shared-tablet attribution | Conditional, local selection verified |
| P0 | 5 | [S-46](#s-46) | Finalization can overwrite a newer local save | Reproduced |
| P1 | 6 | [S-47](#s-47) | History can advance past an unapplied server change | Merge reproduced |
| P1 | 11 | [R-66](../../backend-offline-first/docs/issue.md#r-66) | Restoring an older server backup can stall the form history cursor | Restore scenario, code review |
| P2 | 9 | [S-50](#s-50) | A recently delivered form can age out locally too soon | Eligibility reproduced |
| P2 | 10 | [R-67](../../backend-offline-first/docs/issue.md#r-67) | Deleting a mirrored draft leaves stale copies on other devices | Code review |
| P2 | 12 | [S-51](#s-51) | Older rounds can use the current asset class instead of the issued class | Legacy path, code review |
| P3 | 7 | [S-48](#s-48) | Progress has no request splitting | **Deferred.** At most 10 sheets count against the default 500-item cap. The 500 assets are nested inside them. |
| P3 | 8 | [S-49](#s-49) | A reduced server batch cap can stall final delivery | **Deferred.** The tablet splits requests at 20 items, well below the default server cap of 500. Forms go separately. |
| P3 | 13 | [S-52](#s-52) | Repeated full row reads for the pending badge | **Deferred.** With 10 sheets and 10 forms, median counts took under 9 ms in the [site workload test](#site-workload-test-for-s-52). |
| P3 | 14 | [R-68](../../backend-offline-first/docs/issue.md#r-68) | Inbox cost grows with every assigned bundle | Known cost |
| P3 | 15 | [R-69](../../backend-offline-first/docs/issue.md#r-69) | A paginated operational-unit page reads the entire user directory | Code review |
| Docs | 16 | [R-70](../../backend-offline-first/docs/issue.md#r-70) | The README describes a request-wide transaction for mobile batch submission | Verified against code |

### Site workload test for S-52

**Superseded 2026-12-31:** all three are fixed. The measurement below stands.

**Decision at the time.** Keep [S-48](#s-48), [S-49](#s-49) and [S-52](#s-52) open at P3 and defer implementation.
The site expects at most 10 log sheets with 50 assets each and 10 independent forms per tablet at reconnect.
These are workload estimates. The batch comparison uses repository defaults, without verifying live settings.
Revisit S-48 and S-49 if queue sizes or configured limits change, or if requests repeatedly exceed size or time limits.

**Method.** A temporary Vitest test ran the PWA's `countOwnWork` in Node with fake IndexedDB, one operator with
form submission permission, 10 numeric readings per asset and 10 answers per form. No attachments were included.
Each scenario used one warm-up followed by 20 timed calls. For the write scenarios, the test updated one sheet's
`updatedAt` before each call, outside the timer. The counter returned 20 waiting items before delivery and zero
after delivery. The extra history consisted of 100 delivered sheets and 100 delivered forms in addition to the
20 waiting items.

| Stored workload | Before each count | Median (ms) | 95th percentile (ms) | Sheet reading-hook calls per count |
|---|---|---:|---:|---:|
| 10 sheets and 10 forms waiting | No change | 5.83 | 8.69 | 20 |
| 10 sheets and 10 forms waiting | One write | 8.75 | 12.23 | 40 |
| 10 sheets and 10 forms delivered | No change | 4.70 | 8.68 | 20 |
| 10 sheets and 10 forms delivered | One write | 8.41 | 9.50 | 40 |
| Waiting items plus extra history | No change | 43.96 | 57.27 | 220 |
| Waiting items plus extra history | One write | 89.71 | 104.77 | 440 |

**Interpretation.** Dexie reading hooks count materialized sheet rows. Timings cover only local counting.
The badge refreshes every 15 seconds and on sync events. At the expected volume the repeated reads do not
justify a change now. More retained history increased the cost substantially. The default retention window for
delivered work is 24 hours (`src/services/sync/deviceRetention.ts` in the PWA). Check actual stored counts,
including previous shifts, if retention changes or operators notice lag. Reassess on a physical tablet with
representative attachments before drawing conclusions about Android responsiveness or end-to-end sync time.

### S-42

**An offline draft edit can silently overwrite another edit.**

*Fixed 2026-12-31 • P0 • Review item 1 • high, reproduced.*

**Fixed.** The save compares the answers the editor was showing with the stored ones, inside the write transaction and before any
file is touched. If only this device holds the stored version, nothing is written: `FormSaveRefusedError('changed')` carries it, and the page
offers both versions («ذخیرهٔ پاسخ‌های من…» / «استفاده از نسخهٔ ذخیره‌شده»). If the server holds it, the typed answers are saved as a conflict, as before.
Tests: `formLocalIntegrity.test.ts`.

**Evidence.** In `src/services/storage/formSubmissions.ts:248–285`, the change check for two drafts requires a
different server timestamp. Local saves advance the local edit marker but leave that timestamp alone.
`src/utils/formReadOnlyNotice.ts:57–69` does not update the displayed draft answers on every change.

**Reproduction.** Start two editors at {a=0, b=0}. Save {a=1, b=0}, then save {a=0, b=2} from the original
displayed row. The persisted state is {a=0, b=2} without a conflict. The first edit may never reach the server.
Media reconciliation also runs on this path. Actual media loss was not tested.

**Fix and regression.** Compare a local revision or the displayed content digest in the write transaction, before
reconciling files. Keep both versions on conflict. Cover offline, two open windows, one changed attachment, and an
acknowledgement that only advances server metadata.

**Boundary.** [S-40](#s-40) covers an editor whose row was already finalized. Here both copies still have draft
status and the same server base. Compare the displayed local revision with the stored one before any attachment
mutation. For a conflict, keep the newer stored row and the second editor's proposed answers separately. Reopen the
draft after restart and verify that neither side silently wins.

### S-43

**A draft can be saved while queued for deletion.**

*Fixed 2026-12-31 • P0 • Review item 2 • high, reproduced.*

**Fixed.** A draft waiting for its cancel refuses a save and a final submit, and the refusal is **thrown**: a returned row looked like a
saved one. The open editor learns of the cancel by itself. The same failure also happened with **one** window, when the cancel was pressed in
the list and the browser's «back» returned to the editor. Tests: `formLocalIntegrity.test.ts`.

**Evidence.** `src/services/storage/formSubmissions.ts:113–134,248–310`,
`src/pages/FormFillPage.tsx:318–336,454–461`, `src/services/sync/formDraftSync.ts:82–124`.

**Reproduction.** Open a draft twice. Queue discard in one window and save a new value through the other. The save
returns a draft with the new value and pendingDiscard still true. Finalization returns that draft unchanged. The
page can clear recovery and show a success message even though no final was queued. The discard worker deletes the
local draft after OK or NOT_FOUND. The test stopped before that deletion.

**Fix and regression.** Reject a pending discard inside the save transaction. Return distinct saved, queued,
conflict, removed and busy results. Verify a final was actually queued before announcing it. Keep editor recovery
on refusal. Also test a discard acknowledged while a save is in flight.

**Acceptance.** Keep a stale editor open through the queued, acknowledged and failed discard states. A save against
a deleted or pending row must report that the edit was not saved. A deliberate cancellation of the discard, if
supported, must settle the server outcome first. Verify both the displayed message and the actual queue after
restart with an attached photo.

### S-44

**Correcting a refused final removes its protection against history refresh.**

*Fixed 2026-12-31 • P0 • Review item 3 • high, reproduced.*

**Fixed.** A refused final that is opened for correction carries `underCorrection`, with the server's reason, until it is saved. While it
is there the history feed does not replace the answers, the purge leaves the filing alone, and it counts as unsent («نیازمند اصلاح»).
Tests: `formLocalIntegrity.test.ts`; live: «refused by the server can be corrected and is then delivered».

**Evidence.** `src/services/storage/formSubmissions.ts:467–483`, `src/utils/formHistory.ts`
(formHistoryMustKeepLocal), `src/services/sync/formHistorySync.ts:80–93`,
`src/pages/FormFillPage.tsx:177–194,228–230,605–615`.

**Reproduction.** Begin with a server draft. Save different answers offline, finalize and receive VALIDATION_ERROR.
Choose correction. The answers are initially present. Merge a newer server draft from the panel before another
explicit save. The stored local answers are replaced by the panel answers. The correction path clears both edit
markers to prevent automatic resend. A page opened on an already submitted row also starts without a recovery key,
and the correction button only resets the form and submission state.

**Fix and regression.** Separate “keep this local version” from “send this version”. Initialize recovery on
correction, preserve the rejected answers across refresh and restart, and suppress automatic delivery until the
operator explicitly saves.

**Acceptance.** Exercise the “Correct answers” button («اصلاح پاسخ‌ها») after reopening an already rejected filing.
Type a correction, refresh history, close the app and reopen offline. Both the original refused submission and the
latest recoverable input must remain identifiable. A background sync must not automatically resubmit the unchanged
refusal. After a deliberate save, compare the remote version before sending.

### S-45

**Missing author metadata weakens shared-tablet attribution.**

*Fixed 2026-12-31 • P0 • Review item 4 • high if affected rows exist, conditional.*

**Fixed.** A row without an author belongs to nobody: no lane sends it and it is not in anybody's list. A new form without a known author is
refused with a reason. Old rows appear under «فرم‌های بدون ثبت‌کننده», with a title and a time and never an answer; one person claims a filing
with a confirmation, and the server's own history also names its author. Tests: `formLocalIntegrity.test.ts`, `formSync.test.ts`.

**Evidence.** `src/services/storage/formSubmissions.ts:22–28,46–56,185–210`,
`src/utils/formSubmissionVisibility.ts:4–11`. The create path can omit the author when identity is unresolved. Both
the visibility and outgoing ownership checks treat a missing author as a match for any identified user. Unit
filtering and server checks remain separate.

**Verification.** A synthetic pending final without owner metadata was selected by the local queue for two
different user IDs. No cross-user server delivery, actual exposure or affected production row was demonstrated.

**Fix and regression.** Preserve unattributed rows in a recovery state outside ordinary lists and automatic
delivery. Recover provenance from reliable existing records or an authorized review. Keep offline drafts intact
until identity is confirmed. Test old data, interrupted login, owner change and reconnect.

**Scope.** [S-39](#s-39) addressed an in-flight sign-out. This case starts with a stored row whose author cannot be
established. A matching unit alone cannot identify its author. Count affected records without logging answers,
filenames or personal details. Verify that a known owner can still recover their own work and that an unknown owner
never silently becomes the next signed-in operator. Do not repair old rows by assigning the current session ID.

### S-46

**Finalization can overwrite a newer local save.**

*Fixed 2026-12-31 • P0 • Review item 5 • high, reproduced with interleaved calls.*

**Fixed.** `saveAndFinalizeForm` saves what is on the screen and queues it in one transaction. A conflict is saved as a draft and returned as one,
so the page never announces a final that was not queued. Tests: `formLocalIntegrity.test.ts`.

**Evidence.** `src/pages/FormFillPage.tsx:454–461` calls save and finalization separately.
`src/services/storage/formSubmissions.ts:292–317` verifies state but accepts the earlier values again without
checking the saved revision.

**Reproduction.** Save a=10, save a=20 in a second operation, then finalize using a=10 from the first save. The
queued final contains 10. This requires a narrow timing window. It also reproduces when the second edit is based on
the latest draft, independently of [S-42](#s-42).

**Fix and regression.** Use a single atomic save-and-finalize operation or check the exact local revision inside
finalization. Queue the validated stored data and retain newer edits if the revision changed.

**Acceptance.** Pause just after ensureDraft returns, commit the second update and then continue the first
finalization. A stale final must produce no queued action and leave the newer answer and attachment references
intact. With no intervening write, confirm a single action ID survives a timeout, restart and retry.

### S-47

**History can advance past an unapplied server change.**

*Fixed 2026-12-31 • P1 • Review item 6 • medium to high, merge behavior reproduced.*

**Fixed.** The feed's position still moves on, but what the feed said about a filing whose own final is unanswered is kept on the row
(`deferredServerVersion`) and applied after the receipt, unless the receipt is newer. A missing server id or author is taken over at once.
Tests: `formHistoryResync.test.ts`.

**Evidence.** `src/services/sync/formHistorySync.ts:50–59,80–86`,
`src/services/storage/formSubmissions.ts:399–436`, backend `dto/FormSubmitResult.java`. A history page can advance
its checkpoint while preserving a pending local final and dropping the remote details. The delivery receipt
contains a limited set of fields.

**Reproduction.** Merge an APPROVED history record with a verification number while a final is still pending. Then
apply a delayed SUBMITTED receipt with an older timestamp. The local row is synced, SUBMITTED and missing the
verification number. The test exercised the merge and receipt functions. The missed replay follows from the
checkpoint code. A later server change can repair the display.

**Fix and regression.** Keep the latest deferred server version for each pending row or explicitly refetch it after
acknowledgement. Check approval, void, reopen and a normal submitted form with server-computed answers.

**Ordering.** A list refresh or inbox refresh can run while the final request is outstanding. The history
transaction saves its cursor even when the merge keeps only the local row and a server ID. A later pull starting
after that position has no reason to return the same change. Test the full page, checkpoint and acknowledgement
order in both directions. Persist a deferred refresh by stable ID across restart and never overwrite unanswered
work merely to advance the cursor.

### S-48

**Progress has no request splitting.**

*Fixed 2026-12-31 • P3 • Review item 7 • low for this site, deferred.*

**Fixed.** Progress goes through the same `submitChunks` as finished rounds: at most 20 items or about 8 MB in a request, halved on 413,
on a time-out and on a server limit. Each answer is applied as it arrives. Tests: `submitChunks.test.ts`, `progressSync.test.ts`; live: a big queue in pieces.

**Site decision.** No code or configuration change is needed for the reported workload. At reconnect a tablet
holds at most 10 log sheets with up to 50 assets each and 10 separate forms. Even if every asset has changed,
the progress request contains at most 10 sheet items (2% of the default 500-item limit). The 500 asset entries
are nested inside those items. Forms and file uploads travel in separate requests. The site estimate is an
operating assumption, not a limit enforced by the app.

**When to reconsider.** Revisit splitting if the expected backlog approaches the configured sheet limit,
if the site lowers that limit below the backlog, or if progress requests repeatedly time out or receive HTTP 413.
Request size depends on the answers. The backend defaults to 64 MiB of authenticated JSON
(`application.properties:317`), and a proxy can impose a smaller limit. No production payload was measured.
For a capacity check, use 10 drafts with 50 changed entries each and representative answers. Verify a single
10-item progress request, acknowledgement of all changes and separate delivery of the forms and attachments.

**Evidence.** `src/services/sync/progressSync.ts:309–353`, `src/services/api/index.ts:992–1000`,
`src/services/sync/index.ts:583–591`, backend `service/LogSheetService.java:684–694` and
`application.properties:274`.

**Reproduction.** Seed 501 distinct drafts with one dirty entry each. A stub enforcing the default 500-item server
cap observed requests of 501 and 501 on consecutive passes. A rejected progress push leaves local edits in place.
The supervisor may see stale progress. Final delivery is separate.

**If needed later.** Bound progress by count and serialized bytes and apply accepted results per chunk. Keep
per-entry edit markers for edits made in flight. Test 500, 501, a smaller site limit and a mid-pass outage.

**Operational effect.** The sync manager catches the request failure and continues other delivery work. Retrying an
unchanged oversized set repeats the same failure until the set shrinks. Keep this separate from [S-38](#s-38),
which concerns a retryable result for an individual item. Check that a successful first chunk remains acknowledged
when the second fails and that an expired draft retains its unsent marker.

### S-49

**A reduced server batch cap can stall final delivery.**

*Fixed 2026-12-31 • P3 • Review item 8 • low for this site, deferred. Reproduced only with a simulated lower cap.*

**Fixed.** A request above the site's limit answers 400 with the code `BATCH_TOO_LARGE`, before any item is looked at, on all four batch
endpoints. The tablet sends the rest in requests of half the size, so the limit is found once per pass. A 400 without the code is a refusal, as before.
Tests: `submitChunks.test.ts`, backend `SubmitBatchIsolationIntegrationTest`.

**Site decision.** No application change is warranted with the repository defaults. On reconnect, 10 completed
log sheets with 50 assets each count as 10 items at most. The assets are nested in their sheets. The 10 separate
forms are submitted individually (`src/services/sync/formSubmitSync.ts:50–77`). Even a larger queue of finals
is split into requests of at most 20 items. The backend accepts up to 500 by default
(`application.properties:274`, `deploy/app/app.env.example:378`). The live installation was not inspected.

**Configuration check.** The count guard rejects only requests strictly above the configured limit. A limit of
10 therefore accepts 10 sheets, but a separate queue of NFC fault reports could contain more than 10 items.
Final sheets, NFC reports and round excuses all use the 20-item splitter (`src/services/sync/index.ts:377,533`
and `src/services/sync/excuseSync.ts:112`). Keep `APP_SYNC_BATCH_MAX_ITEMS` at its default or at least 20 for
those queues. Revisit this issue if a deployment requires a lower cap or the tablet's chunk size increases
beyond the server limit. Progress uses a separate path covered by [S-48](#s-48).

**Evidence.** `src/services/sync/submitChunks.ts:21–55,119–158`, backend `service/LogSheetService.java:174–184`.
The tablet sends up to 20 items. An HTTP 400 for excess count follows the generic refusal path.

**Reproduction.** With a simulated limit of 10, eleven queued records were sent as 11 twice with zero delivered.
The default 500 cap does not cause this case.

**If needed later.** Communicate the limit or use a structured size error. Split only a recognized limit
response. Retain the single-item error and do not recursively split unrelated validation failures.

**Scope.** The count guard runs before the backend processes any item. A request of 11 small records fits the
tablet's byte limit but exceeds a site cap of 10. HTTP 413 and client timeout already have separate handling. A
generic 400 may have other causes. Simulate an older server without limit metadata and verify the UI reports the
blocked queue without marking any record delivered or minting replacement action IDs.

### S-50

**A recently delivered form can age out locally too soon.**

*Fixed 2026-12-31 • P2 • Review item 9 • medium, reproduced.*

**Fixed.** The window of a filing starts at its **final** delivery: a change from draft to final takes the new time, and a later review does
not lengthen it. Tests: `formHistorySync.test.ts`.

**Evidence.** `src/services/sync/formHistorySync.ts:120–132,158–162`,
`src/services/sync/cleanupFormSubmissions.ts:13–14,33–44,75–84`.

**Reproduction.** Import a draft, then merge its final state 60 simulated days later with a fresh server delivery
time. With a 30-day window, the cleanup predicate immediately reports eligible because it prefers the previous
draft's syncedAt. The server copy remains. The test checked eligibility, not physical deletion.

**Fix and regression.** Reset retention on transitions from draft to final using the final delivery timestamp.
Avoid extending the window for every unrelated review. Test reopening and re-finalizing.

**Acceptance.** Cover a draft created locally, a mirrored draft from another device and a reopened filing. Verify
the cutoff immediately before, at and after the configured retention window. Keep pending attachments, edits and
conflicts protected. A cleanup should remove the eligible local copy only after the actual final retention period.

### S-51

**Older rounds can use the current asset class instead of the issued class.**

*Fixed 2026-12-31 • P2 • Review item 12 • medium, conditional code review.*

**Fixed.** `fillGapsFromAssets` takes the class the round was issued with and fills only what a bundle left out. It is wider than first
written: the class also chooses the instructions and the documents of a **current** round, so an asset moved to another class changed those too.
Tests: `roundEntryGaps.test.ts`.

**Evidence.** `src/pages/LogSheetFillPage.tsx:153–177,220–224,405–420`, `src/utils/sheetFieldDefinitions.ts:25–47`,
backend `service/AssetEntryService.java:74–88`. The NFC enrichment function overwrites the in-memory class with the
current shared asset's class. Older sheets without entrySchema use that class to filter their own frozen
definitions. A later class change for the same asset can hide or mismatch fields. Current per-asset entrySchema
protects field selection in that newer format. This review did not reproduce a lost server reading.

**Fix and regression.** Prefer the issued entry class and backfill only absent values. Load two bundles for the
same asset before and after a class change, then reopen the first offline and compare fields, layout and documents.

**Acceptance.** Use two classes with disjoint keys and distinct limits. Keep an older sheet with its issued class
and frozen definitions, then populate the shared asset cache from the later bundle. Verify offline rendering and
validation against the original class before and after a save. Also cover an entry with no stored class and a
current sheet using the per-asset schema.

### S-52

**Repeated full row reads for the pending badge.**

*Fixed 2026-12-31 • P3 • Review item 13 • low for this site, deferred.*

**Fixed.** Each store is read once for both numbers, forms are read by their `syncStatus` index, and two callers at one moment share one read
of the excuses. **No Dexie version was added**: an index on a copy of the row's state is one more thing that can disagree with the row, and the
measured cost did not justify it. Tests: `refusedCount.test.ts`.

**Site decision.** The [site workload test](#site-workload-test-for-s-52) found median times below 9 ms for the
expected 10 sheets and 10 forms, including after a write. Keep the larger measurement below as a comparison
if the tablet starts holding more history.

**Evidence.** Tablet `src/hooks/useSync.ts:39–47,87–88`, `src/services/sync/localWork.ts:52–59,95–108`,
`roundQueue.ts:21–32`, `excuseSync.ts:40–70` in the same sync folder. Waiting and refused counts independently load
submitted sheets. On a cold cache the two reason checks can each load all sheets before either updates the cache.

**Measurement.** With 200 synthetic delivered sheets, 100 small entries per sheet and a known session user ID, one
countOwnWork call triggered 800 Dexie reading-hook callbacks, then 400 and 400 with unchanged data. Times were
approximately 216, 86 and 92 ms in Node with fake IndexedDB. These numbers represent row materializations in this
fixture, not physical disk reads or Android latency. The hook schedules a refresh every 15 seconds and also reacts
to events.

**If needed later.** Share a single submitted-row read across both counters, share in-flight reason scans, and
consider compact owner/status metadata for counts. Keep idempotency-key creation in the actual delivery path.
Measure on a target tablet with mixed users, archived rounds, attachments and a week of activity.

**Method and acceptance.** The counts were collected with a Dexie reading hook around one countOwnWork call at a
time. No attachments or outstanding work were needed to see the repeated reads. Compare cold refresh, unchanged
refresh and a refresh after one edit. Check waiting, refused and permission-blocked totals against the existing
rules, including after switching users. Keep the results correct before setting a performance budget on plant
hardware.

### S-53

**A draft made on another tablet was counted as this tablet's unsent work.**

*Fixed 2026-12-31 • P2 • found by the live test.*

A draft pulled from the history feed was stored without `draftSyncStatus`, which reads as «not sent». The badge, the sign-out warning and the
panel's count named work the server already had, and it never went away. A new row from the feed is now marked delivered, and
`holdsUndeliveredAnswers` recognises the rows older builds left. Tests: `serverDraftIsDelivered.test.ts`.

### S-54

**A colleague's sign-in left a copy of a round that counted as unsent for good.**

*Fixed 2026-12-31 • P2 • found by the live test.*

When another person signs in, the first person's unsent readings are archived. The first person came back, the readings were delivered from the round
itself, and the archived copy kept its marks: the sign-in page, the sign-out dialog and the panel went on saying that somebody's work was waiting. A
delivery now settles the same edits in the archive (`settleArchivedEdits`), reading by reading, and only those as old as what was sent. For copies left
by older builds `isArchiveAlreadyDelivered` compares with the round. A reading that exists in the copy alone still counts. Tests:
`progressSync.test.ts`; live: «forgets that a reading was waiting…».

### Verification of 2026-12-31

Backend: 4,264 tests, no failure, and the 18 files of `src/test/js`. PWA: 2,425 tests passed and 48 skipped, because they need a running server or its captures; of those, the 28 live
scenarios were run on their own against a server and its PostgreSQL, and passed, on a new database and (27 of them, before the last one was added) after a real backup, restore and
restart. **Not done:** the APK on a physical tablet, a real camera and microphone at the new quality levels, and an upgrade of a copy of the production database.

---

## V89 review for the first tablet rollout

**Decision on 2026-12-31.** No tablets are in production. All receive the current build on first install.
Plan for **at most 20 completed records offline per tablet in total**, including both forms and log sheets,
then a sync of the whole backlog. The earlier estimate of up to 50 assets per round still applies.
Twenty rounds could therefore carry 1,000 asset entries. A form travels through its own draft and final
requests. The round queue groups at most 20 sheets and targets 8 MiB per chunk
(`src/services/sync/submitChunks.ts`). The backend default of 500 counts sheets per batch.
Keep those limits. Measure file uploads, payload bytes and simultaneous reconnects separately.

**Scope.** Backend `739dc24` (V85–V89) and PWA `79548ee`. The table preserves the original review
numbers in revised priority order. The API row records the separate integration concern. Follow each ID
to its owning repository. These entries describe open risks and proposed checks. The verification above
belongs to the earlier fixes. The evidence here comes from code review and isolated Node simulations
with synthetic data and mocked dependencies. Live PostgreSQL, actual network failures, production
settings and physical tablets remain unverified for this review.

**P1** covers correctness before rollout or before enabling the affected integration. **P2** covers
follow-up work with a recovery path or a narrower trigger. **P3** records deferred work and its
reassessment trigger. A single record can race with a refresh, expose a secret or trigger a duplicate.
The queue cap reduces volume-related risk. The clean install removes the immediate mixed-version case.

**Fixed on 2027-01-02:** R-73 to R-78 and S-55 to S-59 (backend V90); R-79 to R-84, S-60 and S-61 (backend V91), and S-62, found in the check after them. Each entry says how.
The original cases are closed. The [V91 follow-up](#v91-follow-up-review-of-2027-01-02) found additional recovery and paging cases, since fixed.

| Priority | Original | ID | Finding | Reason for this priority |
|---|---:|---|---|---|
| P1 | 1 | [S-55](#s-55) | A late inbox response can undo a saved reading | One asset suffices. The simulated final payload reverted from 82 to 65. |
| P1 | 5 | [R-73](../../backend-offline-first/docs/issue.md#r-73) | An obsolete status request can still change an asset | One supervisor decision can leave the wrong request eligible. |
| P1 | 2 | [R-74](../../backend-offline-first/docs/issue.md#r-74) | A queued request can reach a different destination with retained credentials | Before enabling outbound delivery. One queued request can expose data. |
| P1 | 3 | [S-56](#s-56) | A lost response followed by a restart can duplicate a work order | Before enabling tablet buttons. A restart lost the request ID in simulation. |
| P1 | 8 | [R-75](../../backend-offline-first/docs/issue.md#r-75) | Resending a disabled button can skip its role restriction | Before enabling panel resends. Disabling a button can broaden access. |
| P1 | new | [S-61](#s-61) | A restored server empties the delivered rounds a tablet still shows | Fixed 2027-01-02. |
| P3 | new | [S-62](#s-62) | The clean-up of old files could drop the bytes of one just queued again | Found and fixed 2027-01-02. |
| P2 | 6 | [S-57](#s-57) | A draft can be queued while the sign-out warning says it is delivered | Reproduced. The next sync can recover it if the tablet retains it. |
| P2 | 7 | [S-58](#s-58) | A hidden capture can remain pending indefinitely | Reproduced. Media size and retention drive the cost even with few forms. |
| P2 | 10 | [R-76](../../backend-offline-first/docs/issue.md#r-76) | Restoring or rejecting a reading can hide an outdated request | Affects the warning shown during review. |
| P2 | 11 | [R-77](../../backend-offline-first/docs/issue.md#r-77) | An old request can use new response rules | Requires an edit during a delay or before a resend. |
| P2 | 9 | [R-78](../../backend-offline-first/docs/issue.md#r-78) | Service DEBUG logs can include confidential header values | Service logging defaults to INFO. Fix before diagnostic logging with live secrets. |
| P2 | 12 | [R-79](../../backend-offline-first/docs/issue.md#r-79) | Restoring the same backup twice can reuse IDs | Fixed 2027-01-02 (V91). |
| P2 | 13 | [S-59](#s-59) | A clock rollback can hide an unsent edit on another asset | Requires an earlier late receipt and non-monotonic edit times. |
| P2 | API | [R-80](../../backend-offline-first/docs/issue.md#r-80) | Completion windows can miss subsequent approvals or corrections | Fixed 2027-01-02 (V91). |
| P3 | 4 | [R-81](../../backend-offline-first/docs/issue.md#r-81) | Inbox compatibility checks differ from claim and bundle | Fixed 2027-01-02. |
| P3 | 14 | [R-82](../../backend-offline-first/docs/issue.md#r-82) | Unchanged bundles still cost server work | Measured and closed 2027-01-02. |
| P3 | 15 | [R-83](../../backend-offline-first/docs/issue.md#r-83) | Record actions load their entire request history | Fixed 2027-01-02. |
| P3 | 16 | [S-60](#s-60) | Counting unsent work scans local stores | Fixed 2027-01-02. |
| P3 | 17 | [R-84](../../backend-offline-first/docs/issue.md#r-84) | A batch lease can expire before its last delivery | Fixed 2027-01-02. |

**Installation checks carried forward.** Verify APK trust policy on the newly installed tablets
([S-26](#s-26)). The Android build trusts both system and plant CAs. Check the effective deployment
values of `APP_SECURITY_ENFORCE_PRODUCTION_CONFIG`, `SERVER_SERVLET_SESSION_COOKIE_SECURE` and
`APP_ALARM_WEBHOOK_REQUIRE_ALLOWED_HOSTS`. Their source defaults are false. Live values are unknown.

**Reading the entries.** Backend Java paths start at `src/main/java/com/hnp/backendofflinefirst/`.
A bare filename follows the preceding directory. All proposed checks below are acceptance criteria
for future fixes. The companion register contains the other side of the shared table.

### S-55

**A late inbox response can undo a saved reading.**

*P1 · Fixed 2027-01-02 · Original item 1*

**Observed in isolation.** An inbox read starts with temperature 65. The operator saves 82 and the
progress response arrives first. `applyProgressOutcome` clears the matching local edit marker. The
older inbox then finds a clean entry and restores 65. With the next refresh still pending, the operator
finishes the round. In a controlled run of `pushPendingLogSheetProgress`, `mergeEntriesPreservingFormData`
and `toBatchPayload`, progress carried 82 and the final carried 65. The backend can accept the older
nonempty value and keep 82 as a revision. This can change the active reading, reports and alarms.

**Fixed.** Accepted progress is ordered like an accepted final: a bundle asked for before the delivery keeps the delivered reading, clear or round answer
(`deliveryOrder.ts`). The order lives in memory, without a server revision per entry. What it cannot see, another tab or a restart between the two, is caught by the
server: a value equal to a reading that was replaced, with that reading's own times, is a returning old copy and changes nothing (`StaleReadingIntegrationTest`).
Tests: `lateBundleAfterProgress.test.ts`.

**Proposed fix.** Extend delivery ordering to accepted progress. Persist a server revision for each
entry, including clears, and compare it when merging a bundle. Send the base revision with edits and
return per-entry conflicts on stale writes. Preserve dirty values for review. The existing
`sheetFormDeliveredAt` protects sheet questions only. Cover older bundles with a fresh read when
ordering is ambiguous. Keep the final action ID stable across retries.

**Check.** Delay a full inbox and a cached unchanged reply across progress acceptance. Finalize before
another pull and assert 82 on the tablet, in the final payload and in the database. Repeat with a
deliberate clear, an intervening supervisor edit and a restart.

**Code.** `src/services/sync/progressSync.ts:287`, `mergeLogSheetBundle.ts:193`, `logSheetSync.ts:410,739`
and backend `service/LogSheetService.java:571,1853`.

### S-56

**A lost response followed by a restart can duplicate a work order.**

*P1 · Fixed 2027-01-02 · Original item 3*

**Observed in isolation.** The server receives request A and the response is lost. A page reload
destroys the module-level `unanswered` map. Retrying the same work order generated B in a simulated
module reload. The server deduplicates by request ID. With `oneOpen` disabled, or after the first
request closes, two IDs can produce two orders. The test established different IDs. Actual order
creation depends on the receiver and button settings.

**Fixed.** The id of a press is written to the device before it is sent, per site, person, record and button, and stays until the answer is known
(`pendingPresses.ts`). Opening the record afterwards says which earlier press was made and which never arrived; pressing again repeats the same id. A device that cannot
write it down sends nothing. Only the id is stored, no answers, so changed answers need no comparison: the record is read first and an earlier request is shown instead.
Tests: `recordActions.test.ts`.

**Proposed fix.** Persist the pending confirmation before the POST, scoped to site, user, subject,
record and action. Retain the UUID and a digest of the submitted answers. After reopening, check
the original receipt online. Show the prior result or offer an explicit retry of the same intent
with the same ID. Require confirmation for changed answers. Keep the online-only button policy.

**Check.** Drop the reply after commit, restart, sign in as another operator and then return as the
original operator. Verify one server request and one receiver event for both settings of `oneOpen`.
Also test a request that never reached the backend.

**Code.** `src/utils/recordActions.ts:33`, `src/components/common/RecordActionsPanel.tsx:157`
and backend `service/outbound/OutboundRequestService.java:182`.

### S-57

**A draft can be queued while the sign-out warning says it is delivered.**

*P2 · Fixed 2027-01-02 · Original item 6*

**Observed in isolation.** A draft edit at marker 100 is in flight. A second save advances
`locallyEditedAt` to 200. The first receipt sets `draftSyncStatus` to `synced` while `draftSyncedAt`
stays at 80. The actual queue predicate returned true and `holdsUndeliveredAnswers` returned false.
The sign-out dialog and device inventory can miss the second edit. On a disconnected device the age
ceiling can classify it as a clean draft and omit the warning and loss report. A later sync can
still send it if retained.

**Fixed.** A receipt that covers an earlier edit leaves the form pending, and sign-out, the inventory and the age limit ask the same question as the queue.
Tests: `formUnsentAndUnused.test.ts`.

**Proposed fix.** Record the acknowledged server base and mark the draft pending whenever the
receipt covers an earlier edit. Share one dirty-edit predicate across the queue, inventory,
retention and sign-out, preserving the handling of older clean server drafts and conflicts.

**Check.** Pause receipt A, save B, release A and go offline. Verify B is counted at sign-out and
protected by the warning policy. Reopen, reconnect, deliver B once and verify the counts clear.

**Code.** `src/services/storage/formSubmissions.ts:54,494`, `src/services/sync/undelivered.ts:110`,
`unsentByOwner.ts:65` and `dataAgeCeiling.ts:301`.

### S-58

**A hidden capture can remain pending indefinitely.**

*P2 · Fixed 2027-01-02 · Original item 7*

**Observed with Dexie and fake IndexedDB.** A saved draft has no photo. The operator selects
“off”, takes a photo, then selects “on” before saving. The condition hides the photo. The save drops
its reference. `reconcileRemovedMedia` looks for a reference in the previous saved answers and misses
the new capture. The test found one local file, zero eligible uploads and a true cleanup blocker.
The editor offers unused captures for recovery while editable. Once finalized, a pending file can
keep the delivered form past normal retention and cause a persistent unsent warning.

**Fixed.** The final-submit dialog counts photos, videos and voices that no answer names and removes them on «ثبت نهایی»; an unnamed capture no longer keeps a delivered
form on the tablet. Tests: `formUnsentAndUnused.test.ts`.

**Proposed fix.** Track captures from the current edit separately. On save, reconcile the previous,
typed and retained references in one transaction. Give recoverable files an explicit state and
resolve them before finalization. Preserve other owners' files, active recovery references and any
server deletion still awaiting confirmation.

**Check.** Repeat with a photo, video and voice note. Reopen offline before finalization, then
reconnect. Verify intended files remain recoverable, unselected files stay out of uploads, and
ordinary cleanup can retire a delivered form after the retention window.

**Code.** `src/components/forms/AttachmentFieldInput.tsx:324,471`, `src/services/storage/formSubmissions.ts:279,360`,
`attachments.ts:399` and `src/services/sync/cleanupFormSubmissions.ts:80`.

### S-59

**A clock rollback can hide an unsent edit on another asset.**

*P2 · Fixed 2027-01-02 · Original item 13*

**Predicate test.** A late receipt covers asset A at marker 200. The clock moves back. Asset B
is edited at 150 while editing is possible, for example after an extension. The maximum remains
200. With sent and kept markers at 200, both the late-send and undelivered predicates returned false.
An extension clears the sent marker and allows a normal retry, but the kept marker can still hide
the edit from inventory before that retry. The full expiry and extension flow needs a device test.

**Fixed.** The mark of an edit is always higher than every mark of its round (`nextEditMarker`), whatever the clock says; the time of the reading is still the clock's.
Tests: `clockSetBack.test.ts`.

**Proposed fix.** Use a persistent monotonic edit sequence per sheet or per-entry acknowledgement
versions. Keep the actual observation time for reporting. On reopening, invalidate coverage that
cannot be established for the current answers.

**Check.** Keep a late reading, extend, move the clock back, edit another asset offline and restart.
Verify warnings until delivery and verify each receipt covers only the edits actually sent.

**Code.** `src/utils/entryTimestamps.ts:91`, `src/services/sync/undelivered.ts:37,77`,
`progressSync.ts:235` and `logSheetSync.ts:627`.

### S-61

**A restored server empties the delivered rounds a tablet still shows.**

*P1 before a recovery drill · Fixed 2027-01-02 · found 2027-01-02 while answering what a restore does*

**Reproduced with Dexie and fake IndexedDB.** A round existed at the backup and was filled and delivered afterwards. The restored server lists it again as
`ASSIGNED` without readings. The tablet has no unsent edit, so the inbox merge takes the server's empty entries: of a delivered final, and of a draft whose progress
was delivered. The tablet held the last copy of those readings. Work not sent yet is not touched, and form filings are not affected: they are read again and kept
(`removedForms.ts`).

**Fixed.** Every inbox and every bundle carries the life of the database (backend V91). When it changes, everything this tablet delivered and still has is queued again
before anything is merged (`restoredServer.ts`): completions under their own key, the readings of an open round, late work, photographs and tag reports. What the server
never lost is answered `DUPLICATE`; where it holds a newer reading, that one stays. What cannot come back is listed in
[sync.md](sync.md#restored-server). Tests: `restoredServer.test.ts`, and the live case «a backup restored», with a real dump.

**Proposed fix.** The inbox carries the life of the database, as the form history already does (`generation`). When it changes, every reading delivered since the backup
and still on the tablet becomes unsent again before the first merge, and is delivered as such.

**Code.** `src/services/sync/logSheetSync.ts` (`localEditsPending`), `mergeLogSheetBundle.ts`.

### S-62

**The clean-up of old files could drop the bytes of one just queued again.**

*P3 · Fixed 2027-01-02 · found in the check after S-61*

`purgeSyncedAttachmentBlobs` read the delivered files and then emptied each one by its id, without looking again. A file that became unsent in between, which is what a
restored server now causes, would have lost its only copy. **Fixed:** the question is asked again inside the write. Test: `attachmentsDb.test.ts`.

**Code.** `src/services/storage/attachments.ts`.

### S-60

**Counting unsent work scans local stores.**

*P3 · Fixed 2027-01-02 · Original item 16*

**Deferred.** `unsentByOwner` walks rounds, archives, forms and files. A login, sign-out or
inventory rebuild can therefore slow down as this shared device accumulates old work. At the current
volume the measured cost alone does not justify a storage migration.

**Measurement.** The current function ran with Dexie and fake IndexedDB in Node, synthetic records,
one owner, 50 assets per round, ten numeric values per asset and ten per form. Each row reports the
median of 21 runs after three warm-ups. Completed work was pending delivery. Archives were empty.

| Completed rounds | Completed forms | Files | Median |
|---:|---:|---:|---:|
| 0 | 20 | 0 | 1.59 ms |
| 10 | 10 | 0 | 2.24 ms |
| 20 | 0 | 0 | 3.57 ms |

A separate draft workload with ten rounds and ten forms measured 3.16, 4.44 and 18.38 ms with
0, 50 and 500 tiny placeholder blobs respectively. The measurements cover counting only. Actual
camera files, Android storage, the network and server delivery need separate measurements.

**Fixed.** The count still reads every row, because other tabs write too and a remembered number would be wrong at the one moment it matters, the sign-out. What was slow
was reading row by row: each table is now read in one piece. In Edge with the processor slowed six times: 20 rounds and 20 forms 105 to 30 ms, with 100 files 177 to 38 ms,
60 rounds and 500 files 640 to 135 ms, 200 rounds and 1,000 files 1,371 to 318 ms. No index and no change of the local database.

**Trigger and proposed check.** Revisit if sign-out or inventory refresh stalls, stored history
grows or tablets carry many files. Profile a target tablet with retained work from several users.
If scans dominate, index pending metadata and verify the totals against a full scan after retry,
archive restoration and account changes.

**Code.** `src/services/sync/unsentByOwner.ts:40` and `backlogReport.ts:99`.

## V91 follow-up review of 2027-01-02

**Scope.** Backend `6c5858d` and PWA `524ec47`. All 12 findings below were **fixed on 2027-01-02**
(backend V92 and the PWA of the same release); each entry says how. The table gives the repair order. The original number refers to the review report. Each ID links to the
repository that owns the detailed entry. P1 affects recovery or replication correctness, P2 covers
privacy, operational accuracy and tablet usability, and P3 covers scaling, consistency and test maintenance.

| Priority | Original | ID | Finding | Evidence |
|---|---:|---|---|---|
| P1 | 1 | [S-63](#s-63) | A pending final can arrive without its previously uploaded photo | Live restore |
| P1 | 2 | [S-64](#s-64) | A cleared round answer returns on the server | Live restore |
| P1 | 3 | [R-85](../../backend-offline-first/docs/issue.md#r-85) | A restore can reuse an offline record ID | PostgreSQL 16 and sequence arithmetic |
| P1 | 4 | [R-86](../../backend-offline-first/docs/issue.md#r-86) | Paging through changes can skip an unchanged round | PostgreSQL 16 query simulation |
| P2 | 5 | [R-87](../../backend-offline-first/docs/issue.md#r-87) | Panel INFO logs retain personal identifiers | Synthetic logging test |
| P2 | 6 | [S-65](#s-65) | A restored lookup still offers obsolete items | Dexie reproduction |
| P2 | 10 | [R-88](../../backend-offline-first/docs/issue.md#r-88) | A replacement asset can fall out of scheduled rounds | Code review |
| P2 | 9 | [R-89](../../backend-offline-first/docs/issue.md#r-89) | A resend can display the previous response | Code review |
| P2 | 7 | [S-66](#s-66) | Lookup search reads the entire list for 30 results | Synthetic measurement |
| P3 | 8 | [R-90](../../backend-offline-first/docs/issue.md#r-90) | Integration summaries load full entries and files to count them | Code review |
| P3 | 11 | [R-91](../../backend-offline-first/docs/issue.md#r-91) | List and detail disagree on the live attachment count | Code and documented behavior |
| P3 | 12 | [S-67](#s-67) | The Vitest TypeScript project reports 53 errors | Compiler output |

**Verification at these revisions.** All 4,516 backend tests passed with offline Maven and disposable
PostgreSQL. The standard PWA run passed 2,575 tests and skipped 55. Of those 55, all 35 in
`liveSyncScenarios.test.ts` passed separately against a temporary backend and database, leaving 20
unrun. Application TypeScript and ESLint passed. The test TypeScript project failed (S-67).
S-63 and S-64 came from additional scenarios using the PWA delivery code, fake IndexedDB, a real
backend and a restored PostgreSQL dump. No physical tablet, production installation, penetration
test or concurrent plant-scale load test was part of this review.

**Recovery work across both repositories.** Pair durable record identity (R-85) with receipts for
each version of the answers and each file (S-63, S-64). A receipt should identify the record, the
database life, the delivered version and the acknowledgement time. Compare it with the current
local version before reporting success or reclaiming bytes. For older work without that evidence,
retain the copy until the server confirms the match or a supervisor resolves it.

**Proposed operator checks.** After a restore, reconcile missing attachment rows, missing bytes,
unreferenced files, incomplete rounds and version conflicts. Include gaps in template coverage and
stalled outbound deliveries in routine checks. Distinguish devices that have yet to reconnect.
Restrict results by permission and unit, show IDs and reasons, and keep field values and files out
of diagnostics. Investigate discrepancies before any cleanup.

### S-63

**A final already waiting to be sent can reach a restored server without its photo.**

*P1 · Fixed 2027-01-02 · Original item 1 · Follow-up to [S-61](#s-61) and [S-62](#s-62)*

**Fixed:** after a restore every file of a round or filing this device answers for is queued again by the file itself, also when its completion still waits. `restoredServer.test.ts`, `formHistorySync.test.ts`.

**Live reproduction.** Take a dump with an open round. Upload its photo and confirm that the
server has one attachment row. Queue the final locally and restore the earlier dump before sending
the final. Pull the inbox and run three sync passes. The server accepted the round as `SUBMITTED`
and its answer referenced the photo ID, but the attachment table held zero rows for the round.
The tablet marked both the round and photo `synced`, still had the blob and warned of no unsent
work at sign-out. The test established a missing database row. The subsequent loss of local bytes
is a retention risk, not an observed seven-day wait.

**Why.** Recovery selects files only for rounds it newly queued. A final already `pending` needs
no change of status, so its local ID never enters that set. The normal upload queue skips its
`synced` photo. The seven-day cleanup can then reclaim the remaining local bytes. S-62 rechecks
file status during cleanup, but this photo never changed status.

**Proposed fix.** Reconcile each referenced file independently of the parent queue transition.
On a life change, protect recoverable blobs before cleanup, including those on pending finals and
owner archives. Confirm file ID, parent and stored bytes in bounded, authorized server batches or
retry the same ID idempotently. Keep missing or unverifiable evidence visible in the owner's
backlog. Respect deletion intent and ownership. On the backend, report references with missing
rows or bytes and allow a late matching upload. See [R-85](../../backend-offline-first/docs/issue.md#r-85)
for identity after a restore.

**Check.** Extend `restoredServer.test.ts`, `attachmentsDb.test.ts` and `liveSyncScenarios.test.ts`.
Repeat with a pending final, an already delivered final, an archived round and a file the server
still holds. Go offline, reopen, reconnect, lose the first acknowledgement and run cleanup past
the retention boundary. Expect exactly one readable file per live reference and a warning until
confirmed. A removed file must stay removed.

**Code.** `src/services/sync/restoredServer.ts:38-67`, `src/services/sync/attachmentSync.ts:213`,
`src/services/storage/attachments.ts:242,314-328` and backend `service/AttachmentService.java`.

### S-64

**A restored server can silently reinstate an answer the operator cleared.**

*P1 · Fixed 2027-01-02 · Original item 2 · Follow-up to [S-61](#s-61)*

**Fixed:** a clear the server had accepted is sent again as a clear. `restoredServer.test.ts`.

**Live reproduction.** Save `{"shift":"old"}` in the round's own questions and take a dump.
Clear the answers with an empty map, sync and confirm the server stored no answer. Restore the
dump and pull again. After three sync passes the server still held `old`, the tablet showed a blank
and sign-out reported no unsent work. A supervisor could act on a value the operator withdrew.

**Why.** The recovery path tests whether the answer map contains a filled value. A delivered
clear can come back as an absent map with a delivery timestamp. The merge can keep the blank
locally because the server's answer is older, but the missing edit marker prevents redelivery.
The server distinguishes an omitted map (leave unchanged) from `{}` (clear).

**Proposed fix.** Persist explicit clear intent and the last confirmed answer version independently
of the values. Requeue a proven clear as `{}` when recovery finds an older server copy. Never infer
a clear from a missing field on an old client. Preserve a newer change by another author and flag
ambiguous conflicts for comparison. Keep the delivery indicator and sign-out warning consistent
until the two copies agree.

**Check.** Add a live restore test for a deliberate clear, a never-answered question, a partially
cleared map, zero and false, an older client row and a newer panel edit. Restart offline and lose a
reply during retry. Assert the server values, tablet values and outstanding-work count together.

**Code.** `src/services/sync/restoredServer.ts:79-92`, `src/services/sync/logSheetSync.ts:422-450`,
`src/services/sync/progressSync.ts:182,293-299` and backend `service/RoundAnswerWriter.java`.

### S-65

**A full lookup refresh after a restore can retain obsolete people or equipment.**

*P2 · Fixed 2027-01-02 · Original item 6 · Dexie and fake IndexedDB reproduction*

**Fixed:** the list is read whole, its items marked by the pass, and the last page removes the rest; a page asked before the restore is not taken. `lookups.test.ts`.

**Reproduced.** Store active staff IDs 1 and 2 at revision 2. Change the database life, then
apply a complete revision 1 response containing only ID 1. Search still returned both IDs with
`revision = 1` and `complete = true`. A stale name can remain searchable or be selected for a
new answer. Existing answers have their own captured labels.

**Why.** Recovery resets revision and cursor but retains the items and completion flag. Page
application uses `bulkPut`, so a row absent from every page survives. Renewing the lease for the
new list can keep that old row visible.

**Proposed fix.** Mark the old generation unavailable for selection on restore. Stage a full
replacement page by page under the correct site, user and grant. Atomically switch to the new
generation only after its last page, then reclaim obsolete items. Bound temporary storage and
handle quota failure visibly. Preserve ordinary incremental updates. Expiry, revocation and
sign-out must also clear staging data. Keep captured answers intact.

**Check.** Test the two-to-one example, an empty replacement, an interrupted multi-page download,
restart, a second restore, a delta that omits unchanged items and a grant withdrawn mid-download.
Verify both search results and stored rows, including after a user switch.

**Code.** `src/services/sync/restoredServer.ts:60`, `src/services/lookups/lookupSync.ts` and
`src/services/lookups/lookupStore.ts:69-91,107-142`.

### S-66

**Lookup search reads the entire list for at most 30 results.**

*P2 · Fixed 2027-01-02 · Original item 7 · Synthetic measurement*

**Fixed:** the active items of a list are read and ordered once and kept in memory, two lists at most, for as long as the stored copy is unchanged. `lookups.test.ts`.

**Cost.** Each query materializes all rows of the list, filters active matches, sorts by Persian
label and then applies the limit. The following single-run timings used Node, Dexie and
`fake-indexeddb`, synthetic labels of the form `Staff 1` and a limit of 30. These observations
describe the cost of the algorithm. Actual Android latency and memory use still need measurement.

| Items | Empty query | Query `999` | Query `1` |
|---:|---:|---:|---:|
| 5,000 | 118 ms | 71 ms | 65 ms |
| 50,000 | 803 ms | 640 ms | 662 ms |

**Proposed fix.** Reuse a compact normalized index keyed by list generation and scope. Use a
compound list/code index for exact matches and avoid sorting every match to show the first 30.
Keep Persian ordering, substring matching and parent filters. Invalidate cached results on edits,
lease expiry, restore and logout. Consider a bundled worker if profiling still shows UI stalls.

**Check.** On a target tablet with external access blocked and the site offline, compare cold and
repeated searches at both sizes, including Persian variants, parent restrictions and fast typing.
Record median and tail latency, memory and UI responsiveness. Compare the exact ordered results
against the current search and verify revoked items never return from a cache.

**Code.** `src/services/lookups/lookupStore.ts:69-99` and `src/components/forms/LookupFieldInput.tsx:199`.

### S-67

**The Vitest TypeScript project reports 53 errors despite passing runtime tests.**

*P3 · Fixed 2027-01-02 · Original item 12 · Compiler output*

**Fixed:** the errors are fixed, and `npm test` checks the types of the tests first (`typecheck:tests`).

**Reproduced.** `tsc -p tsconfig.vitest.json --noEmit` returned exit code 2 with 53 diagnostics
across 22 files. Application type checking and lint passed. The test project includes imported
application modules as well as tests. Examples include incompatible field type strings in
`attachmentFieldValidation.test.ts:61-62`, a form control type mismatch in
`CalculatedFieldPreview.test.ts:61` and a duplicate `formData` assignment in
`lateBundleAfterProgress.test.ts:45`. Runtime success can hide drift between fixtures and wire types.

**Proposed fix.** Include the applicable Vite and application declarations in the test project,
type fixtures and overrides with the actual DTOs, and define each default value once. Resolve
remaining diagnostics by category while retaining strict checks. Add the test type check to CI
alongside application compilation, lint and Vitest.

**Check.** Require zero diagnostics for both TypeScript projects. Rerun the affected tests with
and without fixture overrides and verify the intended reading survives a delayed bundle.
Run live restore tests only against disposable data.

**Code.** `tsconfig.vitest.json`, `tsconfig.json`, `src/vite-env.d.ts`,
`src/components/forms/attachmentFieldValidation.test.ts`, `src/components/forms/CalculatedFieldPreview.test.ts`
and `src/services/sync/lateBundleAfterProgress.test.ts`.
