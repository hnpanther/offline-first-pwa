# PWA architecture

A tablet can open a downloaded round, record evidence and queue delivery while the site server is unreachable. React renders the operator workflow, Dexie persists device-owned work, and the Spring server owns grants and final lifecycle decisions. The same web UI runs in a browser and inside the Capacitor Android shell.

## Source map

| Source under `src/` | What lives here and when to change it |
|---|---|
| `main.tsx`, `App.tsx` | Initialize the local database and service worker, start the UI and define routes. New pages enter through this routing layer. |
| `pages` | Screen orchestration. `LogSheetFillPage` opens the issued entry form, `FormFillPage` edits an ad-hoc filing, `DeviceCheckPage` exposes device diagnostics. |
| `components/layout`, `components/common`, `components/auth` | Shared navigation (`AppLayout`, and `BackNavigationController`, which carries out the back button's decision from `services/navigation` — [apk.md §9a](apk.md#9a-the-back-button)), sync/offline indicators (`SyncStatusBar`, `OfflineSessionNotice`) and route/enrolment controls. Server checks still decide actual access. |
| `components/forms` | Dynamic field rendering and capture. `DynamicFormField`, `LookupFieldInput` and `AttachmentFieldInput` display the pinned definition and invoke the appropriate store or device operation. |
| `components/logsheet`, `components/logsheets` | Round-specific controls. The singular directory holds assignment, QR scan and sheet questions. The plural directory holds `RestoreArchivedWorkDialog` for per-asset recovery. |
| `hooks`, `store` | React subscriptions and workflow hooks such as `useAuth`, `useInboxSync` and `useFieldDefinitions`. The Zustand store holds current session/UI state. Durable drafts belong in storage. |
| `services/api`, `services/settings` | HTTP client, API contract adapters and `serverProbe`; server URL selection, delivery destination and sync interval. Distinguish a reachable site server from the browser's network indicator. |
| `services/auth`, `services/clock` | Bind storage to the active user, enforce offline-session policy and maintain the observed offset from server time across restarts. |
| `services/storage` | `db.ts` declares IndexedDB stores and migrations. Round and form records, attachment blobs, archives, `restoreArchivedWork` and editor recovery housekeeping (`editorRecovery.ts`) live here. Preserve pending data across upgrades and isolate owners on a shared device. |
| `services/pwa` | The waiting service worker (`appUpdate.ts`). `AppUpdateNotice` offers a downloaded build on pages without an editor; nothing else activates it. `appVersion.ts` names this build (set by `vite.config.ts`), reported with the backlog. |
| `services/sync` | Apply bundles, refresh the inbox and form catalog, deliver draft/attachment/final changes, process history checkpoints and reconcile retries. See [sync ordering and outcomes](sync.md) before changing a queue. |
| `services/forms`, `services/lookups` | Map published fields for rendering. `lookupSync` pages the permitted lists, and `lookupStore` handles local search and leases. Observe the grant and expiry even when records remain on disk. |
| `services/device`, `services/nfc`, `services/scan` | Device keys, enrolment/wipe, GPS and screen orientation; Web/native NFC and matching to sheet entries; QR decoding and routing a scan to the active field. |
| `types`, `utils` | Wire, device and local types plus shared computations. `sheetFieldDefinitions` selects the form from the sheet's own dictionary, `entryCompletion` measures completion and timestamp helpers distinguish receipt from observation. |
| `i18n`, `theme` | Persian UI strings, RTL styling and fonts used throughout the screens. Keep resources available from the installed bundle. |

Outside `src`, Vite builds assets and the service worker, `public/` carries static assets, `docker/` serves the browser deployment and `scripts/` contains build tooling. Android's `MainActivity.java` and `NfcPlugin.java` live under `android/app/src/main/java/com/hnp/mfdcs/`. Review [Android packaging](apk.md) and [hardware behavior](device-features.md) together when changing a bridge.

## Where to look for a matter

Find the matter and open the names from left to right: the screen the operator meets, the code that decides, the
Dexie store or the server path it uses, and the test that shows it working. File names are unique under `src/`.
`codeMap.test.ts` fails when a name here no longer exists. The server's half of each matter is in the backend's
`docs/architecture.md` §7, which has the same headings.

### Rounds (log sheets)

| Matter | Screen | The code that decides | Stored in / sent to | Test to open first |
|---|---|---|---|---|
| The list of rounds and what may be started | `LogSheetListPage.tsx` | `useInboxSync.ts`, `pullInbox.ts`, `logSheetWorkflow.ts` | `logSheets`, `GET /api/log-sheets/inbox` | `pullInbox.test.ts` |
| A round arriving from the server beside local work | — | `mergeLogSheetBundle.ts`, `localWork.ts` | `logSheets` | `liveBundleMerge.test.ts`, `mergeLogSheetBundle.test.ts` |
| Filling one asset | `LogSheetFillPage.tsx`, `DynamicClassForm.tsx` | `sheetFieldDefinitions.ts`, `entryCompletion.ts`, `entryTimestamps.ts` | `logSheets` | `entryAttribution.test.ts` |
| The round's own questions | `SheetQuestionsCard.tsx` | `roundQuestions.ts`, `sheetFormDelivery.ts` | `logSheets` | `roundAnswersArchive.test.ts` |
| Sending progress while the round is open | — | `progressSync.ts` | `POST /api/log-sheets/progress` | `progressSync.test.ts` |
| Final submission and what the server answered | `LogSheetFillPage.tsx` | `logSheetSync.ts`, `roundQueue.ts`, `submitChunks.ts`, `failureClassifier.ts` | `POST /api/log-sheets/batch` | `logSheetSync.test.ts`, `queuedCompletion.test.ts` |
| A round given to somebody else, and the work kept from it | `RestoreArchivedWorkDialog.tsx` | `logSheetArchive.ts`, `restoreArchivedWork.ts` | `logSheetUserArchives` | `restoreRoundTrip.test.ts`, `reassignRoundTrip.test.ts` |
| A reading a supervisor chose or rejected | `RejectedReadingNote.tsx` | `readingRejection.ts` | with the round | `readingDecisionReachesTablet.test.ts` |
| Work left undone, with a reason | `ExcuseReasonDialog.tsx`, `RoundExcuseNotice.tsx` | `roundExcuse.ts`, `excuseSync.ts` | with the round | `excuseSync.test.ts` |

### Fields and answers

| Matter | Screen | The code that decides | Stored in / sent to | Test to open first |
|---|---|---|---|---|
| Drawing a field by its type | `DynamicFormField.tsx`, `DynamicClassForm.tsx` | `mapFormFields.ts`, `sheetFieldDefinitions.ts` | the frozen definition of the round or the form | `mapFormFields.help.test.ts` |
| Bands, entry limits and what stops a submission | `DynamicFormField.tsx` | `fieldValidation.ts`, `formDataValidation.ts` | — | `fieldRuleVectors.test.ts` |
| **A field that waits for another answer** | `WaitingField.tsx`, `DynamicClassForm.tsx`, `FormFillPage.tsx` | `fieldDependencies.ts` | inside the field's `validation.dependsOn` | `fieldDependencies.test.ts`, `fieldRuleVectors.test.ts` |
| Calculated fields | `CalculatedFieldPreview.tsx` | `calculation.ts`; the server's value is the one kept | — | `CalculatedFieldPreview.test.ts` |
| Reference lists | `LookupFieldInput.tsx` | `lookupSync.ts`, `lookupStore.ts` | `lookupItems`, `GET /api/lookups/{code}/items` | `lookups.test.ts` |
| Photos, video, voice | `AttachmentFieldInput.tsx`, `ImageAnnotationDialog.tsx` | `attachments.ts`, `attachmentSync.ts`, `attachmentOwnership.ts` | `attachments`, `/api/attachments` | `attachmentSync.test.ts`, `handoverWithEvidence.test.ts` |
| Signatures and when one goes stale | `SignatureFieldInput.tsx` | `signatureValue.ts`, `signatureVerdict.ts` | `attachments` | `signatureWatch.test.ts` |
| Scanning into a field or to an asset | `QrScanDialog.tsx`, `ScanFieldAdornment.tsx` | `qrScanner.ts`, `nfcFieldCapture.ts`, `matchLogSheetEntry.ts` | — | `scanFieldFill.test.ts`, `matchLogSheetEntry.test.ts` |

### Forms

| Matter | Screen | The code that decides | Stored in / sent to | Test to open first |
|---|---|---|---|---|
| Which forms this person may file | `FormListPage.tsx` | `formCatalogSync.ts`, `formFillGate.ts`, `formFilingUnits.ts` | `formDefinitions` | `formDefinitions.test.ts` |
| Draft, final submission, delivery | `FormFillPage.tsx` | `formSubmissions.ts`, `formDraftSync.ts`, `formSubmitSync.ts`, `deliveryOrder.ts` | `formSubmissions`, `/api/form-submissions` | `formSync.test.ts`, `formLostAnswer.test.ts` |
| History from the server | `FormListPage.tsx` | `formHistorySync.ts`, `removedForms.ts` | `formSubmissions` | `formHistorySync.test.ts` |
| What became of a report | `FilingNeedResults.tsx` | `filingNeeds.ts` | `formSubmissions` | `filingNeeds.test.ts` |
| The equipment's card under a form field | `FormAssetCardSlot.tsx` | `formAssetCard.ts` | — | `formAssetCard.test.ts` |
| A field that names a unit | `UnitFieldInput.tsx` | `unitValue.ts` | `formDefinitions` | `unitValue.test.ts` |
| Looking a permit up and its stages | `FormVerifyPage.tsx`, `StageFieldInput.tsx` | `formVerification.ts` | online only | `formLookupLogout.test.ts` |

### Buttons, sync, session and device

| Matter | Screen | The code that decides | Stored in / sent to | Test to open first |
|---|---|---|---|---|
| **A button that asks another system** | `RecordActionsPanel.tsx` on `FormFillPage.tsx` and `LogSheetFillPage.tsx` | `recordActions.ts` (one press, one request); the server decides which buttons there are | `syncMeta` (`pendingPresses.ts`: only the id of an unanswered press); `…/actions` | `recordActions.test.ts`, `liveSyncScenarios.test.ts` |
| When a pass runs and in what order | `SyncStatusBar.tsx` | `useSync.ts`, `index.ts` in `services/sync`, `deliveryOrder.ts` | — | `offlineBehaviour.test.ts`, `deliveryOrder.test.ts` |
| Is the server there | `SyncStatusBar.tsx` | `serverProbe.ts`, `useServerReachability.ts` | — | `serverProbe.test.ts` |
| Whose unsent work it is, and telling them | `UnsentOnDevice.tsx`, `SignOutDialog.tsx` | `unsentByOwner.ts`, `undelivered.ts`, `describeUnsent.ts` | — | `localWorkProtection.test.ts` |
| Sign-in, captcha, one-time code | `LoginPage.tsx`, `CaptchaBox.tsx`, `SignInCodeForm.tsx` | `loginCaptcha.ts`, `signInCode.ts`, `sessionContext.ts` | `/api/auth` | `loginCaptcha.test.ts`, `signInCode.test.ts` |
| Offline session lock | `OfflineSessionNotice.tsx` | `offlineSession.ts` | — | `offlineSession.test.ts` |
| Enrolment, revoke and wipe | `DeviceEnrollmentCard.tsx` | `deviceIdentity.ts`, `deviceAuth.ts`, `deviceWipe.ts` | its own database | `deviceWipe.test.ts` |
| What is removed from the tablet and when | `DataAgeNotice.tsx` | `cleanupLogSheets.ts`, `cleanupFormSubmissions.ts`, `dataAgeCeiling.ts` | every store | `cleanupRetention.test.ts`, `dataAgeCeiling.test.ts` |
| The clock | `ClockNotice.tsx` | `serverClock.ts` | — | `serverClockDecisions.test.ts` |
| The local database and its versions | — | `db.ts` | IndexedDB | `dbSchema.test.ts`, `dbVersionGuard.test.ts` |
| Talking to the server: headers, features, timeouts | — | `client.ts` | `X-Client-Features` | `requestTimeout.test.ts` |

**Adding something.** A new field type or rule: `DynamicFormField`, then `formDataValidation`, then its cases in
`field-rule-vectors.json` in both repositories. New local work: `localWork.ts`, a condition in both cleanups, and a row in
[sync.md](sync.md). A new call that needs the server: `services/api`, a permission checked in the screen, and a line that says
it needs a connection.

## Follow a reading

1. The authenticated device downloads the assigned round's bundle. `logSheetSync` persists the round and its issued entry dictionary. Opening another sheet of the same equipment class must preserve the first sheet's questions.
2. The fill page resolves the selected asset, its fields and existing answers locally. Operator edits and media persist against their local owner. The service worker supplies the UI shell after installation. A first download and operations requiring live authorization need the site server.
3. On reconnection, sync reads persisted work, binds it to the current user/server, delivers with stable action identifiers and reconciles the server result. A refused value remains correctable. A newer assignment must preserve recoverable work under its owner's archive.
4. For an ad-hoc filing, follow `formCatalogSync → FormFillPage → formDraftSync → attachmentSync → formSubmitSync`. History changes use their own cursor. Test interruption before and after server acceptance. Inspect [storage](storage.md) for record lifetimes and [delivery](sync.md) for exceptions to this sequence.
