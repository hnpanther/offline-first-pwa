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

## Follow a reading

1. The authenticated device downloads the assigned round's bundle. `logSheetSync` persists the round and its issued entry dictionary. Opening another sheet of the same equipment class must preserve the first sheet's questions.
2. The fill page resolves the selected asset, its fields and existing answers locally. Operator edits and media persist against their local owner. The service worker supplies the UI shell after installation. A first download and operations requiring live authorization need the site server.
3. On reconnection, sync reads persisted work, binds it to the current user/server, delivers with stable action identifiers and reconciles the server result. A refused value remains correctable. A newer assignment must preserve recoverable work under its owner's archive.
4. For an ad-hoc filing, follow `formCatalogSync → FormFillPage → formDraftSync → attachmentSync → formSubmitSync`. History changes use their own cursor. Test interruption before and after server acceptance. Inspect [storage](storage.md) for record lifetimes and [delivery](sync.md) for exceptions to this sequence.
