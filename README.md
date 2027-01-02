# Field Data Collection System — Offline-First PWA

Copyright (C) 2026 hadi_hnp

A progressive web application (PWA) for industrial field data collection. Operators use tablets on the plant floor, scan NFC tags on equipment, fill dynamic forms, and sync data to a Spring Boot backend when the network is available.

This repository is the **mobile / frontend** companion to the Java backend:

`backend-offline-first` (default port **8081**)

The UI is **Persian (RTL)**. This document is in English for developers and operators setting up the system.

**AI coding agents:** start with [`CLAUDE.md`](CLAUDE.md), then [`AGENTS.md`](AGENTS.md) for architecture, invariants, and commands; use this README for full deployment and troubleshooting.

---

## Documentation map

This README is the tour — setup, deployment, troubleshooting. When you need the detail, these
are the references, and a change to behaviour is expected to update the matching file in the
same commit.

| Document | What it answers |
|---|---|
| [docs/architecture.md](docs/architecture.md) | Source directories, UI and native boundaries, and the path of an offline reading. |
| [docs/issue.md](docs/issue.md) | Investigation findings, evidence and follow-up status. |
| [docker/DEPLOY.md](docker/DEPLOY.md) | Container deployment procedure and nginx configuration. |
| [README.md](README.md) | Setup, features, build commands and troubleshooting. |
| **[docs/sync.md](docs/sync.md)** | How data moves to and from the server: the push sequence, every submission outcome, the separate attachment queue, and the conflict rules. |
| **[docs/storage.md](docs/storage.md)** | The Dexie/IndexedDB schema, every store and index, what survives what, and the rules for changing it. |
| **[docs/deployment.md](docs/deployment.md)** | Putting it on a plant network: the build, nginx as a service (WinSW on Windows, systemd on Linux), certificates with mkcert or openssl, and getting the CA onto every tablet. |
| **[docs/device-features.md](docs/device-features.md)** | NFC, camera/microphone, GPS and screen orientation — what each requires, and how each degrades. |
| **[docs/apk.md](docs/apk.md)** | The Android app: building it without Android Studio, the native NFC plugin, manifest permissions, bundling the site CA, and exactly what to rebuild when something changes. |
| **[docs/roadmap.md](docs/roadmap.md)** | Work thought through and **not done** — nginx hardening, session anomaly detection, device attestation. Nothing in it describes current behaviour. |
| **[AGENTS.md](AGENTS.md)** | Conventions and the traps found the hard way. |
| **[CLAUDE.md](CLAUDE.md)** | Entry point for AI agents working in this repository. |

The backend has the same arrangement — see its `README.md`, `AGENTS.md` and `docs/`.

---

## Table of Contents

1. [Documentation map](#documentation-map)
1. [Features](#features)
2. [Prerequisites](#prerequisites)
3. [Technology Stack](#technology-stack)
4. [Offline-First Architecture](#offline-first-architecture)
5. [Project Structure](#project-structure)
6. [npm Scripts](#npm-scripts)
7. [Local Development (PC)](#local-development-pc)
8. [Mobile & PWA Testing (Full Guide)](#mobile--pwa-testing-full-guide)
9. [HTTPS and mkcert (Development Only)](#https-and-mkcert-development-only)
10. [Installing the PWA on a Phone](#installing-the-pwa-on-a-phone)
10. [The Android App (APK)](#the-android-app-apk)
11. [Authentication and Roles](#authentication-and-roles)
12. [Navigation and Permissions](#navigation-and-permissions)
13. [Device Configuration (Settings)](#device-configuration-settings)
14. [App Icon](#app-icon)
15. [Dashboard](#dashboard)
16. [Log Sheet Workflow](#log-sheet-workflow)
17. [Offline Behavior](#offline-behavior)
18. [Shared Tablets and Enterprise Sync Policy](#shared-tablets-and-enterprise-sync-policy)
19. [NFC](#nfc)
20. [Field Validation (Warning / Danger Ranges)](#field-validation-warning--danger-ranges)
21. [Photo, Voice Note and Video Fields](#photo-voice-note-and-video-fields)
22. [When the Server Rejects a Submission](#when-the-server-rejects-a-submission)
23. [Synchronization](#synchronization)
24. [IndexedDB Schema](#indexeddb-schema)
25. [API Contract](#api-contract)
26. [Production Deployment](#production-deployment)
27. [Troubleshooting](#troubleshooting)

---

## Features

- **Offline-first** — work continues without network; data lives in IndexedDB on the device
- **PWA** — installable on Android tablets; app shell cached by Workbox
- **NFC tag scanning** — Web NFC on Android Chrome; manual tag entry for supervisors / senior operators
- **QR scanning, where the round asks for it** — each round carries a `scanMode` (`NFC`, `QR`,
  `NFC_OR_QR`, `NONE`) frozen by the server, and the fill page offers exactly the buttons that
  round allows. A QR label carries the same value the tag would, so nothing needs a second
  identifier. Decoding is done by **ZXing compiled into the app** (`zxing-wasm`), so it needs no
  Play Services module and no network at all — the platform's `BarcodeDetector` is not used, because
  on an air-gapped Android handheld it answers every frame with «no code here» rather than
  failing. A `NONE` round needs no scan at all: the operator opens the asset and
  records the reading
- **The back button behaves like an Android app's** — in the APK and in the browser alike: an open
  dialog or menu closes first; a page with typed input that is not saved asks «تغییرات ذخیره‌نشده»
  ("unsaved changes") before leaving, and an asset's reading form asks «مقادیر ذخیره نشده‌اند»
  ("values not saved") before discarding (its «انصراف» button stays a deliberate discard); an inner
  page goes back, to its parent when it was opened directly; only the home page closes the app.
  See [docs/apk.md §9a](docs/apk.md#9a-the-back-button)
- **Log sheet inbox (kartabl)** — assigned work, pickup pool, supervisor team view
- **Selective reference data** — only per-log-sheet bundles (~open assigned work), not full plant master data
- **Automatic pre-provisioning** — assigned bundles (entries + assets + hierarchy slice) stored on inbox sync
- **Background sync** — submitted log sheets and, when the role permits, NFC fault reports. Form drafts and form finals travel on their own lanes and do not reorder the log-sheet batch or a round's photo upload. See [Synchronization](#synchronization)
- **Ad-hoc field forms (carrier 3)** — fillable forms outside scheduled rounds. `/forms` is open drafts and finals still waiting to sync; `/forms/history` (سوابق فرم‌ها) is submitted, approved, voided, and a final the server refused. The card and the fill heading show the Persian title only (`persianFormTitle`) — a stored `CODE / English / عنوان` keeps the Persian segment, and an English-only title falls back to the generic label. The code is not shown. A draft is upserted (`POST /api/forms/drafts`), then that form's media, signature included, is uploaded while the server copy is still a draft, then the final submit (`POST /api/forms/submit`), which the operator confirms in «ارسال نهایی فرم» after the form passes its checks (issue S-11). لغو پیش‌نویس deletes that draft on the server as well; it does not become a final submit. A filing the server already accepted stays submitted. Unsent media holds that form back. Login leases only the lookups FILL-able forms use, unioned with the assigned rounds' lists — not every catalog. Sign-out runs `clearAllLookups` on those shared stores and drops the lease key; drafts, queued finals and signature blobs stay. The list shows the signed-in author's rows whose filing unit is accessible (plant-wide skips the unit filter). Local retention uses the same `deviceRetention` windows as rounds; open drafts and pending finals are never purged. The fill page scrolls the window; the end-of-form jump is suppressed (fixed combobox, delayed lookup hint, signature aspect-ratio box, `overflow-anchor: none` on that page only). Log-sheet sync order is unchanged.
- **Recording ceilings that stop cleanly** — a voice note or video that reaches the site's duration or size limit is stopped, the microphone released and the clip **saved automatically**, with a message naming which limit was reached. The counter shows the ceiling rather than climbing past it
- **Live progress reporting** — an open round tells the server what it has recorded as the operator walks it, so a supervisor sees «N از M دارایی» without waiting for the final submit, and a reassigned round arrives with the previous operator's readings in it (see below)
- **History & archives** — completed work plus per-user snapshots on shared tablets, with a per-asset restore back into a sheet that was reassigned and came back; the round's own answers («پرسش‌های این کار») are archived and restorable the same way
- **Shared tablet isolation** — per-user inbox and outbound sync queue on shared devices (`sessionContext.ts`)
- **A form that needs approval, and an approved filing looked up by number** (backend V74). The
  catalogue carries `approvalPolicy`; a form that requires approval says «این فرم پس از ارسال باید
  توسط سرپرست واحد تأیید شود…» above its fields, and its history shows «در انتظار تأیید» until the
  server answers `APPROVED`. «استعلام فرم / مجوز» (`/verify`, `FormVerifyPage`) looks a number up
  — typed, or scanned through the same `ScanFieldAdornment` as a form field (QR, barcode, NFC as
  the form allows; a scan looks up at once and reports its reader as the method) — and shows the
  server's verdict: «معتبر», «هنوز معتبر نشده», «منقضی شده», «در انتظار تأیید», «در حال اصلاح»,
  «ابطال شده», «یافت نشد», or the forms to choose between. «ثبت» records a use only for a `VALID`
  answer received less than five minutes ago while the server is reachable; one press keeps one
  `clientActionId` across its retries. Online only by design: the question is whether a permit is
  valid **now**, which only the server knows (`utils/formVerification.ts`; the contract is the
  backend's `docs/forms.md`). The form list holds only the forms this person may look numbers up
  in, and picks the one form when there is only one.
- **Stages after a lookup** (backend V75). What «ثبت» records is one of the form's stages —
  «شروع کار», «تست گاز مجدد», «پایان کار» — with its own fields (`StageFieldInput`): a date and time
  that starts at «now» with an «اکنون» button, short or long text, a number, yes/no, a choice, and
  photographs taken with the camera, compressed and uploaded at once (`uploadStageFile`), never
  queued. Only the stages the server allows now are offered; each one held back is listed with its
  reason, and a recorded use's answer carries the next ones. A number may have limits (2026-12-31): they are shown under the
  box, an impossible value is refused, and a dangerous one is recorded and shown in red with the server's verdict. Required fields are named before
  anything is sent. A closing stage ends the permit: later lookups answer «بسته شده». A fresh lookup
  of the same filing keeps what was being entered, and an answer held while the connection dropped
  says so at once. Since 2026-12-20 a stage field may also be a reference-list choice (one, or up to
  twenty people), an asset, a signature pad, a video or a sound recording
  (`StageRichFieldInputs.tsx`): the list and the asset register are searched on the server through
  the lookup and never stored; a signature, video or sound is uploaded the moment it is made; the
  tablet sends codes and ids, and the server stamps every label.
- **Where a form is filed** (backend V76). A form marked «فقط پنل» stays in the list, so a draft on
  the device still opens, but shows «فقط از پنل ثبت می‌شود» and no «فرم جدید»; the server refuses a
  new filing from the tablet (kept on the device as failed) and still accepts a draft it already
  holds. A form looked up by number is **online-only**: «فرم جدید» and «ارسال نهایی» are offered only
  while the server can be reached, with a banner saying why; an open draft is still saved on the
  device, and nothing is queued (`formFilingGate` in `utils/formVerification.ts`).
- **Dynamic forms** — field definitions pulled from the server; warning/danger numeric ranges. An optional `helpText` on a field or a line column is shown beside the control as plain text (line breaks kept); it is not the unit line and it is not uploaded as an answer. A number or choice keeps the previous accepted reading behind a small info mark under the field, from `previousReadings` on the bundle. On a finished round that same mark also shows the frozen band. A number with a rate-of-change limit (backend V40, an asset's own since V41) shows it in the same mark, while filling too: «حداکثر تغییر مجاز نسبت به قرائت قبلی: …» ("the largest change allowed from the previous reading") — the server judges the jump. It is display only and is not uploaded. A description of the equipment itself, when one exists, belongs in the asset header rather than on that line
- **Searchable choice lists** — a `select` / `multiselect` with more than eight options becomes a
  search box (Persian-aware: «ي/ی», «ك/ک», ZWNJ, Persian/Arabic digits — the same table of cases the
  panel runs); where the field allows it, an answer that is not listed can be typed and is marked
  «دستی». The server decides whether a typed answer is acceptable
- **Signature field** — drawn on a 640×320 pad and stored as an image; the server stamps who signed,
  when, and a hash of what the signature covers (the same form, the whole round, or nothing). When
  a covered answer changes after signing, the field says «امضا پیش از تغییر … گرفته شده» so the
  operator can sign again
- **Calculated field** (backend roadmap §64, 2026-12-17) — a read-only box with a live preview of
  a formula over number fields of the same asset, round or form and constants (`p_out − p_in`,
  `A × 0.38 × 1.73`), with the reason when it cannot be computed («ورودی ناقص», «تقسیم بر صفر»…).
  Computed by `utils/calculation.ts` with the server's exact arithmetic (scaled `BigInt`, never a
  float, a missing input never zero) — both run the same `calculation-vectors.json`. Nothing is
  sent for it: the server computes and stores the value, which the form shows after sync. It does
  not count toward «پر شده» and never blocks a submit. Since 2026-12-31 also «میانگین», and a group inside the formula
  (`میانگین(A، B، C) × D`), with empty inputs left out only where the administrator said so
- **What this tablet shows** (backend V83) — an administrator may close an asset's history or the reference documents for all
  tablets or for some roles. The server then sends none, and the stored copy is removed
  ([docs/sync.md](docs/sync.md#tablet-visibility)).
- **A form that knows its equipment, its unit and its result** (backend V92) — under an equipment field the form may show the open alarms, needs, condition and last rounds of the
  chosen equipment while the site server is reachable; a field of type «واحد عملیاتی» is chosen offline; and a filing in the history says what became of each maintenance need it
  raised («نتیجهٔ پیگیری»), also offline ([docs/sync.md](docs/sync.md#unit-field)).
- **The asset card** (backend V57–V58, V67) — above every asset form: criticality, operational status,
  live alarms, live maintenance needs, the asset's condition and its last accepted rounds and — since
  backend V67 — form filings that recorded readings on it (a «فرم» column, chosen with «همه / لاگ‌شیت /
  فرم» above the table and remembered on the device), carried in
  the round's bundle so it works offline, with «به‌روز تا …» ("up to date as of …") saying how old it
  is. A parameter with a live alarm is marked beside its field. Another unit's alarm or need shows only
  the parameter or type and how serious it is. Online, «سوابق بیشتر» ("more history") pages further back
  through the asset's history, up to the number of rounds set in the panel (backend V66, default 10);
  offline it says the history needs the site server. The history reads
  one row per parameter and one column per round, so every parameter fits a phone screen; every
  reading parameter of the form has a row even when the last rounds left it blank («—»), and
  «بستن سوابق» ("hide the history") folds it away, remembered on the device. See
  [docs/sync.md](docs/sync.md), *Bundle merge*
- **Reference documents** (backend V60; JPG and PNG pictures since V64, opened in an image viewer
  with the same zoom) — the PDF procedures, manuals and pictures an administrator publishes
  on a template, an asset, its class or a form: «مستندات قالب» at the top of a round, «مستندات تجهیز»
  in each asset's form (its own, then its class's), «مستندات فرم» on a form. The list travels in the
  round's bundle and the form catalogue, so it is there offline; the file is opened online only. With
  no network the button is disabled; when the site server is believed unreachable the list says
  «این سند فقط با اتصال به سرور باز می‌شود» and a tap still tries, so it works again the moment the
  server is back. It opens in a pdf.js
  viewer bundled with the app — Chrome on Android cannot show a PDF inside a page — reading large
  files in ranges; nothing is fetched from the internet and nothing is stored on the device. See
  [docs/sync.md](docs/sync.md), *Bundle merge*
- **A session that ends with the shift** (backend V55, issue R-13) — when the server switches it on, a
  signed-in tablet also locks a set time after its sign-in token expires, offline too, so the next
  shift cannot record readings under the previous operator's name. Nothing is deleted; a warning
  appears 30 minutes before
- **Role-based UI** — admin settings and NFC tag inspector; supervisor assign/release/reassign
- **Device enrolment** — when the server turns it on (backend Settings, off by default), a
  tablet that is not enrolled sees «ثبت این دستگاه» under the login form: it shows a request
  number to read to an approver, and takes the eight-digit code they give back (Persian digits
  and spaces are fine). The device signs that code — and every later login — with a key it
  generated and can never export, so a code overheard on the phone works on no other device.
  With enrolment off the login is exactly what it was. See
  [docs/device-features.md](docs/device-features.md#device-enrolment)
- **A server dot that tells the truth** — the dot beside the server address on the login page
  is green only when the backend itself answered `/api/health` within five seconds, red
  otherwise, re-checked every 15 s while on screen. It used to be green unconditionally
- **Device hardware check (admin)** — «بررسی سخت‌افزار دستگاه» tests NFC, camera, video,
  microphone, QR/barcode scanning, GPS and storage **on the tablet itself**, with no server
  involved. The storage check shows a **warning** (not a failure) when the browser has not made
  the app's storage persistent — it may then evict everything, undelivered rounds included
  (issue P-09). It reports rather than fixes, asks for each permission only when its own button is
  pressed, and shows the raw answer (`NDEFReader تعریف نشده`) instead of a verdict — so an
  administrator standing next to a tablet can tell a missing permission from a missing API.
  Its «رمزگشا» button opens no camera and asks for no permission: it reports whether the bundled
  decoder loaded, which version it is, and the exact URL of its WebAssembly file when it did not —
  the one remaining way scanning can be broken on a device, now that the decoder no longer depends
  on anything the platform downloads
- **Scan a value into a field** — a `text` or `number` field whose definition allows it shows
  small NFC / camera icons inside the input; the scanned payload becomes the field's value and
  goes through that field's own validation unchanged. QR **and** linear barcodes read on every
  device, including a handheld that has never had a network —
  see [docs/device-features.md](docs/device-features.md)

---

### Progress updates during a round

When an operator saves an asset, the tablet reports its changed readings at the next opportunity to connect. The supervisor can see how many assets are complete before final submission. A second operator who receives the reassigned round starts with the first operator's readings.

- Progress has a separate queue. A rejected update leaves local readings and normal final delivery intact.
- Each tick sends only changes. Pending progress is excluded from the pending submissions count. The fill page shows when progress last reached the server.
- Offline changes stay queued until connectivity returns.
- Saving round-level questions sends them immediately when online. The status below the button shows queued, delivered or refused.

See [sync.md](docs/sync.md) and the backend's [log-sheet guide](../backend-offline-first/docs/log-sheets.md), §3.5.

---

## Prerequisites

| Tool | Version / Notes |
|------|-----------------|
| Node.js | 20+ |
| npm | Bundled with Node.js |
| Backend | `backend-offline-first` running on port **8081** |
| Network (mobile testing) | PC and phone on the **same Wi‑Fi** |
| Mobile browser | **Chrome on Android** (NFC + PWA). iOS Safari supports PWA install but not Web NFC |

**Windows — if `node` is not in PATH:**

```powershell
$env:PATH = "C:\Program Files\nodejs;$env:PATH"
```

---

## Technology Stack

| Layer | Technology |
|-------|------------|
| UI | React 18 + TypeScript |
| Build | Vite 5 + `vite-plugin-pwa` (Workbox `generateSW`) |
| Components | MUI v5, full RTL via `@emotion/cache` + `stylis-plugin-rtl` |
| Local storage | Dexie 4 (IndexedDB), schema version **5** (`version(1)` closed; `version(4)` lookup lists; `version(5)` form carrier) |
| Global state | Zustand |
| Forms | React Hook Form |
| QR / barcode decoding | `zxing-wasm` 3.1.6 (`zxing-cpp` as WebAssembly) — one decoder for both deliveries, reading QR and nine linear symbologies. `zxing_reader.wasm` is 925 KB and **must stay in the workbox `globPatterns`**, or scanning dies as soon as a tablet is offline. The platform `BarcodeDetector` is deliberately unused |
| Routing | React Router v6 |
| Font | Vazirmatn (self-hosted) |
| i18n | Custom module `src/i18n/` + `fa.ts` |
| Dev HTTPS | mkcert (`certs/`) or `@vitejs/plugin-basic-ssl` fallback |

---

## Offline-First Architecture

```
┌─────────────────────────────────────────────────────────────┐
│  React UI                                                    │
│    ↕ Zustand store                                           │
│  IndexedDB (Dexie)  ← local source of truth                  │
│    • authSession, settings, per-sheet bundles, log sheets, form drafts, …  │
│  Service Worker (Workbox)  ← precached app shell (dist/)     │
└─────────────────────────────────────────────────────────────┘
         │ online                              │ offline
         ▼                                     ▼
   Spring Backend (:8081)              IndexedDB + SW cache only
   /api/bootstrap, inbox bundles, batch
```

**Layering (target):** Prefer `src/services/api/index.ts` for REST and `src/services/storage/index.ts` for IndexedDB. Hooks and most UI follow this; a few pages call the API module directly for operational actions (claim, bundle refresh on fill page).

```
Server REST API
  ↕ src/services/api/index.ts
IndexedDB (Dexie)
  ↕ src/services/storage/index.ts
Hooks (useLogSheets, useFieldDefinitions, …)
  ↕
React components
```

---

## Project Structure

To find the file behind one matter (filling, sync, a button, sign-in, cleanup), use the map in [docs/architecture.md](docs/architecture.md#where-to-look-for-a-matter).

```
src/
├── components/
│   ├── auth/           ProtectedRoute, PermissionRoute
│   ├── common/         SyncStatusBar, InstallPwaPrompt, LogSheetIdentityMeta, ScopeLabel
│   ├── forms/          DynamicClassForm, DynamicFormField
│   ├── layout/         AppLayout, Header, Sidebar
│   └── logsheet/       AssignOperatorDialog, EntryTimestampsMeta
├── hooks/
│   ├── useAuth.ts              Session restore, login/logout
│   ├── useInboxSync.ts         Inbox pull + offline snapshot + pre-provision
│   ├── useMasterDataSync.ts    Bootstrap pull on start / online (operational units only; name is legacy)
│   ├── useSync.ts              SyncManager lifecycle
│   ├── useLogSheets.ts         Local log sheet list
│   ├── useFieldDefinitions.ts  Field definitions per asset class
│   ├── useNFC.ts               Web NFC reader lifecycle
│   ├── useSettings.ts          Device settings read/write
│   └── useOnlineStatus.ts      navigator.onLine → store
├── pages/
│   ├── LoginPage.tsx
│   ├── Dashboard.tsx
│   ├── LogSheetListPage.tsx    Inbox (active) + history
│   ├── LogSheetFillPage.tsx    Fill log sheet + NFC
│   ├── FormListPage.tsx        Open forms and سوابق فرم‌ها
│   ├── FormFillPage.tsx        Ad-hoc form fill (window scroll)
│   ├── NfcInspectPage.tsx      Admin + online only — raw tag JSON, asset lookup,
│   │                           bind the scanned chip UID to the asset
│   └── SettingsPage.tsx        Admin only
├── services/
│   ├── api/            client.ts + all endpoints (index.ts)
│   ├── auth/           Session in IndexedDB + sessionContext (shared tablet isolation)
│   ├── nfc/            Web NFC abstraction
│   ├── storage/        Dexie db (schema version 5; version 1 closed), repository,
│   │                   fieldDefinitions, formDefinitions, formSubmissions,
│   │                   inboxCache, logSheetArchive, nfcFaultReports
│   ├── forms/          form lookup lease (`requiredFormLookups`)
│   ├── lookups/        lookup store; `clearAllLookups` on sign-out
│   └── sync/           SyncManager, pullBootstrap, pullInbox, mergeLogSheetBundle,
│                       logSheetSync, formDraftSync, formSubmitSync, formHistorySync, cleanup
├── store/              Zustand
├── types/              Domain types + auth + sync
├── utils/              logSheetStatus, fieldValidation, ids, scopeLabels, fieldOptions
└── i18n/fa.ts          Persian UI strings

certs/                  mkcert output (gitignored): cert.pem, key.pem, rootCA.crt
tsconfig.vitest.json    TypeScript project for unit tests (vitest imports)
scripts/
  setup-mkcert.ps1      Generate trusted LAN certificates + phone instructions
  generate-icons.js     PWA icons
```

---

## npm Scripts

| Command | Port | HTTPS | Purpose | Offline PWA |
|---------|------|-------|---------|-------------|
| `npm run dev` | 5173 | No | Desktop development | No |
| `npm run dev:mobile` | 5173 | Yes (mkcert or self-signed) | Mobile dev with hot reload | **Do not install PWA from this** |
| `npm run build` | — | — | Production build → `dist/` (uses `.env.production`) | — |
| `npm run build:mobile` | — | — | **Tablet / nginx deploy** → `dist/` (uses `.env.mobile`) | **Yes** |
| `npm run preview` | 4173 | No | Preview production build locally | Partial |
| `npm run preview:mobile` | **4173** | Yes (mkcert) | **Real PWA test and install** | **Yes** |
| `npm run setup:mkcert` | — | — | Create trusted dev certificates | — |
| `npm run icons` | — | — | Regenerate every icon PNG from the SVG sources (see [App Icon](#app-icon)) | — |
| `npm run build:apk` | — | — | **Android app** → `android/app/build/outputs/apk/debug/app-debug.apk` (see [docs/apk.md](docs/apk.md)) | **Yes — bundled** |
| `npm run icons:apk` | — | — | Android launcher icons and splash, from the same SVG sources | — |
| `npm run ca:apk` | — | — | Copy `certs/rootCA.crt` into the Android project so the app trusts this site's nginx | — |
| `npm run lint` | — | — | ESLint | — |
| `npm run typecheck:tests` | — | — | Types of the tests as well (`tsconfig.vitest.json`) | — |
| `npm test` | — | — | `typecheck:tests`, then the Vitest unit tests (`src/**/*.test.ts`) | — |

**Typecheck:** `build` / `build:mobile` run `tsc` with test files excluded from `tsconfig.json`; `npm test` checks the types of the tests first and stops on an error.

### Why two ports (5173 vs 4173)?

| | `:5173` dev | `:4173` preview |
|--|-------------|-----------------|
| **Served content** | Live Vite source (`/src/...`) | Built files in `dist/` |
| **Service Worker** | Dev SW — incomplete precache | Full precache (~30+ JS/CSS/font files) |
| **Wi‑Fi off** | Phone cannot reach PC → **white screen** | Shell from cache → **UI loads** |
| **Use for** | Code debugging | PWA install + offline testing |

> **Golden rule:** Install the PWA only from `https://<PC-IP>:4173`, never from `:5173`.

---

## Local Development (PC)

```bash
npm install

# Terminal 1 — backend
cd ../backend-offline-first
./mvnw spring-boot:run   # Windows: .\mvnw.cmd spring-boot:run

# Terminal 2 — frontend
cd offline-first-pwa
npm run dev              # http://localhost:5173
```

Where API calls go depends on how the app is running (full rules in [Server URL rules](#server-url-rules-srcservicesapiclientts)):

- **A production bundle in a browser** (nginx, `npm run preview`, `preview:mobile`) always calls
  **its own origin** — every one of those proxies `/api` there. Nothing to configure, and the same
  `dist/` works under any name or IP with no rebuild.
- **The APK** calls the address stored on the device, seeded on a fresh install from
  `VITE_SERVER_URL` in `.env.mobile`; an administrator changes it in **Settings**.
- **`npm run dev`** has no `/api` proxy, so it uses the stored address, then `VITE_SERVER_URL`,
  then `http://localhost:8081` — an admin can set `http://localhost:8081` in Settings after login.

```bash
npm run build
npm run preview          # http://localhost:4173 — proxies /api to :8081; no HTTPS, limited mobile testing
```

For NFC, trusted HTTPS, and real offline PWA behavior, follow [Mobile & PWA Testing](#mobile--pwa-testing-full-guide).

---

## Mobile & PWA Testing (Full Guide)

### Step 0 — Install dependencies

```powershell
cd offline-first-pwa
npm install
```

### Step 1 — Start the backend

```powershell
cd ..\backend-offline-first
.\mvnw.cmd spring-boot:run
```

The API listens on `http://127.0.0.1:8081`. In **mobile mode**, Vite proxies `/api` to the backend so the phone uses a single HTTPS origin.

### Step 2 — Find your PC LAN IP

```powershell
ipconfig
```

Example: `192.168.1.101`. PC and phone must be on the same subnet.

### Step 3 — Mobile environment file

```powershell
copy .env.mobile.example .env.mobile
```

Edit `.env.mobile`:

```env
VITE_SERVER_URL=https://192.168.1.101:4173
```

- Use your real PC IP.
- Port **4173** is for the installed offline PWA (`preview:mobile`).
- This is the address the **APK** starts with on a fresh install. The browser build does not use
  it: a production bundle in a browser talks to the origin it was opened from, which
  `preview:mobile` proxies to the backend.

> **`.env.mobile` is gitignored, so a fresh clone does not have one — and the build will stop
> until you create it.** `npm run build:mobile` and `npm run build:apk` both refuse to build when
> `VITE_SERVER_URL` is missing, or is not `https://`. Without that check the build succeeded and
> quietly shipped `http://localhost:8081`, which reaches an operator as «ارتباط با سرور برقرار
> نشد» — indistinguishable from a dead network. `dev:mobile` and `preview:mobile` are not gated.

### Step 4 — mkcert (trusted HTTPS)

```powershell
npm run setup:mkcert
# or with explicit IP:
.\scripts\setup-mkcert.ps1 -Ip 192.168.1.101
```

Expected output in `certs/`:

```
certs/cert.pem      ← server certificate (PC only)
certs/key.pem       ← private key (PC only)
certs/rootCA.crt    ← install on phone
```

When `certs/cert.pem` exists, Vite uses mkcert automatically. Terminal shows:

```
[mobile] HTTPS: mkcert (certs/cert.pem)
```

If you see `WARNING: No certs/cert.pem`, Vite falls back to self-signed `basic-ssl` (red lock, no install prompt).

Configuration is in `vite.config.ts` — `loadMkcertHttps()` reads `certs/cert.pem` and `certs/key.pem` when `--mode mobile` is active.

### Step 5 — Install CA on the phone

**Android:**

1. Copy **`certs/rootCA.crt`** to the phone (not `cert.pem`).
2. Settings → Security → Encryption & credentials → Install a certificate → **CA certificate**
3. Select `rootCA.crt` and confirm.
4. Force-stop Chrome and reopen.

Use **CA certificate**, not Wi‑Fi/VPN user certificate (wrong type → lock stays red).

**iOS:** Install the profile → Settings → General → About → Certificate Trust Settings → enable full trust for mkcert.

### Step 6 — Build and preview

```powershell
npm run build:mobile
npm run preview:mobile
```

The Service Worker only precaches production files in `dist/`.

### Step 7 — Open on the phone

```
https://192.168.1.101:4173
```

- SSL lock should be green/trusted.
- Log in once.
- Browse a few pages so caches warm up.
- Wait for inbox sync (assigned work appears under **My Work**).

### Step 8 — Install the PWA

**Android Chrome:** Install banner in the app, or menu ⋮ → **Install app**.

**iOS Safari:** Share → **Add to Home Screen** (no `beforeinstallprompt`).

### Step 9 — Test offline

1. Turn off Wi‑Fi on the phone.
2. Open the **installed PWA** (not a Chrome tab).
3. UI should load from cache; data from IndexedDB.
4. Continue assigned log sheets, scan NFC, save forms.
5. Inbox refresh, claim, assign — require network again.

---

## HTTPS and mkcert (Development Only)

| Requirement | Why HTTPS |
|-------------|-----------|
| Web NFC | Secure context only |
| PWA install | Chrome installability criteria |
| Service Worker | Required on non-localhost origins |

| Certificate type | Lock | Auto install |
|------------------|------|--------------|
| Self-signed (basic-ssl) | Warning / red | No |
| mkcert + CA on phone | Trusted | Yes (Android) |
| Real SSL (production nginx) | Trusted | Yes |

**Production does not use mkcert.** Copy `dist/` to nginx and configure real SSL there (see [Production Deployment](#production-deployment)).

Install mkcert on Windows if needed:

```powershell
winget install FiloSottile.mkcert
npm run setup:mkcert
```

---

## Installing the PWA on a Phone

### Android auto-install requirements

1. Trusted HTTPS (mkcert CA on device, or production cert)
2. Valid `manifest.webmanifest` + 192/512 icons
3. Registered Service Worker
4. User engagement on the site
5. Install from **port 4173**, not 5173

### Why the same install sometimes carries a Chrome badge

Two different things are called "install", and which one you get is decided by the network the
tablet is on at that moment — not by anything in this repository.

| | What you get | When |
|---|---|---|
| **WebAPK** | Its own icon in the app drawer, no Chrome badge, its own entry in Recents, fully standalone | Chrome could reach Google's minting service |
| **Legacy shortcut** | Home-screen icon with a small Chrome badge, and Chrome UI may remain visible | It could not |

A WebAPK is **built on Google's servers**: Chrome posts the manifest and icons it has already
fetched, and receives a signed APK. That call needs working internet and Play Services *at the
moment of installation*. On an isolated plant network it cannot happen, so Chrome falls back to
the shortcut. Nothing is wrong with the manifest when this happens — the same build installs
cleanly on a tablet that has a route to the internet.

Two consequences worth knowing. Google's servers never contact **your** server, so a private
origin can still be minted — a tablet that is on plant Wi-Fi *and* has any internet path can
produce a proper WebAPK for `https://pwa.hnp.com`. And the manifest and icons do leave the site in
that request, which is a decision for whoever owns the plant's network policy, not a technical
detail.

Once installed, a WebAPK keeps working offline; only a change to the **manifest** (name, icons,
scope) needs internet again. Code and service-worker updates do not.

### Installing without internet at all — TWA

Where the fleet never has an internet path, or where sending the manifest to Google is not
acceptable, the alternative is to wrap this PWA in a **Trusted Web Activity** and install a real
APK you build and sign yourself. It reuses Chrome's engine *and its storage for this origin*,
which is the property that matters here: the operator's IndexedDB, service worker and unsynced
drafts survive the switch, where a WebView wrapper would strand them in a separate partition.

Mentioned as an option, not a procedure. The pieces it needs are `@bubblewrap/cli` (or
PWABuilder) on a machine with internet to build, a signing key kept for the life of the app, and
`/.well-known/assetlinks.json` served from this origin carrying that key's SHA-256 fingerprint —
Chrome fetches it from your server on the device, so verification itself works offline.

---

## The Android App (APK)

The same app, packaged with Capacitor. It exists for two things a browser on a plant network
cannot do.

**NFC on a device that is not Chrome.** Web NFC is a Chrome API — and, the part that surprises
people, it is not in Android's WebView either. The APK ships a native NFC plugin that reads tags
through `NfcAdapter` and hands them to the *same* decoder the browser path uses, so a tag reads
identically either way.

**Installing with no internet.** Chrome's install path works, but the WebAPK behind it is minted
on Google's servers at install time. A tablet with no route outside cannot install a PWA properly
and silently ends up with something closer to a bookmark. An APK is a file: copy it from a USB
stick and it carries everything with it.

| | |
|---|---|
| **App name / package** | MFDCS · `com.hnp.mfdcs` |
| **Build** | `npm run build:apk` — no Android Studio needed, just the SDK command-line tools |
| **Output** | `android/app/build/outputs/apk/debug/app-debug.apk` |
| **Talks to** | the **same nginx** the browsers use — `VITE_SERVER_URL` in `.env.mobile` on a fresh install, then whatever an administrator sets in **Settings** — never the backend directly |
| **Web assets** | bundled into the APK, so it opens with no network at all |
| **Permissions** | camera, microphone, location, NFC — every `<uses-feature>` optional, so a tablet without one still works |
| **Signing** | the local **debug key**, deliberately — see the update procedure below |
| **Hardened** | `debuggable` and `allowBackup` are both **off**: no USB debugger over the operator's readings, no `adb backup` of the database |

**It trusts this site's certificate authority out of the box.** An Android app ignores a CA the
user installed by hand — it trusts only the system store — so the CA is bundled into the APK by
the build. The practical effect is that a tablet needs the APK and nothing else: no certificate
installation step per device.

That bundled copy is **separate from the CA installed on the tablet for Chrome**. The app reads
only its own; the browser reads only the device's. Rotating the CA means updating both.

**Updating a tablet is uninstall, then install** — not an update in place. That is what makes the
debug signing key sound: a fresh install compares no signatures, so it does not matter which key
or which machine built the APK. The price is that **uninstalling deletes the local database**, so a
tablet must be online and confirmed fully synced *against the server* before it is wiped. The
device's own pending badge is scoped to the signed-in operator and cannot answer that question for
the tablet — [docs/apk.md §10](docs/apk.md) explains why, and it is the step to get right.

The full account — the payload contract with the NFC plugin, the manifest, what is committed, the
keystore decision, and **exactly what to rebuild when the address, the certificate, an icon or the
app itself changes** — is in **[docs/apk.md](docs/apk.md)**.

> The APK and `dist/` are two deliveries of one codebase. Change the app and both need rebuilding,
> or the tablets and the browsers are running different versions.

---

## Authentication and Roles

### Session storage

Login returns JWT + roles + permissions + `expiresAt`. Stored in IndexedDB `syncMeta` key `authSession`.

### App startup

1. `useAuthInit` reads session from IndexedDB.
2. Valid session → dashboard (no login screen).
3. **Online** + expired JWT → session cleared, redirect to login.
4. **Offline** + expired JWT → session still accepted (offline-first) — **unless the plant switched on
   the offline-session lock** (backend V28, panel Settings, off by default): a session the server has
   not answered for that many hours, or whose device clock reads earlier than the last answer, locks
   and asks for the password again (which needs the network). The lock is a sign-out: lookup lists
   go (`clearAllLookups`, form lists and round lists) and the form lease key goes with them.
   Unsent rounds, form drafts, queued finals and signature blobs stay and are sent after the next
   sign-in. The app warns hours before, and never locks over an open asset form.
   See [docs/sync.md](docs/sync.md) «The offline-session ceiling».
5. **Login** always redirects to `/` (never restores a previous user’s deep link).
6. The login form submits through its button or the keyboard’s **Enter / Go** action.
7. **User switch** on a shared tablet clears inbox cache and isolates other users’ local work (`sessionContext.ts`). See [Shared Tablets and Enterprise Sync Policy](#shared-tablets-and-enterprise-sync-policy).
8. **A wipe the server ordered is finished before anything else** (backend V28, *wipe on revoke*). An administrator who revokes this device may order it emptied; the order arrives on the login page, at the next sign-in, or — while someone is signed in — through the tablet's own check at most every 30 minutes online (which also signs out a device revoked while enrolment is on, keeping its work), the app reloads and deletes **everything it holds — unsent rounds included** — before the database opens, keeps only the server address, and confirms with its device key. The login page then says «به دستور مدیر سامانه، همهٔ داده‌های این برنامه از این دستگاه پاک شد…»; the tablet must be enrolled again. See [docs/sync.md](docs/sync.md) «Wipe on revoke».

### The one-time code (backend V82)

For a person the administrator chose, a right password is followed by a six-digit code sent to their phone or e-mail. The login page
then asks for it (`SignInCodeForm`), with a countdown and «ارسال دوبارهٔ کد». Nothing of it is stored on the tablet, and the
password is cleared from the login form when the code is asked for: «بازگشت» shows the name and an empty password. Only a sign-in
with the server asks: a session already here, offline work and its delivery do not. The rules and the calls are in the backend's
`docs/sign-in-code.md`.

### The captcha (backend V86)

Where the site asks tablets for one, the login page shows a picture of five digits above «ورود» and a field for them (`CaptchaBox`,
`useLoginCaptcha`), with «تصویر جدید» beside it. The digits may be typed with a Persian, Arabic or Latin keyboard. The picture is
drawn by the site's own server and arrives as data in the answer, so nothing is fetched from the internet. It answers for one attempt:
after any failed one a new picture is shown, and one left open longer than it lives is renewed when somebody touches the form.
The page asks for it only once the server answers. An older server (`404`) or a site that does not ask tablets shows no picture, and
the sign-in is the one it always was. A session already here, offline work and its delivery never ask for it. A tablet with an app older
than this one is told to update, so install the new app **before** switching the setting on for tablets.

### The device clock

Deadlines and the completion time are decided on **the server's clock as this tablet measured it** (on sign-in, bootstrap and every inbox pull), never earlier than the server time it last saw — so a tablet whose clock runs fast does not turn on-time work into late work, and one set back cannot reopen a deadline the server had already seen pass. Settings shows the measured difference («اختلاف ساعت این دستگاه با سرور»). A tablet whose clock stands before its last contact with the server, as after a flat battery, shows a warning on every page until the clock is set; work goes on, and the server marks its time as not certain. See [docs/sync.md](docs/sync.md) «The server's clock, on this device».

### Roles (frontend checks)

| Role | Code | Typical access |
|------|------|----------------|
| Admin | `ADMIN`, `HIGH_USER` | **Settings** and the **NFC tag inspector**. Master data, the asset registry and log sheet templates are managed in the web admin panel, not in the PWA. |
| Supervisor | `SUPERVISOR` (+ admin roles) | Team inbox, release, assign/reassign; manual NFC; pickup pool visibility per backend rules |
| Senior operator | `SENIOR_OPERATOR` | Manual NFC tag entry (always); web fill permission |
| Operator | `OPERATOR` | Dashboard, log sheets, NFC scan only (manual tag only if admin enabled **Allow manual tag entry** on the tablet) |

Helpers in `src/types/auth.ts`: `hasPlantWideScope()`, `canManageNfcSerial()`, `canAssignWork()`, `canEnterTagManually()`, `hasPermission()`.

> **These read permissions, never role names.** A role duplicated from `ADMIN` copies its
> permissions but gets a new code, so a `roles.includes('ADMIN')` check turned the copy away from
> screens the server would have served it. Each helper uses a permission whose grant set is
> identical to the role test it replaced, so the table above is unchanged in practice. Route
> guarding is `PermissionRoute` (formerly `AdminRoute`), which takes a predicate.

**Note:** `ADMIN` / `HIGH_USER` also get manual entry via permission `GET:/log-sheets/{id}/fill` if they use the mobile fill UI.

**Note:** Filing an NFC fault report (the "اعلام خرابی NFC" icon, distinct from manual tag entry) requires its own permission, `POST:/api/nfc-fault-reports/batch` — see [NFC fault reports](#nfc-fault-reports-per-asset-unlock). It is not implied by any role above; check role-permission assignments in the web admin panel.

---

## Navigation and Permissions

| Route | Who |
|-------|-----|
| `/` | All authenticated users |
| `/logsheets/active` | All — inbox + my work |
| `/logsheets/history` | All — completed / failed / archived snapshots (see below) |
| `/logsheets/:localId` | All — fill page |
| `/forms` | `canFillForms` — `GET:/api/forms` or draft or submit permission. Open drafts |
| `/forms/history` | Same gate — سوابق فرم‌ها (submitted / approved / voided) |
| `/forms/new/:formId` | Same gate — start a draft |
| `/forms/:localId` | Same gate — continue a draft or open a filing |
| `/verify` | `canVerifyForms` — `POST:/api/form-verifications` (backend V74). «استعلام فرم / مجوز»: an approved filing looked up by number, typed or scanned. **Online only**; nothing is stored |
| `/nfc-inspect` | Gated on `POST:/api/asset-entries/{id}/nfc-serial` (`PermissionRoute` + sidebar) — online-only NFC tag inspector |
| `/settings` | Gated on `CAP:SCOPE_PLANT_WIDE` (`PermissionRoute` + sidebar) — server URL, sync interval, screen orientation, and a read-only **Server policy** card listing the switches the server owns: chip-serial scan check, manual NFC tag entry, and image annotation |

Operators see Dashboard and Log Sheets. Forms appear when the session holds a forms permission (`canFillForms`).

The removed admin routes `/master-data/*`, `/logsheet-templates`, `/admin` and `/records` all redirect to `/`, so old bookmarks and PWA shortcuts land somewhere sensible instead of a blank screen. Those surfaces live in the web admin panel; the PWA only ever consumes reference data through log-sheet bundles.

---

## Device Configuration (Settings)

**Who:** `ADMIN` / `HIGH_USER` only (`/settings`).

Settings are stored in IndexedDB (`settings` table, single row). They apply to **every user** on that tablet after save (not per login).

| Field | Purpose |
|-------|---------|
| **Server URL** (`serverUrl`) | Where API calls go. **In a browser it is the page's own origin and is shown read-only.** In the APK an administrator edits it: **validated, stored normalised, refused unless the server answers at the new address, and changing its origin logs you out** — see [Server URL rules](#server-url-rules-srcservicesapiclientts). |
| **Sync interval** | Outbound sync timer in seconds (stored as ms; default 30 s from `DEFAULT_SETTINGS`). |

#### What these two actually control

**Server URL** is decided in exactly one place — `getSettings()` (via
`src/services/settings/deliveryServerUrl.ts`), which `getBaseUrl()` in
`src/services/api/client.ts` calls before every request — and it is the prefix of every HTTP call:
login, inbox, bootstrap, log-sheet submission, attachment upload and download. It is also printed
on the login screen so an operator can see which server they are about to hand a password to.

It is **fixed in a browser.** A production bundle there ignores the stored value and uses the
page's own origin, because nginx serves the app and `/api` from one origin and its CSP
(`connect-src 'self'`) refuses any other; the field is read-only. It matters in the **APK**, whose
page origin is Capacitor's local asset server (so the stored address *is* the server), and under
`npm run dev`, where Vite on `:5173` has no proxy and the backend is on `:8081`. Wherever it is
editable, a save is validated, refused unless the server answers at the new address, and an origin
change ends the session — see [Server URL rules](#server-url-rules-srcservicesapiclientts).

**Sync interval** is the period of the `setInterval` in `SyncManager.scheduleInterval()`. Each tick
is **outbound only**:

- queued log sheets are submitted
- queued NFC fault reports are submitted (when the user holds the permission)
- **attachments are uploaded** — they queue independently of sheets, which is why a tick still has
  work to do when no sheet is pending
- expired sheets are marked

Inbox and master data are **not** on this timer; they refresh on their own schedule (bootstrap when
older than an hour). So lowering this number does not make new work arrive sooner — it only pushes
finished work up sooner. The timer is not the only trigger either: the browser's `online` event
fires a pass immediately, so a tablet coming back from offline does not wait for the next tick.
Passes never overlap (`syncInFlight`), and a pass while offline returns at once.

Range **10 s – 1 hour**, clamped on the way to storage rather than trusted: `min`/`max` on an
`<input type="number">` are a hint the browser may ignore, and an emptied box yields
`Number('') === 0` — a zero-delay sync loop against the server.

> **A saved interval takes effect at once** (2026-12-22). `useSyncManager` reads it when `AppLayout`
> mounts; saving Settings calls `syncManager.changeInterval(...)`, which moves the running timer and
> never starts a loop that was stopped.

| Setting (continued) | Behaviour |
|---|---|
| **Screen orientation** (`screenOrientation`, admin-only) | `auto` (default), `portrait` or `landscape`. Stored **on the device** and never synced — it depends on how that particular tablet is mounted, so a shared account must not drag one device's choice onto another. Re-applied on every launch, because an orientation lock does not survive the app closing. Locking generally works only in the **installed** PWA on Android; where the browser cannot lock (desktop, iOS Safari) the app simply rotates freely and the Settings screen says so once. |

> There is no operator-name or location field any more. The signed-in user's own name is used wherever a name is needed (log-sheet operator label, NFC fault-report reporter) — on a shared tablet a device-wide typed name attributed everyone's work to whoever the admin entered once.

### What this screen no longer decides

Two switches were removed from it, and neither moved somewhere else on the device.

| Was a device switch | Now |
|---|---|
| **Allow manual tag entry** | **A server-owned policy ANDed with a permission.** The manual-entry box appears only when the site policy `nfcManualEntryEnabled` is on *and* the signed-in user holds `GET:/log-sheets/{id}/fill`. As a device switch it granted the ability to *everyone* on that tablet, so anyone who could open Settings could let a whole shift type tags instead of scanning them — which is the entire point of the NFC step. It only ever restricts now. Both values, and the effective answer for the signed-in user, are listed read-only on this screen. Unrelated to the NFC-fault fallback, which unlocks one asset after a report is filed. |
| **Chip-serial scan check** (`nfcStrictSerialMatch`) | **A plant-wide rule set in the web panel** (Settings → اسکن NFC, on by default), shipped on `/api/bootstrap` and applied without a restart. Record 1 can be copied onto any blank tag, so the serial is the only part of a scan that means "I stood in front of this equipment" — one plant, one answer, rather than each tablet deciding for itself. |

The Settings screen now **shows** both, read-only and admin-only, alongside the attachment
ceilings, so an admin can see which rules a device is running under. Also listed there:
**علامت‌گذاری روی عکس** — the annotate-before-save step, likewise set in the web panel.

### Fonts: nothing is read off the device

Vazirmatn is a real dependency (`package.json` → `vazirmatn`), imported in `src/main.tsx`, emitted
into the build as nine `woff2` files and **precached by the service worker** (`globPatterns`
includes `woff2`), so it is present on the very first offline launch.

That matters because a CSS font stack is resolved **per glyph**, not per element. The stack used to
end in `"Tahoma", "Arial"` — neither of which exists on Android, so anything Vazirmatn did not cover
fell through to whatever that vendor ships, and two tablets running identical code showed the same
screen differently. Identifiers were worse: they used the bare `monospace` keyword, which is
whatever the *browser* has configured as its fixed-width font.

There are now two stacks, exported from `src/theme/index.ts` and used everywhere:

```ts
export const FONT_SANS = '"Vazirmatn", sans-serif'
export const FONT_MONO = '"Vazirmatn", monospace'
```

Vazirmatn is not monospace, so `fontVariantNumeric: 'tabular-nums'` is applied where identifiers
are shown, keeping digits in a column. The trailing generic is a last resort, reachable only if the
bundled font fails to load.

`src/theme/noSystemFonts.test.ts` fails the suite if a named device font reappears, if a stack
starts at a generic keyword, if the Vazirmatn import or dependency is dropped, if the font package
ever points at a remote URL, or if the service worker stops precaching `woff2`.

### Server URL rules (`src/services/api/client.ts`)

Which address a device uses is decided on every read of the settings, by
`src/services/settings/deliveryServerUrl.ts`:

1. **A production bundle in a browser** (served by nginx, `npm run preview` or `preview:mobile`)
   uses **the page's own origin — always.** The stored value and `VITE_SERVER_URL` are ignored.
   All three serve the app and proxy `/api` on one origin, and nginx's CSP (`connect-src 'self'`)
   refuses every other origin anyway, so any other address could only break the device. This is
   what lets one `dist/` work under a new domain, or under a domain and an IP at the same time,
   **with no rebuild**: each origin talks to itself. A row an older build seeded with some other
   address is overridden on the next request and rewritten on the next settings save.
2. **The APK** uses the address stored on the device; on a fresh install, `VITE_SERVER_URL` from
   the build; failing both, `http://localhost:8081`. **Never the page origin** — inside the app
   that is `https://localhost`, Capacitor's local asset server, which has no `/api`. Any
   `window.Capacitor` global counts as the app (`hasCapacitorGlobal()`), because mistaking the app
   for a browser would point its login at that asset server.
3. **`npm run dev`** keeps the same rule as the APK (stored, then `VITE_SERVER_URL`, then
   `http://localhost:8081`): Vite's dev server on `:5173` has no `/api` proxy.

At request time an address whose origin equals the page's goes out **relative** (`/api/...`);
any other goes out absolute.

**Saving this setting is not a plain field edit.** In a browser the field is read-only. Where it is
editable (the APK, `npm run dev`), the API client attaches the current JWT to whatever URL the
setting holds, so pointing it at another host would hand this plant's bearer token to that host on
the very next request — and an address that does not work strands the device, because getting back
to this screen needs a login, and the login goes to the stored address. Four rules apply on save:

1. **Validated.** `http`/`https` only, a real host, and **no path, query or fragment** — every
   request appends its own path, so `https://host/api` would produce `/api/api/…`.
2. **Stored normalised** to scheme + host + port (`URL.origin`), so a trailing slash, a stray
   space or an odd case never reaches a request URL.
3. **The new server must answer first.** On an origin change the page asks for confirmation, then
   sends `GET /api/health` to the new address — the login page's own probe, resolved the same way.
   No healthy answer within 5 s (a typo, an `http://` address the APK refuses to send, a
   certificate from a CA the app does not trust, a server that is down) and the save is **refused
   with nothing changed**: same address, same session, sync still running.
4. **Changing the origin ends the session.** Once the new server has answered, the page stops the
   sync manager, clears the stored session, writes the new address, and reloads onto the login
   screen. Unsynced work is not touched: it goes to the new server at the next login.

That order is load-bearing, not cosmetic: writing the address first leaves a window in which a
background sync reads the **new** server and the **old** token together; tearing the session down
before the probe would strand the device on an address nobody can log in to. A trailing slash or a
change of letter case normalises to the same origin and logs nobody out.
`applyServerUrlChange.test.ts` asserts the sequence.

| Deployment | Browser | APK (`VITE_SERVER_URL` / Settings) |
|------------|---------|-------------------------------------|
| nginx PWA + proxy | nothing to set — its own origin | `https://192.168.1.4` (the nginx address, never Spring's) |
| Local `preview:mobile` | nothing to set — its own origin | `https://<PC-LAN-IP>:4173` |
| Local desktop dev (`npm run dev`, no proxy) | `http://localhost:8081` in Settings | — |

**Production checklist:** build with `.env.mobile` (the address a fresh APK starts with), copy
`dist/` to nginx, install the CA on browser tablets. A browser tablet needs no address configured;
Settings shows the origin it is using, read-only.

#### Moving the server to a new address

**Browser tablets — no rebuild.** The same `dist/` answers under the new name as soon as nginx
does. But **each origin has its own local data**: IndexedDB, the installed PWA and the login are
per origin, so a tablet that worked on `https://abc.com` finds an empty app on `https://cbd.com`,
and anything it has not synced is still sitting under `abc.com`. Nothing is deleted; it is just
only reachable from the old name. So:

1. Make nginx answer on **both** names for a while: a certificate whose subjectAltName lists both
   (an IP as an `IP:` entry, never `DNS:`), and DNS for the new name on the plant network.
   In the Docker image `PWA_SERVER_NAME` restricts nothing — it removes nginx's stock site, so its
   one `server` block per port answers every name — and needs no change. On a **hand-configured**
   nginx ([docs/deployment.md](docs/deployment.md)), add the new name to `server_name` in both
   blocks: another site on the same nginx could otherwise be the one that answers it.
2. Let every browser tablet sync on the **old** name (pending count zero).
3. Only then retire the old name. **Do not redirect** it to the new one in the meantime: a
   redirected `/api/` request lands on another origin, and the CSP refuses it — the old tablets
   could then never sync.

**APK tablets — no rebuild either**, but an administrator visits each one:

1. Keep the old address working until every tablet has moved — an administrator can only reach
   Settings by logging in, and the login goes to the address the device already has.
2. The new certificate must come from **the same CA** the APK bundles (`certs/rootCA.crt`), with
   the new name in its subjectAltName. A different CA needs a rebuilt APK ([docs/apk.md §5](docs/apk.md)).
3. Log in as an administrator → **Settings** → the new address → Save. The app checks that the
   server answers there first; if it does not, nothing changes. If it does, the app logs out and
   reloads onto the login screen for the new address. Unsynced readings stay on the device and go
   to the new server at the next login.
4. Rebuild the APK with the new `.env.mobile` only for **fresh installs**: an update never changes
   the address of a tablet that already has one ([docs/apk.md](docs/apk.md), "The server address
   changed").

---

## App Icon

One artwork, two SVG sources, and a script that rasterises both. **Everything is
committed** — the build never runs the script, so a plain `npm run build` cannot
fail because of it.

| File | Role |
|------|------|
| `public/icons/icon.svg` | The artwork. Full-bleed with rounded corners; used wherever the icon is shown **unmasked** (browser tab, iOS home screen, backend favicon). |
| `public/icons/icon-maskable.svg` | The same artwork scaled into Android's safe zone, brand colour bleeding to all four edges. Used for `purpose: "maskable"`. |
| `public/icons/*.png` | Generated. Do not hand-edit — they are overwritten. |
| `scripts/generate-icons.mjs` | The rasteriser (uses `sharp`). |

### To change the icon

1. Replace **`public/icons/icon.svg`** with your artwork on a 512×512 `viewBox`.
2. Update **`public/icons/icon-maskable.svg`** to match. Keep the pattern already
   in that file: a full-bleed background rectangle, then the artwork wrapped in a
   `transform` that centres it and scales it down.
3. Run the generator, **before** building:

   ```bash
   npm run icons
   ```

4. Commit the regenerated PNGs together with the SVGs, then build as usual
   (`npm run build:mobile` for tablets).

The script writes `icon-192.png`, `icon-512.png`, `apple-touch-icon.png` and
`icon-maskable-512.png` into `public/icons/`, and also copies a 180×180
`favicon.png` into the backend repo's `src/main/resources/static/` so both apps
carry the same mark. If the backend lives somewhere other than
`../../JavaProject/backend-offline-first`, point the script at it:

```bash
BACKEND_STATIC_DIR=/path/to/backend/src/main/resources/static npm run icons
```

### Why the maskable variant is a separate file

Android does not draw the icon as given: the launcher applies its own mask —
circle, squircle, teardrop, depending on the device — and **crops everything
outside it**. Only the central circle of 80% diameter is guaranteed to survive.
An icon whose artwork reaches the edges therefore comes out with its corners and
edges shaved off after install. That is why `icon-512.png` (`purpose: "any"`) and
`icon-maskable-512.png` (`purpose: "maskable"`) are two different images rather
than one file declared `"any maskable"` — a single file cannot satisfy both, and
declaring it for both is what produced the clipped icon.

After changing the icon, reinstall the PWA on a test device: Android caches the
launcher icon from install time and will not pick up a new one on refresh alone.

---

## Dashboard

Route: `/` (all authenticated users).

| UI block | Behavior |
|----------|----------|
| Welcome | `username` and `fullName` from JWT session |
| Stat cards | **Open log sheets** and **submitted today**, counted from local log sheets (cards link to **Active log sheets**) |
| Whose numbers | **Only the signed-in user's own work** — supervisors included; their team's work lives in the inbox's team tab. `ADMIN` / `HIGH_USER` see the device-wide totals instead. The rule is in `src/utils/dashboardStats.ts`. |
| Pending sync | From `SyncManager.getPendingCount()` — submitted log sheets owned by the current user **plus** pending NFC fault reports if the role has `POST:/api/nfc-fault-reports/batch` |
| **ارسال‌نشده** (backend V25) | Rounds whose readings the server has received **in no form** — refused with nothing kept, or an expired/cancelled/revoked draft whose edits the server never kept. Red when non-zero, links to **History**. Not the queue (that is *Pending sync*) and not the last pass's failures. The same number, over the whole device, is on **بررسی سخت‌افزار دستگاه** and is reported to the panel per session («نشست‌های اپ موبایل»). Definition: `services/sync/undelivered.ts`; see [docs/sync.md](docs/sync.md) |
| **فرم‌های نرسیده** | Shown only when the server refused a finished form of this operator, or somebody else saved over it. Links to the form history, where it is corrected and sent again |
| Quick actions | Jump to `/logsheets/active` and `/logsheets/history` |
| Sync card | Last sync time, pending/failed counts, manual sync button when online |

Primary operator workflow is **Log sheets → Active**, not the dashboard stats.

**Saying why a round was not done (backend V79).** «نتوانستم انجام دهم» gives a reason for a round that could not be walked, and
«پایان ناتمام با دلیل» finishes one with work left. Both work offline, the reasons come from the server's list, and
the supervisor's decision comes back onto the round. Neither changes a reading.

**Work done late is sent, not dropped (backend V25).** A round finished after its deadline, and
the answers of a round left unfinished when its deadline passed, are sent once when the tablet
reconnects; the server keeps them for the supervisor without applying them. If the supervisor then
extends the deadline, the same work goes through on the next sync — the operator does nothing.

---

## Log Sheet Workflow

### 1. Inbox sync (online)

`useInboxSync` runs when the app goes online and when the user taps **Refresh inbox**.

```
GET /api/log-sheets/inbox
  → assigned[]     — full bundles (sheet + entries + scoped context) for my work
  → available[]    — pickup pool (metadata only)
  → teamOpen[]     — supervisor: in-progress work in the unit (metadata only)
```

Snapshot saved to IndexedDB (`inboxSnapshot`) for offline inbox display.

### 2. Pre-provisioning (online, automatic)

For every sheet in **assigned** (each item is a `LogSheetBundleDto`):

```
mergeInboxIntoLocalSheets(assigned[])
  → mergeBundleContextToDb()   — locations…assets for this sheet only (server wins)
  → applyLogSheetBundle()      — entries[] + local logSheets row
  → merge inbox metadata (dueAt, serverStatus, operatorName, assigneeUserId, …)
```

The user does **not** need to open the sheet first. After one successful inbox sync while online, assets, NFC tag IDs, and field definitions for that work are on the device for offline use.

**Note:** Pre-provision applies to **assigned** work only, not the pickup pool until claimed.

### 3. Opening a sheet

- **My Work → Start:** `ensureLocalLogSheet()` with optional online bundle refresh.
- **Never synced locally + offline:** blocked with “online required” message.
- **Shared tablet:** after login, user always lands on dashboard; only sheets assigned to the current user are shown.

### 4. Filling

- Tap asset card → view-only dialog.
- Scan NFC or manual tag (if allowed) → edit dialog for matching asset.
- Save entry → `formData` stored in local log sheet entries.
- Numeric fields show warning/danger range hints and live feedback.

### 5. Submit (local)

**Confirm submit** on fill page:

- `status: 'submitted'`
- `completedAt` / `submittedAt` = device timestamp
- `clientActionId` = UUID (idempotency)
- `syncStatus: 'pending'`

Submit is local only until sync succeeds.

**Revert to draft (offline only):** If the sheet is locally submitted but not yet synced (`syncStatus: pending`), still before deadline, and the device is **effectively offline**, the operator may undo completion and return to editable draft (`revertLogSheetToDraft`). Its readings stay marked as this tablet's own and are reported as progress at the next contact, so the server's copy never replaces them (issue S-36). Not available after successful sync or while online.

**Recheck assignment:** When sync failed with ownership/revoked errors, **Recheck assignment** refreshes inbox, retries outbound sync if needed, and updates local state (e.g. work returned to assignee after supervisor reassignment).

**Continue after a supervisor reopen (online only):** Once a completion has synced, the device
can no longer undo it — the server owns it. If it has to be corrected, a supervisor **reopens**
it from the web panel (`POST /log-sheets/{id}/reopen`, with a new deadline), which returns the
sheet to `IN_PROGRESS` and keeps the readings. Note this is *reopen*, not *extend*: the backend
refuses to extend a sheet that is already `SUBMITTED`.

The next inbox sync brings the sheet back to the operator's assigned bucket, so the local row
picks up the new `serverStatus` and `dueAt` while staying `submitted`/`synced` — that
combination is what [`isReopenedAfterSync`](src/utils/logSheetStatus.ts) recognises. The
History card then reads **بازگشایی شده — قابل ادامه**, and opening it shows a **«ادامه‌ی کار»**
button on the fill page.

Pressing it re-fetches the sheet's bundle and re-checks it live
([`canContinueReopenedLogSheet`](src/utils/logSheetWorkflow.ts)) before anything local changes:
the sheet must still be `ASSIGNED`/`IN_PROGRESS`, assigned to this user, with a deadline still
ahead. Only then does the row go back to an editable draft, keeping every reading and dropping
the delivered submission's `clientActionId` so the corrected resubmission is a new action rather
than a replay. Every refusal names its own reason (already submitted, cancelled, expired, now
someone else's, back in the pool).

The live re-check is not ceremony. The inbox response that flagged the sheet may have been read
from the server *moments before* this device's own submission landed, which would make a
just-completed sheet look reopened; a fetch issued once the row is already `synced` cannot see
that state, because the `synced` stamp only exists after the server committed the completion.

> **A reopened sheet that is never resubmitted expires.** Reopening clears the server's
> `submitted_at` / `draft_saved_at`, so if the new deadline passes untouched the scheduler marks
> the sheet `EXPIRED` rather than restoring `SUBMITTED` — a completed round becomes a missed one
> in the compliance report. Reopen only when the correction will actually be made.

**A reading the supervisor chose, corrected or rejected (backend V87)** comes with the reopened round: every asset shows the reading
that stands and who took it, and an asset whose reading was rejected is empty, says «ثبت قبلی رد شد» and gives the reason.
See [docs/sync.md](docs/sync.md).

**A round the supervisor has approved cannot be reopened until they withdraw the approval.** The
server gained an `APPROVED` status — a sign-off laid on top of `SUBMITTED` — and `reopen`, `void`
and `extend` all refuse it, so the history always records who took the sign-off back. On this
device `APPROVED` means exactly what `SUBMITTED` means: the round is delivered, the inbox never
lists it, and «ادامه‌ی کار» is not offered. The chip reads **تأییدشده**.

That equivalence is a real invariant rather than a convenience. Every branch of
`alignLocalWorkflowWithServer` ends in `return null` meaning *nothing to do*, so a status the
device did not recognise would leave a stale local draft alive and editable for a round the
server had closed — the operator would edit it, submit, and have it voided as superseded with
nothing to show for the work. `isCompletedServerStatus` in `src/types` is the single place that
answers "did the server consider this delivered", and every check goes through it.

### 6. Status in My Work

| Local state | Chip in inbox list |
|-------------|-------------------|
| Draft, in progress | Server status (e.g. In progress) |
| Submitted, not synced | **Completed — pending sync** |
| Submitted, synced | **Sent** |
| Submitted, synced, server status `APPROVED` | **تأییدشده** — a supervisor signed the round off; identical to *Sent* in every behaviour |
| Submitted, synced, server reopened it with a future deadline | **بازگشایی شده — قابل ادامه** |

### 7. Active inbox UI (`LogSheetListPage` — mode `active`)

| Section | Source | Actions (online) |
|---------|--------|------------------|
| **My assigned** | `inbox.assigned[]` + local merge | Open / continue; status chips from local + server |
| **Pickup pool** | `inbox.available[]` | **Claim** → `POST /api/log-sheets/{id}/claim` → bundle merged locally → fill page |
| **Team open** | `inbox.teamOpen[]` (supervisor roles) | Open read-only context; **Release**, **Assign**, **Reassign** where permitted |

Offline: last **inbox snapshot** still lists assigned/available/team metadata; claim/release/assign require network. Local drafts not in the current inbox snapshot may appear as extra cards when offline.

**Refresh inbox** triggers `pullAndMergeInbox()` then optional outbound sync (unless skipped).

### 8. History (`/logsheets/history`)

List is built with `loadLogSheetsForSessionUser()` — live rows the current user may access **plus** archived copies from `logSheetUserArchives` on shared tablets.

A sheet appears in **History** when `isHistoryLogSheet()` is true:

| Condition | Meaning |
|-----------|---------|
| `status: submitted` and `syncStatus: synced` or `failed` | Finished or failed upload |
| Revoked / reassigned away | Supervisor took work back or another user logged in |
| Expired local draft | Missed deadline locally |
| Archived snapshot | User B logged in while User A had work on device — A’s copy moved to archive |

A sheet a supervisor **reopened** stays in History too, deliberately: it is still a delivered
completion until the operator resumes it, and the «ادامه‌ی کار» button lives on the fill page,
which is opened from that History card. It carries its own chip so it is not lost among the
sent ones, and it moves back to **My Work** by itself the moment it becomes a draft again.

Opening a history item:

- Normal `localId` → fill page in read-only or limited edit (submitted / archived).
- Archived view id (`archivedLogSheetViewId`) → load from `logSheetUserArchives`; **view-only**; cannot edit or re-submit — including one that looks reopened, since an archive is another login's record, not this user's work.

When the original assignee returns and sync succeeds, stale archive rows for synced work are removed automatically.

**An archive is hidden only when the live row actually holds the work.** A false revoke during
sync leaves the operator's values on the live row, so the archive is noise and is skipped. A
*reassignment* clears the live row — and if the supervisor later assigns the sheet **back**, the
same user owns that now-empty row again. The rule used to be ownership alone, which meant the
archive was skipped as stale and the readings became unreachable: still on disk, shown nowhere,
one blank card in the list. Ownership comes back; the work does not.

#### Restoring an archived round

The archived card is **view-only** — nothing is copied back on its own. Its entries carry
`locallyEditedAt`, so an automatic restore would win the next merge and could bury whatever the
other operator entered while they held the sheet. So the copy back is a decision the operator
makes with the facts in front of them.

Tapping **بازگرداندن مقادیر** opens a per-asset comparison — what they recorded, what the sheet holds
now, field by field with the class's own labels. They tick the assets to bring back and those are
written into the live sheet, which they then review and submit as normal. An asset somebody else
has since answered is flagged as a conflict and starts **unticked**. The archive is dropped only
once nothing restorable is left, so a partial restore never strands the rest.

**Photographs and recordings come back too.** Media bytes live in `db.attachments` and `formData`
holds only their ids — clearing the reassigned sheet dropped the ids and left the files, so the
field looked empty while the files sat there unreachable, and unlike a reading a photograph cannot
be retyped. A restore re-derives the references from the device: exactly the files this device
still holds for that asset and field, never an id that resolves to nothing, never an empty
reference, and no file is moved, re-encoded or deleted. Ids that no longer resolve are counted
and shown, so a loss is never silent.

The archived card stays in History for as long as it still holds an asset the live sheet has
nothing for, so a restore done in two sittings never strands the remainder; once the live sheet
covers everything, the card goes.

The button only appears when there is something to restore and the live sheet is still this
user's draft. If a sync lands between opening the dialog and confirming it, the write refuses and
says why rather than overwriting an operator who now owns the sheet.

Reference: [`docs/sync.md`](docs/sync.md) § *Restoring an archived round*.

---

## Offline Behavior

### What works offline

| Capability | Offline |
|------------|---------|
| PWA UI (installed from :4173) | Yes |
| Session (even expired JWT) | Yes — until the offline-session lock, if the plant switched it on (backend V28) |
| Cached per-sheet reference data (from bundles) | Yes |
| Assigned log sheets pre-provisioned earlier | Yes |
| Open / fill / save log sheets | Yes |
| NFC scan against current log sheet entries | Yes |
| Field definitions from IndexedDB | Yes |
| Local submit (queue for sync) | Yes |
| View last inbox snapshot | Yes |
| Open **History** (including archived snapshots) | Yes (view-only for archives) |

### Fields that wait for another answer (backend roadmap §84, 2026-12-31)

A field may be shown, opened or required only while other answers hold. The rule runs on the tablet, so it works offline. A
line names the answers that will not be saved because their field is no longer asked, and a finished record says «پرسیده نشد»
there. The server repeats the rule on every delivery.

### Buttons to other systems (backend V89)

«ارتباط با سامانه‌های دیگر» stands on a delivered form, a delivered round and an asset of it, when the administrator put a
button on the tablet for one of the operator's roles. The buttons are read from the server when the record is opened. A press
needs a connection and is never queued; if its answer is lost, even when the app is closed meanwhile, pressing again finds the same request.
Opening the record says whether the earlier press arrived.

### Online only

| Capability | Offline |
|------------|---------|
| Login (first time) | No |
| Inbox refresh | No |
| Claim / release / assign / reassign | No |
| Bootstrap pull (operational units) | No |
| Push sync to server | No |
| First open of never-provisioned work | No |

### Sync conflict outcomes (after coming online)

| Scenario | Device result |
|----------|---------------|
| Operator worked offline; supervisor revoked/reassigned | Draft marked `REVOKED` — cannot continue |
| Operator submitted offline; assignee changed on server | Sync `SUPERSEDED` |
| Completed before deadline offline; sync after deadline online | Accepted — deadline checked against `completedAt`, stamped on the server's clock as the tablet measured it |
| Device revoked **and ordered wiped** | Everything the app holds is deleted at the next contact with the server, unsent rounds included; the device must be enrolled again |
| Completion synced, then supervisor **reopened** the sheet | History card reads **بازگشایی شده — قابل ادامه**; «ادامه‌ی کار» on the fill page verifies with the server and returns it to an editable draft with the readings intact |

### Stale data limitations

- Inbox snapshot may show revoked work until next online sync.
- Extended deadlines from supervisor apply after inbox sync.
- A supervisor reopening a synced completion likewise reaches the device only on the next inbox sync, and resuming it requires the server (the device never un-sends an accepted completion on its own).
- Updated asset metadata (e.g. NFC tag change) applies on the next inbox bundle or online bundle refresh (server wins).
- Shared tablet: logging in as a different user clears the previous inbox cache and isolates other users’ local work. Archived snapshots for each user are kept in `logSheetUserArchives` and appear under **History** (view-only). See [Shared Tablets and Enterprise Sync Policy](#shared-tablets-and-enterprise-sync-policy).

---

## Shared Tablets and Enterprise Sync Policy

This section documents the **intentional** sync and session model for shared tablets in enterprise field operations. It explains why only the **assignee** can push their own submitted work, and what organizations should expect in production.

### Design principles

| Layer | Responsibility |
|-------|------------------|
| **IndexedDB** | Temporary offline store for all users who have used the device |
| **Session / isolate** | Separate visibility and outbound queue per user on user switch |
| **Outbound sync** | Only sheets where `assigneeUserId` matches the logged-in user |
| **Revival** | When the owner logs back in, their blocked queue is restored |
| **Server** | Final ownership validation via JWT + server-side assignment |

**Core rule:**

```
Device     = staging area (not the legal submit identity)
Logged-in user = legal identity for API calls (JWT)
assigneeUserId = who is allowed to submit that log sheet
```

The backend validates ownership on `POST /api/log-sheets/batch` using the **current JWT**, not “whatever is pending on this device”. The batch payload does not carry `assigneeUserId`; the server checks assignment against the authenticated user.

### Intended flow (shared tablet)

```
Operator A: final submit offline → submitted + pending (assigneeUserId = A)
Operator A: logout
Operator B: login
  → inbox cache cleared
  → A’s submitted queue marked REVOKED locally (not visible, not synced)
  → only B’s pending work enters the outbound queue
Operator A: logs back in
  → revival clears REVOKED, restores pending + new clientActionId
  → sync runs under A’s JWT → SUBMITTED
```

Implementation: `src/services/auth/sessionContext.ts`, `src/services/sync/index.ts`, `src/services/sync/logSheetSync.ts`.

### Why cross-user sync is not supported

**Do not** push another user’s submitted sheets when a different user is logged in. That pattern was the root cause of shared-tablet bugs (ownership errors, false “sent” UI, empty server records).

| If user B tries to sync user A’s work | Typical result |
|---------------------------------------|----------------|
| Server still assigns sheet to A | Ownership error — rejected |
| Supervisor reassigned sheet to B | `SUPERSEDED` — A’s payload rejected |
| B picked up the same sheet | Stale local completion reset to draft on inbox merge |

Additional risks of “sync all pending on any login”:

- **Audit / non-repudiation** — server logs would show the wrong actor
- **Security** — violates least-privilege on shared devices
- **Data integrity** — `DUPLICATE`, false `synced` state, corrupted local workflow

### Enterprise acceptability

For industrial field apps with **shared tablets**, this model is **acceptable and preferred** when auditability and data correctness matter more than automatic proxy upload.

| Criterion | Current model |
|-----------|---------------|
| Data correctness / ownership | Strong |
| Security on shared devices | Strong |
| Audit trail (actor = assignee) | Strong |
| Offline capability | Strong |
| Guaranteed delivery SLA without owner login | Limited — by design |
| Management visibility into device pending queue | Limited — local only |
| Shift handover without operator returning | Requires operational policy |

**Verdict:** Enterprise-grade for **correctness, security, and audit**. For **shift-based operations with strict delivery SLAs**, complement with operational policy and (optionally) server-side tooling — not client-side cross-user sync.

### Operational requirements (recommended for production)

Document these in your SOP / rollout materials:

1. **Final submit always uses the assignee’s identity** — non-negotiable for audit.
2. **The shared tablet is a staging device**, not a proxy submitter.
3. **Operator responsibility:** before leaving shift, go online and confirm pending work has synced.
4. **Organization responsibility:** shift handover SOP + pending-work warnings before logout.
   The app warns too: a sign-out with **your own** work unsent asks first in «خروج با کارهای ارسال‌نشده»,
   counting rounds, forms, files and NFC reports, and says that signing out deletes nothing
   (issue S-10). Another person's work gives no question; the sign-in page says how many people have
   work waiting, and the settings page shows whose ([docs/sync.md](docs/sync.md)).

### UX expectations

| Local state | Meaning for operators |
|-------------|----------------------|
| Submitted, pending sync | Work is complete on device; waiting for **this user** to be online and synced |
| Submitted, synced | Successfully recorded on server |
| Failed + REVOKED (after user switch) | Blocked until the **original assignee** logs back in |

Pending count and sync status are shown in the app shell (`useSyncManager`). After online final submit, sync and inbox refresh run automatically when possible.

### What we deliberately do not do

| Anti-pattern | Why |
|--------------|-----|
| Sync all device pending sheets on any login | Fails server ownership checks; corrupts local state |
| Delete pending work on logout | Violates offline-first — data loss |
| Show another user’s submitted queue in the UI | Privacy and confusion on shared tablets |
| Mark `synced` on `DUPLICATE` without `serverId` | False “sent” state |

### If the business requires delivery without owner re-login

That is a **server-side enterprise feature**, not a client workaround:

| Approach | Notes |
|----------|-------|
| Device-bound outbox | Server attributes submission to the original assignee |
| Delegated submit API | Explicit “submit on behalf” with audit |
| Supervisor push | Role-gated retry/approve for blocked device queues |
| Ops alerting | Device online but old pending — notify supervisor |

Do not bypass ownership in the PWA; negotiate these capabilities with the backend team.

### Stakeholder summary (one paragraph)

> The app intentionally prevents one operator from submitting another operator’s work under the wrong identity. In exchange, final delivery requires the assignee to be logged in (or a formal server-side delegation mechanism). This is a deliberate trade-off for data integrity and audit compliance in industrial environments.

---

## NFC

### Browser support

- **Android Chrome** — full Web NFC
- Requires **trusted HTTPS** (or localhost)
- **iOS** — no Web NFC; use manual tag entry if enabled

### Tag ID source

The app reads the **NDEF text payload** (e.g. `E-0110CM2`), not the hardware UID. See `resolveNfcTagId()` in `src/services/nfc/index.ts`.

### Lookup (log sheet fill page)

When a tag is scanned on the fill page:

1. Resolve tag ID from NDEF content.
2. Find matching entry in **`logSheet.entries`** by `nfcTagId` (current sheet only).
3. If found → open edit dialog for that asset.
4. If not found → error: asset not in this log sheet.

No network call. Works offline if entries were pre-provisioned or built when the sheet was opened.

### Manual entry

Who can type a tag ID instead of scanning (see `canEnterTagManually()` in `src/types/auth.ts`):

Two conditions, and they are **ANDed** — both must hold:

| Condition | Where it comes from |
|-----------|---------------------|
| Site policy **ورود دستی شناسه تگ NFC** = on | Server-owned (`nfcManualEntryEnabled`), delivered on every bootstrap. Off means **nobody** may type a tag, however privileged |
| Permission `GET:/log-sheets/{id}/fill` in JWT | The signed-in user's own account (`ADMIN`, `HIGH_USER`, senior/supervisor roles) |

Both are shown on **Settings → سیاست‌های سرور**: the policy value, and underneath it the effective answer for the signed-in user on that device — because reading «فعال» on a policy while your own account lacks the permission is otherwise indistinguishable from a bug in the fill screen.

The policy restricts and never grants. An earlier device switch of the same name did the opposite — it *granted* manual entry to everyone who could open the Settings screen, so anyone with the tablet could let a whole shift type tags instead of walking to the equipment.

iOS has no Web NFC, so a plant using iPads needs the policy on and the permission granted — or the per-asset fault-report fallback below.

### NFC fault reports (per-asset unlock)

Not the same thing as manual tag entry above — different mechanism, different gate.

If an asset's NFC tag is broken, missing, or was never installed — or the device's own NFC hardware doesn't work — an operator can tap **"اعلام خرابی NFC"** on that entry's card to file a fault report. This unlocks a manual-entry fallback for **that one asset, in that one log sheet only** (not the whole sheet, not other sheets). The report is synced to the server (`POST /api/nfc-fault-reports/batch`) and kept as a permanent, immutable record — it's never edited, and only `ADMIN` can delete one (from the web admin panel).

| Who sees the "report fault" icon | Condition |
|---|---|
| Shown | User's JWT includes permission `POST:/api/nfc-fault-reports/batch` |
| Hidden | Permission missing — no icon, no way to create a new report from that device |

This permission is checked client-side in `LogSheetFillPage.tsx` (`canReportNfcFault`) and mirrors a server-side check in the sync layer: even if a report were created locally without this permission, the outbound sync would silently exclude it from every batch, so it would never leave the device. Revoking the permission from a role takes effect the next time that user logs in (or on the next permission refresh) — they simply stop seeing the icon.

**Already-unlocked assets stay unlocked** even if the permission is later revoked — an existing fault report is data, not a live permission check. Revoking the permission only stops that user from filing *new* reports; it does not re-lock assets that already have one.

---

## Field Validation (Warning / Danger Ranges)

Field definitions from the server may include JSON validation:

```json
{
  "warning": { "min": 20, "max": 80 },
  "danger": { "min": 10, "max": 90 }
}
```

Legacy flat `{ "min": n, "max": m }` is treated as warning range (same as backend).

On numeric fields in `DynamicFormField`:

- Static hint under field: `Warning: 20–80 · Danger: 10–90`
- Live feedback when value is out of range (yellow warning / red danger)
- Submit is **not** blocked by soft limits (matches backend web UI)
- **Every number field is signed** — a minus may be typed and a `±` button sits in the field

Logic mirrors backend `FieldValidationSupport` in `src/utils/fieldValidation.ts`.

### Negative readings

A number field accepts a negative value **always**, regardless of its ranges. The ranges decide
*severity*; they never decide what may be typed.

This used to be conditional, and the condition was wrong: a minus was accepted only when the
warning or danger range happened to have a negative minimum. A temperature below zero, a vacuum
pressure or a level under datum therefore could not be recorded at all unless somebody had first
configured a negative threshold — and the operator standing at the equipment had no way to enter
the real reading except to type a wrong one. The web panel's fill form, meanwhile, had always
accepted negatives (a bare `<input type="number">` with no `min`), so the two clients of the same
system disagreed.

The `validation.allowNegative` flag that was supposed to override this is gone. It could not be
set: the backend has no such concept, the web panel does not offer it, and
`FieldValidationSupport.build(...)` rebuilds the validation object from scratch on every field
save with only `options`, `warning` and `danger` — so a key added by hand to the database was
erased at the next edit.

The keyboard stays numeric: `inputMode: 'decimal'` gives digits and a decimal separator. Most
Android keyboards offer no minus key in that layout, which is exactly what the in-field `±` button
is for — press it before or after typing, on an empty field it primes a lone `-`. Do not widen
`inputMode` to text to get a minus key; that hands an operator a full QWERTY for a pressure
reading.

A field that genuinely cannot go below zero is expressed as a danger range with `min: 0`. That
surfaces the mistake as a breach instead of silently swallowing the keystroke.

### A field that draws from a reference list (backend roadmap §31 Phase 2)

`lookup` / `lookupmulti` name a list (`validation.lookupList`) — personnel, contractors — that never
travels in a bundle. `LookupFieldInput` has two modes and always says which:

| The list on this device | The field |
|---|---|
| present, complete, lease running | searches the device's own copy (Persian-folded, active items only, display columns under each) |
| absent, still syncing, or its lease ended | **code-only** — «فهرست مرجع روی این دستگاه نیست — کد را وارد کنید»; the server resolves the code at sync |

The value is `{ code, label }` (or an array). The server stamps it — a known code takes the list's
label, a retired or unknown one is accepted and marked `INACTIVE` / `UNKNOWN`, never refused — and
the device shows a recorded answer exactly as stamped («· غیرفعال», «· خارج از فهرست»). Re-sending an
unchanged answer changes nothing on the server.

Two ways to deal with an item added since the tablet's last pull (backend roadmap §31):

- **«به‌روزرسانی فهرست»** under every lookup field, online only: `refreshLookup` fetches that one
  list from its cursor, renews its lease, and drops it if the server refuses (the grant is gone).
  It touches no other list.
- **«استفاده از کد «…»»** — only on a field whose definition has `lookupAcceptsUnlistedCode`, and only
  when the search found nothing (`unlistedCodeFor`). Records `{ code }` with no label; the chip reads
  «… · بررسی هنگام ارسال» until the server stamps it. Code-only entry, when the list is not on the
  device, is on for every field regardless.

How the lists arrive, how long they stay and when they go: [docs/sync.md](docs/sync.md) «Reference
lists» and [docs/storage.md](docs/storage.md) `version(4)`. In short — only the lists the user's
assigned open rounds need **union** the lists FILL-able forms use (`requiredFormLookups` from
bootstrap). Not every catalog. Only the columns marked for devices, for the list's lease after
the last sync, and **cleared at sign-out** by `clearAllLookups` (form lists and round lists are
the same stores; the lease key goes too). A recorded `{code, label}`, a form draft, a queued
final and a signature blob stay. `src/services/lookups/lookups.test.ts` and
`src/services/auth/formLookupLogout.test.ts` cover it.

### An entry limit — what a number may be at all (backend roadmap §40)

What a field **refuses** is not its bands; it is `validation.entryRange` (`{min, max}`) and
`validation.integerOnly`, for a value that cannot physically be otherwise — lamps lit out of a
panel's total, a dial's printed scale. A value outside it is not stored and not judged:

| Where | What happens |
|---|---|
| Typing | the helper under the field says why, in red and naming the limit («مقدار باید بین 0 و 32 باشد.»); before anything is typed it shows «مجاز: 0–32، فقط عدد صحیح» |
| Saving the asset (or a round-level question) | `buildValidationRules` adds a `validate` rule from `entryLimitError`, so the form will not save — the one moment the operator can still correct it |
| Submitting the round | `findSubmitBlockingIssues` also reports a stored value outside the limit (one a build before the limit saved), naming the asset and the field, so the operator can open the asset and fix it |
| The server | refuses it at a progress push and at submit with `VALIDATION_ERROR` — which opens correct-and-resubmit |

`integerOnly` asks for `inputMode: 'numeric'` (no separator on the keypad; `±` still covers the
minus). A typed separator is **not** stripped: dropping it would turn `12.5` into `125`, a
different reading that may well sit inside the limit — the value is refused by name instead.

A per-asset `entryRange` in `fieldOverridesSnapshot` replaces the class's (an 8-lamp and a 32-lamp
panel of one class), and `null` removes it for that machine; `integerOnly` stays the class's. Every
unreadable shape — absent, malformed, inverted — reads as **no limit**, exactly as on the server:
a device stricter than the server strands a round nobody can fix. `src/utils/fieldEntryLimit.test.ts`
covers all of it.

**Free text has one fixed limit (backend roadmap §62, 2026-12-12).** A `text` / `textarea` answer
and a text cell of a line group stop typing at 8,000 characters (`MAX_FREE_TEXT_LENGTH`,
`utils/fieldValidation.ts`) — the length past which the server refuses the answer with
`VALIDATION_ERROR`. It is a ceiling on abuse, not a form setting: the longest real answers measured
were a few hundred characters.

`src/utils/fieldValidation.test.ts` covers this end to end — both boundaries of both bands, with
negative, zero and positive readings, plus the typing, blur and `±` paths.

---

## Photo, Voice Note and Video Fields

When an asset class has a field of type **`image`**, **`audio`** or **`video`**, that field
renders as a capture control instead of a text box: a camera button, or a record/stop pair with
a live elapsed-time readout (and a live preview while filming). Everything works offline —
capture, review and delete need no connection at all.

### Limits come from the server

How many files a field accepts and how long a clip may run are set by an administrator in the
**web panel**, not here. They arrive with `/api/bootstrap`.

**When a change reaches a device:** immediately at the next **sign-in**, and otherwise within an
hour — bootstrap is throttled to one pull per hour so a running app does not re-fetch constantly.
If a change needs to apply right away on a tablet already in use, have the operator sign out and
back in. The lag is harmless in the meantime because **the server enforces the limits regardless**;
a stale device merely shows the wrong number, it cannot store more than the server allows.

| | Default |
|---|---|
| Images per field | 3 |
| Voice notes per field | 1 |
| Videos per field | 1 |
| Max audio duration | 120 s |
| Max video duration | 120 s |

Counts are **per field per asset**. The capture button disables at the ceiling and the header
shows `2 / 3`. The Settings screen shows the current values **read-only, to admins only** —
they are not editable on the device, and the settings form deliberately never writes them back,
so a stale form cannot overwrite ceilings a bootstrap refreshed in the meantime.

If the server is older than this feature, or a pull fails, the app keeps whatever it last
stored — offline capture has to keep working against the last known rules.

### Marking up a photo before it is saved

**Setting:** «علامت‌گذاری روی عکس» in the web panel's Settings page (`attachments.image_annotation_enabled`), **on by default**, carried to the device on the same
bootstrap as the ceilings.

With it on, a photo is **not stored the moment it is taken**. The operator gets a full-screen
review of the shot with:

| Tool | |
|---|---|
| Freehand pen | drawing directly on the photo |
| Arrow | for pointing at one fitting among twenty |
| Box | for framing an area |
| Text | typed in a normal field, then placed on the image |
| Colours | six, including white and black — plant surfaces are neither |
| Widths | three, scaled to the image so a mark reads the same on any photo |
| Undo / redo / clear | clear is undoable too |

Then **ذخیره**, **گرفتن دوباره** (throw the shot away and reopen the camera), or **انصراف**
(keep nothing). Nothing reaches IndexedDB until one of those is chosen, so a cancelled capture
leaves no orphan row and no orphan blob.

The marks are **burned into the image** before it is stored. The attachment that syncs, the one
the upload queue carries and the one a reviewer opens in the web panel are all the same
annotated file — there is no overlay to render separately and nothing extra crosses the wire.
Confirming without drawing anything stores the original bytes with no second encode at all.

Two implementation details that are load-bearing rather than incidental:

- **The annotation is applied to the compressed capture, not to the camera's original file.**
  The compressed bitmap is what gets stored either way, so drawing on it guarantees a mark lands
  in the saved file exactly where the operator put it. On the raw file, EXIF orientation can
  differ between what a preview shows and what a later decode produces — every mark would be
  rotated off its target.
- **Marks are stored as shapes and re-rendered, not painted onto a canvas as you go.** That is
  what makes undo, redo and clear cheap; the alternative is a full-canvas bitmap snapshot per
  step, several megabytes each on a 1600 px photo.

With the setting off, the capture path is exactly what it was before this existed: compress,
store, done, no extra step.

### Capture and compression

Compression is not an optimisation here, it is what makes the feature viable. A tablet camera
produces 8–12 MP frames of several megabytes each; at the target load of a daily sheet that
would be tens of gigabytes a year moving over a plant network. `src/utils/mediaCapture.ts`
compresses **before** anything is stored, and the original is discarded rather than kept "just
in case":

| Media | What happens | Result |
|-------|--------------|--------|
| Photo | Drawn to a canvas, capped at **1600 px** on the long edge, re-encoded as WebP at quality 0.8 (JPEG fallback) | ~200–400 KB, still ample to read a gauge face or see a leak |
| Audio | `MediaRecorder`, Opus in WebM, **mono at 24 kbps** | ~150 KB per minute of speech |
| Video | **480p (854 px), 700 kbps video + 24 kbps mono audio**, VP8/Opus in WebM | ~88 KB/s, so two minutes ≈ **10.5 MB** |

These are the «استاندارد» levels. Since backend V85 a site may choose «کم‌حجم» or «بالا» for each kind in the panel's «تنظیمات»; it applies to new captures
([docs/device-features.md](docs/device-features.md)).

Video needed a real decision because, unlike a photo, it **cannot be cheaply re-encoded on the
device afterwards** — the constraints given to `getUserMedia` and `MediaRecorder` at capture
time are the only lever. 480p rather than 720p is deliberate: a leak, a flame or a gauge
sweeping is entirely legible at that size, and 720p would roughly double the bytes for no
diagnostic gain.

A bitrate is a **hint, not a promise**. A high-motion scene makes the encoder overshoot, so
recording also stops at a hard **15 MB** ceiling — below the server's 20 MB, so the device cuts
the clip rather than having the server refuse the whole thing after the operator already filmed
it. When that happens the app says so explicitly instead of leaving a mysteriously short clip.

The `capture="environment"` attribute is what makes Android open the camera directly rather
than the photo gallery. The microphone track is released on every exit path — stop, cancel, or
error — so the browser's recording indicator never stays on after the operator is done.

### What is stored where

The log sheet's `formData` holds **ids only**:

```json
{ "pump_photo": { "type": "attachment", "ids": ["a7f3…"] } }
```

The media itself lives in its own Dexie table as a native `Blob`. That separation is what keeps
a sheet's form data small enough to sync as ordinary JSON no matter how many photos hang off
it, and it is mirrored exactly on the server (see the backend README's *Attachments* chapter).

### Upload: a separate queue

Attachments **do not** travel inside the log-sheet submission. That payload has to stay small
and atomic — a 400 KB photo in the middle of it would mean every dropped connection retried the
whole shift's readings. Instead:

1. The sheet submits with attachment ids only, through the unchanged batch path.
2. Once the server accepts it, the new sheet id is stamped onto that sheet's attachment rows.
   Until then the queue skips them on purpose: the server keys an attachment to a log sheet, so
   uploading earlier is impossible.
3. `syncPendingAttachments` then uploads the files **one at a time**. Sequential is deliberate —
   on a weak field link three concurrent uploads are slower than one and far likelier to time
   out, and it bounds memory to a single blob at a time.

A dropped connection therefore costs exactly one file, and the next pass resumes where this one
stopped. The attachment pass runs in its own error boundary: a photo that will not upload never
fails a submission that already succeeded.

Each attachment shows its own state — «در انتظار ارسال» / «ارسال شد» / the failure reason — and
the field header shows the count («۱ از ۲ پیوست ارسال شد»). Pending attachments are also
included in the sync bar's count, because the badge means "work not yet on the server" and a
submitted sheet whose photos are still queued is exactly that.

**Retries are safe.** Each file carries a UUID minted on the device, so a retry the server has
already processed returns the existing record instead of creating a second copy.

Failures are classified rather than lumped together:

| Failure | What happens |
|---|---|
| Server unreachable (no HTTP response) | Row left **completely untouched** and the pass stops — a tunnel is not a rejection |
| `4xx` other than 401/408 | **Parked.** The server examined the file and refused it, so identical bytes get an identical refusal. It stops being retried, keeps its reason on screen, and offers a manual «تلاش مجدد» button |
| `401` | Retryable — an expired session is not a bad payload |
| `5xx` or anything unclassified | Retryable, with the reason recorded |

Parking matters: without it a permanently refused file would be re-sent on every sync pass for
the rest of the tablet's life. The bytes are kept either way, so nothing is lost — the operator
can look at the photo, fix whatever the server objected to, and re-queue it.

### Device storage

Once a file has been safely on the server for **7 days** its bytes are dropped from the device
while the metadata row stays. The attachment still appears in the form; opening it re-fetches
from the server. Without this a tablet would accumulate every photo ever taken on it.

At startup the app requests **persistent storage** (`navigator.storage.persist()`), which
exempts the origin from routine eviction. Chrome grants it silently to an installed PWA and
refuses it for a casual tab, so a refusal is normal and is only logged. Before opening the
camera the app checks free space and refuses the capture if the device is nearly full — checking
first means the operator is told to sync while they can still act on it, rather than losing the
shot to a failed write after taking it.

### Microphone permission

Photos and voice notes need **different** permissions, which surprises people: taking a photo
goes through a file input with `capture`, which hands off to the OS camera app and needs no
site permission at all, while recording audio goes through `getUserMedia`, which does. So a
tablet can happily take photos and then refuse to record.

The awkward part is that once microphone access has been denied for the origin, Chrome **never
prompts again** — every later attempt fails instantly with nothing to click. The app detects
that state up front via the Permissions API and, instead of showing the browser's raw
"Permission denied", spells out where the setting lives:

1. The 🔒 icon beside the address bar (or *Site settings* in the browser menu) → **Microphone**
   → *Allow*.
2. For an installed PWA: Android *Settings → Apps → this app → Permissions → Microphone*.
3. Reopen the page and press «ضبط صدا» again.

Other failures are separated out rather than lumped together, because the fixes differ: no
microphone on the device, the microphone held by another app (a call, a voice recorder), or a
page served over plain HTTP.

### Notes

- **HTTPS is required** for camera and microphone access. The mkcert setup described above
  already provides it; over plain HTTP `navigator.mediaDevices` is not merely restricted, it is
  *undefined* — the app checks for this explicitly so the operator gets a sentence rather than
  a `TypeError`.
- **Deleting an attachment depends on whether the sheet has been submitted.** Before submission
  the file is removed on the server too; afterwards only the local copy goes, because a
  submitted sheet's evidence should not vanish because someone tidied up their tablet. The file
  disappears from the screen the moment the operator taps delete either way — with no network
  the removal is queued and delivered on the next sync, and if the sheet is submitted in the
  meantime the queued deletion is dropped rather than applied.

  This is not a preference, it is what keeps the per-field ceiling usable. The server counts
  **its own** copies for that asset and field, so a delete that never reached it left a file
  nobody could see occupying a slot: the app showed 2 / 3 and the next photo was refused. On
  audio and video fields, whose ceiling is 1, one retake was enough to lock the field for good.
  The counter now reflects every file the answer names — including ones added from the web panel
  or another tablet, which are shown from the server while there is a connection and are never
  dropped from the answer because this tablet has no copy — and every file waiting here. And a refusal for "this field is full" is no longer treated as final: it is a
  state that changes, so the file stays queued and goes up as soon as a slot frees.
- **Video is offered, and its ceiling is 1 — the same as audio.** Both are the fields the
  deletion rule above matters most for: with room for a single clip, retaking one *is* deleting
  the old one, so a delete that never reached the server ended the field's usable life at one
  recording. The clip is capped at capture time (480p, 700 kbps, hard byte ceiling) rather than
  by the server refusing a finished upload.

---

## When the Server Rejects a Submission

Most sync trouble never reaches this state. A dropped link, a server restart or a 5xx leaves the
sheet **pending** and the sync timer retries it automatically — nothing for the operator to do.

A sheet only becomes **failed** when the server answered and said no, for one of four reasons.
Three are not the operator's to fix (a missing server id, a sheet deleted server-side, an asset
that is not part of the sheet) and need a supervisor to reopen or extend it.

The fourth — **a field value the server refuses** (a required field left empty, or since backend
roadmap §40 a number outside its entry limit) — is different, and is handled in two places:

**Before submitting.** The app now checks required fields itself and refuses a final submit the
server would certainly reject, naming the asset and the field: «فیلدهای الزامی تکمیل نشده‌اند —
پمپ ۱: دما». The operator sees this while still standing at the form, instead of discovering it
after the work is already stuck.
A number outside its entry limit is named the same way, with the limit: «مقدار خارج از حد مجاز —
تابلو ۱: چراغ روشن (مقدار باید بین 0 و 32 باشد.)». The entry form already refuses one, so this is
reached only by a value a build before the limit stored.

The check mirrors the server's own rules exactly, including the awkward ones — an unchecked
required checkbox and a photo field whose only image was deleted both count as empty. It is
deliberately cautious: anything it cannot judge (an asset the device has no schema for, an
untouched asset on a multi-asset round) is allowed through, because blocking a submission the
server would have accepted would be a worse trap than the one it prevents.

**After a rejection.** A sheet rejected for field values shows «اصلاح مقادیر و ارسال مجدد».
That returns it to an editable draft — available **online**, unlike the ordinary offline-only
undo, because the fix requires editing and there is no sense waiting to lose signal. The entered
readings are kept; only the failure state is cleared.

There is deliberately **no "retry" button.** Re-sending the identical payload would earn the
identical refusal while displaying "trying again…", and reusing the old submission id could make
the server treat the retry as already processed — reporting success while storing nothing. A
resubmission is only legitimate once the data has actually changed, which is why the path runs
through editing.

---

## Synchronization

Three separate paths:

### A. Bootstrap pull (lightweight app context)

**When:** App start (if stale > 1 hour), coming online, before inbox merge.

```
GET /api/bootstrap
  → Response includes serverTime, userId, operationalUnits, accessibleUnitIds, supervisorScopeUnitIds, primaryUnitId,
    and, when the server sends it, requiredFormLookups (lists FILL-able forms use — not every catalog)
  → Client persists: operationalUnits + syncMeta.lastBootstrapAt
  → Also, when present: requiredFormLookups, primaryUnitId, accessibleUnitIds (form pickers and list visibility)
  → An older server that omits requiredFormLookups leaves the last lease
  → Unit scope for the API is still enforced on the server via JWT
```

**No full plant hierarchy or assets** are downloaded. Round reference data arrives per log sheet
bundle. Lookup lists arrive only for assigned rounds union FILL-able forms.

### B. Inbox pull (kartabl)

**When:** Online + authenticated; auto on connect; manual refresh.

```
GET /api/log-sheets/inbox
  → assigned[] as LogSheetBundleDto (sheet + entries + scoped context)
  → pullBootstrapIfStale
  → mergeInboxIntoLocalSheets(assigned)   — server-wins merge; does not wait on forms
  → pullFillableForms + pullOwnFormHistory   — neither writes log-sheet rows
  → wait for the in-flight bootstrap, then syncRequiredLookups of
    round requiredLookups UNION requiredFormLookups (nothing wider)
  → reconcile revocations + save inbox snapshot
```

Opening a draft sheet online also refreshes via `GET /api/log-sheets/{id}/bundle`.

### C. Push (outbound data)

**When:** Online; every ~30 s; on `window.online` event.

```
SyncManager.sync()
  → progress for open rounds (permission; never writes submit fields)
  → form draft upserts (permission; best-effort, isolated the same way)
  → getPendingLogSheets()  — submitted + pending where assigneeUserId = session user,
                             PLUS this user's archived completions the server never saw
                             (see "Archived completions still reach the server" below)
  → POST /api/log-sheets/batch  (owner queue only — this step is unchanged)
  → POST /api/nfc-fault-reports/batch  (only reports this user filed, if permission)
  → form finals: upload that form's files, signature included, while the server row is DRAFT,
    then POST /api/forms/submit. Unsent media holds that form. A transport miss here does not
    skip the log-sheet purge or the shared attachment pass. A dead link on the batch still
    stops the pass before fault reports and form finals
  → cleanupLocalLogSheets() then cleanupLocalFormSubmissions() (same deviceRetention windows;
    open form drafts and pending finals are never purged)
  → shared attachment pass for a round's photos (still after the log-sheet batch)
  → on success: refresh inbox (remove submitted work from assigned list)
```

The device does not mark a queued completion expired before sending it. The server decides.

On user switch, `activateUserSession()` marks another user’s submitted (unsynced) sheets as `failed` + `REVOKED` locally. They re-enter the outbound queue only when that assignee logs back in and inbox revival runs. See [Shared Tablets and Enterprise Sync Policy](#shared-tablets-and-enterprise-sync-policy).

Log sheet batch payload includes `completedAt` (device completion time) and `clientActionId` for idempotency.

### Archived completions still reach the server

Work an operator completed offline can end up **detached** from the live `logSheets` row —
for example they logged out while still offline, another operator logged in on the same
tablet and the sheet was reassigned to them. In that case the original operator's
completion is moved into `logSheetUserArchives`, and the live row is handed to the new
user.

Those archived completions are **not** a dead end: the outbound queue drains them too, so
the server always learns the work happened and records it as a void submission
(`log_sheet_void_submissions` + a `SUPERSEDE` action) instead of the readings silently
disappearing. Rules that keep this safe:

- Only archives belonging to the **currently logged-in user** are pushed — never another
  operator's, which would attribute their work to the wrong person.
- A live row for the same sheet always wins, so nothing is submitted twice.
- `syncedAt` on the archive marks it resolved as soon as the server answers, so a
  permanently-rejected push is not retried on every sync forever.

### Local cleanup / history retention (`cleanupLocalLogSheets`)

Runs after every successful sync pass. The round purge deletes rows from the local `logSheets`
table only. The same pass then runs `cleanupLocalFormSubmissions`, which deletes eligible
`formSubmissions` rows under the same windows. **Nothing is ever deleted on the server**, and
rows are only removed once they are in a terminal state. Open form drafts and finals still
waiting to sync are never purged. Synced submitted, approved and voided filings age out on the
synced window. A failed final is purged only when the unsynced switch is on. Sign-out does not
run either purge: drafts, queued finals and signature blobs stay.

**How long is set on the server**, not in the app (backend roadmap §41, V24): the panel's
«تنظیمات» → «نگهداری راند روی تبلت» has three values that reach every tablet on bootstrap.
The defaults are below; the full rules are in [docs/sync.md](docs/sync.md) («How long a round
stays on this device»).

| State | Retention (server default) | Counted from |
|-------|-----------|--------------|
| Synced (sent successfully) | **24 hours** (`device.synced_retention_hours`, 1–720), then deleted locally | `syncedAt` → `submittedAt` → `updatedAt` → `createdAt` |
| Failed (server rejected: superseded / revoked / cancelled / expired) **and kept by the server for review** | **Never** — unless `device.unsynced_purge_enabled` is on; then `device.unsynced_retention_hours` (default 168, 72–8760) | `submittedAt` → `updatedAt` → `createdAt` |
| Expired draft (deadline passed, never submitted) whose edits the server kept, or with none | **Never** — unless that switch is on; then the same hours | `dueAt` → `updatedAt` → `createdAt` |
| **«ارسال‌نشده»** — refused or expired with readings **only on this tablet** (`isUndeliveredRound`) | **Never** auto-deleted, whatever the settings (issue P-05) | — |
| Active draft (in progress, not expired) | **Never** auto-deleted, whatever the settings | — |
| Submitted, pending sync | **Never** auto-deleted — kept until the server answers, whatever the settings | — |
| Synced, then **reopened** by a supervisor | **Never** while the new deadline stands; purged on the ordinary rules once it passes | `dueAt` decides whether the reopen is still live |
| **Archived snapshots** (`logSheetUserArchives`) | **Never** auto-deleted | — |

A tablet that has never talked to a server with this setting keeps the old constants:
24 hours synced, **7 days** failed, **24 hours** expired draft.

**The one exception to every «never» above is the hard age ceiling** (backend V77, off unless an
administrator switches it on in the panel). Then anything nobody has touched for that many days leaves
the tablet, undelivered work included. It runs when the app opens, offline and without a sign-in; the
dashboard and the sign-in page announce undelivered work from three days before, never less than a day;
the panel is told afterwards. See [docs/sync.md](docs/sync.md#data-age-ceiling).

**What this means for operators:** a completed log sheet stays visible under **History**
on the device for roughly one day after it syncs (by default). A round that never reached
the server — rejected, or left as a draft past its deadline — **stays on the tablet** by
default, because it may hold the only copy of what was recorded. A delivered record still
lives on the server and remains visible in the web admin panel; only the **device-local**
history is time-limited. Administrators can see the values the tablet is running under on
its Settings screen.

**A reopened completion is held back from the purge on purpose.** It is live work again, and
the local row is where the continue action lives — but it is also the only place `filledVia`
survives, since the server never returns it. Re-downloading a purged copy would lose which
assets were filled manually, and editing one of those after the reopen would then re-stamp its
`entry_source` as `PWA_NFC` despite no scan ever happening.

**Archived snapshots are the exception and are kept indefinitely.** They are the only
copy of work that never reached the server (another user took the sheet over on the same
device, or a supervisor completed it while the operator still had unsent readings), so
they are deliberately excluded from every retention rule. A stale archive is removed only
when it becomes redundant — when the same user's own work for that sheet is confirmed
synced (`removeArchivedLogSheet`).

---

## IndexedDB Schema

Current schema version: **5**. The full store list, indexes and upgrade rules are in
[docs/storage.md](docs/storage.md).

| Version | What |
|---------|------|
| 1 | Operational baseline — **closed**. Do not edit that block |
| 2 | No new store. Stamps `locallyEditedAt` on entries written before the marker |
| 3 | No new store. Stamps `createdByUserId` on attachments |
| 4 | `lookupLists` + `lookupItems`. Cleared at sign-out (`clearAllLookups`) |
| 5 | `formDefinitions` + `formSubmissions`; attachment indexes `formSubmissionLocalId`, `formSubmissionId` |

| Table | Purpose |
|-------|---------|
| `assetClasses` | Asset class templates (per-sheet bundles only) |
| `assetEntries` | NFC tag → asset mapping (per-sheet bundles only) |
| `fieldDefinitions` | Normalized form fields per class |
| `locations`, `plantSystems`, `mainFunctions`, `subFunctions` | Hierarchy slice per active work |
| `logSheetTemplates` | Log sheet template slices carried by bundles |
| `logSheets` | Local log sheets + entries + sync state + `assigneeUserId` |
| `logSheetUserArchives` | Per-user archived snapshots on shared tablets (history / view-only; never auto-purged) |
| `formDefinitions` | Fillable ad-hoc form catalog. Indexes `id, code` only — sort titles in memory |
| `formSubmissions` | Form drafts and finals. `createdByUserId` scopes outbound sync. Not purged while draft or pending |
| `attachments` | Photos, voice notes and signatures as native `Blob`s. Owner is a log sheet **or** a form submission |
| `nfcFaultReports` | Locally-filed NFC fault reports (unlock manual entry per asset; `createdByUserId` scopes outbound sync) |
| `operationalUnits` | From bootstrap |
| `lookupLists`, `lookupItems` | Reference lists for rounds and FILL-able forms. Not every catalog. Cleared at sign-out |
| `settings` | App settings (server URL, sync interval, manual-entry and chip-serial policies, server-owned ceilings and retention, …) |
| `syncMeta` | Key/value store (see below) |

**`syncMeta` keys:**

| Key | Content |
|-----|---------|
| `authSession` | JWT session object |
| `sessionUserId` | Backend user id for shared-tablet isolation |
| `lastSessionUsername` | Previous login username (user switch detection) |
| `lastBootstrapAt` | Timestamp of last successful bootstrap pull |
| `inboxSnapshot` | Cached assigned / available / teamOpen lists |
| `requiredFormLookups` | Lease of lists FILL-able forms use. Deleted at sign-out |
| `primaryUnitId` | The operator's unit from bootstrap, for the filing-unit picker |
| `accessibleUnitIds` | Units this session may see a form row against |

`db.ts` declares `this.version(1)` with every store that existed then, and **that block is closed.**
It is the operational baseline: it is on tablets in the field, IndexedDB cannot open a database at a
version below the one that created it, and Dexie compares the declared stores against what is on
disk. Editing a line in it does not migrate those devices — it makes their database unopenable,
`openDatabase()` then refuses to start rather than delete, and every tablet holding unsynced
readings is stranded until a build ships that can open it again.

**Every schema change is a new version block**, repeating the full store list
verbatim (Dexie requires it, and a store omitted from a later version is dropped). A version that
only adds stores or indexes needs no `.upgrade()` callback; one that reshapes existing rows does,
and it will run on a device holding real work. Adding a plain non-indexed property to a stored
object needs no version bump at all — only new stores and new indexes do.

`version(2)` changes no schema. It stamps `locallyEditedAt` on entries that hold work but were
written before that marker existed. The sync merge decides ownership from the marker alone.
`version(4)` and `version(5)` are additive. The next change is `this.version(6).stores({...})`
with the full store list, not an edit to any existing block.

`dbSchema.test.ts` pins the store list, the indexes the sync loops select on, each store's
primary key, and the expected version number — so adding a version is a deliberate edit rather
than a silent side effect.

`openDatabase()` catches a `VersionError`, and **refuses to start** rather than delete when the
device holds unsynced work; only a database with nothing at stake is recreated. Any other failure
is rethrown untouched.

---

## API Contract

Full TypeScript definitions: **`src/services/api/index.ts`**

Backend: `backend-offline-first`, default port **8081**.

### Main endpoints

| Method | Path | Purpose |
|--------|------|---------|
| GET | `/api/health` | Health check |
| POST | `/api/auth/login` | Login → JWT, or `202 OTP_REQUIRED` for a person with a one-time code |
| POST | `/api/auth/captcha` | Whether a picture is asked before the password, and the picture (backend V86) |
| POST | `/api/auth/otp`, `/api/auth/otp/resend` | The code → JWT; another code |
| GET | `/api/bootstrap` | Operational units, accessible units, and `requiredFormLookups` when the server sends it |
| GET | `/api/log-sheets/inbox` | Inbox (`assigned` = full bundles) |
| GET | `/api/log-sheets/{id}/bundle` | Single sheet bundle (entries + scoped context) |
| POST | `/api/log-sheets/{id}/claim` | Pick up work → returns bundle |
| POST | `/api/log-sheets/{id}/release` | Return to pool (supervisor) |
| POST | `/api/log-sheets/{id}/assign` | Assign to operator |
| POST | `/api/log-sheets/{id}/reassign` | Reassign |
| GET | `/api/operational-units/{id}/operators` | Operator list for assign dialog |
| GET | `/api/asset-entries/nfc/{tagId}` | Global NFC lookup — used by the admin NFC inspector; the fill page matches against local entries |
| POST | `/api/asset-entries/{id}/nfc-serial` | Bind a scanned chip UID to an asset (admin NFC inspector) |
| POST | `/api/log-sheets/batch` | Push submitted log sheets |
| POST | `/api/log-sheets/excuses` | Deliver «نتوانستم انجام دهم» (backend V79): `{logSheetId, reasonCode, comment, deviceAt, clientActionId}` per round |
| POST | `/api/nfc-fault-reports/batch` | Push locally-filed NFC fault reports |
| GET | `/api/forms` | Fillable ad-hoc forms for this user |
| POST | `/api/forms/drafts` | Upsert an open form draft |
| POST | `/api/forms/submit` | Final submit after that form's media, signature included, is uploaded |
| GET | `/api/form-verifications/profiles` | Forms this user may look numbers up in, with the readers each accepts (backend V74) |
| POST | `/api/form-verifications` | Look a number up: `{number, method, formId?}` → a verdict, and the whitelisted contents when valid. `no-store`, `429` past 30 a minute |
| POST | `/api/form-verifications/uses` | Record a stage on a valid answer: `{submissionId, checkId, action, note, clientActionId, values}` (`values` by field key, backend V75), judged again by the server under a lock; the answer carries the stages as they now stand |
| POST | `/api/form-verifications/files` | Upload one stage file before the use — a photograph, and since 2026-12-20 a signature, a video or a sound (multipart `id`, `checkId`, `stage`, `fieldKey`, `file`; backend V75). `DELETE /api/attachments/{id}` removes one no use has claimed |
| GET | `/api/form-verifications/checks/{checkId}/list-items` | Search the reference list a stage field names, through this lookup (`stage`, `fieldKey`, `q`; 2026-12-20). `no-store` |
| GET | `/api/form-verifications/checks/{checkId}/assets` | Search assets across the plant for a stage's asset field, through this lookup (2026-12-20). `no-store` |
| GET | `/api/form-submissions/held?ids=` | Which of these filings the server still has; asked after a restored backup |
| GET | `/api/form-submissions/changes` | This user's filings, a page at a time, and the ones deleted since, for سوابق فرم‌ها (the old full array at `/api/form-submissions` was removed on 2026-12-17) |

### Inbox bundle shape (`LogSheetBundleDto`)

Each assigned item (and claim/bundle responses) contains:

| Part | Contents |
|------|----------|
| `sheet` | Server log sheet metadata (`ServerLogSheet`) — status, dueAt, assignee, template, scope, … |
| `entries` | Rows to fill (`ServerLogSheetEntry`) — assetId, assetName, nfcTagId, classId, formData, … |
| `context` | Scoped reference slice for **this sheet only** — locations, systems, functions, subFunctions, assetEntries, assetClasses, fieldDefinitions, optional `scopeDisplayLabel` |
| `sheet.fieldOverridesSnapshot` | Optional. Per-asset field overrides frozen with the sheet, `{ "<assetId>": { source, fields } }`. A **delta** — only what differs from the class. Absent when no asset on the sheet overrides anything, which is most sheets. Copied onto the stored record by `applyLogSheetBundle` and applied through `sheetFieldDefinitions(sheet, classId, fallback, assetId)`. Under `source: RANGES_ONLY` the bands are display only — the server recomputes severity from its own copy, so a client that ignores them still syncs correct data. Under `FULL` it also **adds and removes fields**, so it decides which inputs the form has and what the N-of-M badge counts. May also set or clear a number field's `entryRange` (what can be entered at all; `null` drops the class's limit for that machine — not display-only: the form refuses with it), re-mark a choice field's `warningOptions` / `dangerOptions`, and set or clear a field's `conditions` — which options alert, and **whether a band is judged at all in this state**, are thresholds, so `RANGES_ONLY` carries both. `conditions` is replaced whole rather than merged (it is an ordered first-match statement) and an explicit `null` drops the class's gate for that machine; it is also the one key here that is **not** display-only in effect, since ignoring it paints a stopped pump red while the server records `ok` |

Client merge: `mergeLogSheetBundle.ts` applies **server-wins** `bulkPut` for context tables and updates the local `logSheets` row + entries.

### Log sheet batch — important fields

```json
{
  "logSheets": [{
    "serverId": 42,
    "localId": "uuid",
    "completedAt": 1700000000000,
    "clientActionId": "uuid",
    "entries": [
      {
        "assetId": 1,
        "assetName": "Pump A",
        "nfcTagId": "E-0110CM2",
        "classId": 3,
        "formData": { "temperature": 85.5 }
      }
    ]
  }]
}
```

`completedAt` is the **device** completion time. The server evaluates deadlines against this value, not the sync time.

### API base URL

In a browser, a production bundle always calls **its own origin** with relative `/api/...` paths,
whatever is stored or built in. The APK calls the address stored in Settings (`serverUrl` in
IndexedDB), seeded from `VITE_SERVER_URL` on a fresh install. See
[Server URL rules](#server-url-rules-srcservicesapiclientts).

**You do not put the data-server IP in the app when using nginx proxy.** The PWA always calls its own origin; nginx forwards `/api` to Spring.

---

## Production Deployment

> **Docker option:** after `npm run build:apk`, the `docker/` folder packages `dist/` behind nginx
> as one container: TLS and config on volumes, security headers, `/api/` proxy. See
> [docker/DEPLOY.md](docker/DEPLOY.md). The manual nginx setup below remains valid, and it is
> what to use on a Windows server. The container runs nginx as uid 101 rather than root, so its
> TLS key must be readable by uid 101 (DEPLOY.md §4).

### Reference architecture (split hosts)

Typical plant setup:

| Role | Host | Example |
|------|------|---------|
| **PWA** (nginx + static `dist/`) | `192.168.1.4` | `https://192.168.1.4` |
| **API** (Spring Boot) | `192.168.1.2:8081` | `http://192.168.1.2:8081` (not exposed to tablets directly) |

The tablet browser talks only to the **PWA origin**. nginx proxies `/api/` to Spring on the data server.

```
Tablet
    │
    ▼
https://192.168.1.4/api/log-sheets/inbox   ← same origin as the PWA
    │
    ▼
nginx (192.168.1.4:443)
    ├── /           → /var/www/html/offline-first-pwa/dist
    └── /api/*      → proxy → http://192.168.1.2:8081/api/
```

| What | Where to configure | Example |
|------|-------------------|---------|
| PWA URL (open / install) | nginx `listen` + SSL | `https://192.168.1.4` |
| Data server (Spring) | **nginx `proxy_pass` only** | `http://192.168.1.2:8081` |
| Address a fresh **APK** starts with | `.env.mobile` → `VITE_SERVER_URL` | `https://192.168.1.4` |
| Address a **browser** uses | nothing — always the origin it was opened from | `https://192.168.1.4` |

A browser calls its own origin with relative paths (`/api/...`), so the same `dist/` keeps working
if the PWA is later reached under another name or IP — see
[Moving the server to a new address](#moving-the-server-to-a-new-address).

> **Dev / preview:** Vite on `:4173` plays the same role as nginx — serves the PWA and proxies `/api` to `127.0.0.1:8081`.

---

### Step 1 — Build on a dev machine

```powershell
cd offline-first-pwa
copy .env.mobile.example .env.mobile
```

Edit `.env.mobile` — use the **PWA public URL**, not the Spring host. It is the address a fresh
APK install starts with; the browser ignores it:

```env
VITE_SERVER_URL=https://192.168.1.4
```

```powershell
$env:PATH = "C:\Program Files\nodejs;$env:PATH"
npm install
npm run build:mobile
```

Output: `dist/`. Copy the entire folder to the nginx server:

```bash
# example
scp -r dist/* root@192.168.1.4:/var/www/html/offline-first-pwa/dist/
```

**Use `build:mobile`** (or `build:apk`), not plain `npm run build` — the same `dist/` goes into the
APK, and `.env.mobile` is what gives a fresh APK install its server address. The browser does not
need it: it talks to its own origin.

Node.js is **not** required on the production PWA server after build.

---

### Step 2 — Self-signed SSL with internal CA (LAN / intranet)

For plant-floor tablets without public DNS, create a local CA and a server cert for the PWA IP. Install **`localCA.crt`** on each Android tablet (CA certificate) so Web NFC and PWA install work with a trusted lock.

On the **nginx server** (`192.168.1.4`):

```bash
sudo mkdir -p /etc/nginx/ssl/local
cd /etc/nginx/ssl/local

# 1) Root CA (keep localCA.key private — do not deploy to tablets)
sudo openssl genrsa -out localCA.key 4096
sudo openssl req -x509 -new -nodes \
  -key localCA.key -sha256 -days 3650 \
  -out localCA.crt \
  -subj "/C=IR/ST=Local/L=Local/O=Local Dev/CN=Local Dev Root CA"

# 2) Server key
sudo openssl genrsa -out nginx.key 2048

# 3) CSR config — set your PWA server IP in CN and alt_names
sudo nano server-cert.cnf
```

`server-cert.cnf`:

```ini
[req]
default_bits = 2048
prompt = no
default_md = sha256
distinguished_name = dn
req_extensions = req_ext

[dn]
CN = 192.168.1.4

[req_ext]
subjectAltName = @alt_names

[v3_ext]
authorityKeyIdentifier=keyid,issuer
basicConstraints=CA:FALSE
keyUsage = digitalSignature, keyEncipherment
extendedKeyUsage = serverAuth
subjectAltName = @alt_names

[alt_names]
IP.1 = 192.168.1.4
DNS.1 = localhost
```

```bash
# 4) CSR + signed server cert
sudo openssl req -new -key nginx.key -out nginx.csr -config server-cert.cnf
sudo openssl x509 -req -in nginx.csr \
  -CA localCA.crt -CAkey localCA.key -CAcreateserial \
  -out nginx.crt -days 825 -sha256 \
  -extfile server-cert.cnf -extensions v3_ext

sudo chmod 600 localCA.key nginx.key
sudo chmod 644 localCA.crt nginx.crt
```

**On each Android tablet:**

1. Copy **`localCA.crt`** to the device (not `nginx.crt`).
2. Settings → Security → Encryption & credentials → Install a certificate → **CA certificate**
3. Select `localCA.crt`.
4. Force-stop Chrome and reopen.

**Do not copy `certs/` from mkcert dev setup to production nginx** — production uses `/etc/nginx/ssl/local/` above.

#### Easier alternative — mkcert

If you would rather not hand-write the OpenSSL config, **mkcert** does the same two jobs (a root CA + a server certificate carrying the IP in `subjectAltName`) in a couple of commands. Install it with `winget install FiloSottile.mkcert`, or download `mkcert-v1.4.4-windows-amd64.exe` from the mkcert releases page.

**1) Create the local CA and trust it on this machine:**

```powershell
mkcert.exe -install
```

**2) Find where the CA files live:**

```powershell
mkcert.exe -CAROOT
```

That folder holds `rootCA.pem` (the public CA — this is what goes on the tablets) and `rootCA-key.pem` (private — keep it on this machine only, and back it up; without it you cannot issue more certificates).

**3) Issue the server certificate for the PWA IP:**

```powershell
mkcert-v1.4.4-windows-amd64.exe 192.168.1.101
```

This writes `192.168.1.101.pem` (certificate) and `192.168.1.101-key.pem` (key) into the current directory — the same pair referenced in the Windows nginx comments of [Step 3](#step-3--nginx-site-config). Copy them next to your nginx config and point `ssl_certificate` / `ssl_certificate_key` at them.

Re-run this command for every extra name or address the server answers on, listing them together, e.g. `mkcert.exe 192.168.1.101 localhost 127.0.0.1`.

**4) Then copy `rootCA.pem` to each Android tablet** and install it exactly as in the list above (Settings → Security → Encryption & credentials → Install a certificate → **CA certificate**), then force-stop Chrome and reopen. If the Android file picker refuses the file, rename it to `rootCA.crt` — Android matches on the extension, the content is unchanged.

Equivalence with the OpenSSL steps:

| OpenSSL above | mkcert |
|---|---|
| `localCA.key` + `localCA.crt` | `rootCA-key.pem` + `rootCA.pem` (in `-CAROOT`) |
| `nginx.key` | `192.168.1.101-key.pem` |
| `nginx.crt` | `192.168.1.101.pem` |
| `server-cert.cnf` (`alt_names`) | implicit — the arguments become the SANs |
| Install `localCA.crt` on tablets | install `rootCA.pem` on tablets |

Two caveats: mkcert leaf certificates are valid for **825 days**, so re-issue and redeploy before they expire; and `mkcert -install` only trusts the CA on the machine that ran it — every other device (tablets, other PCs) still needs `rootCA.pem` installed manually.

---

### Step 3 — nginx site config

**Two files, and it matters which.** `sites-available/*` is included from inside the main
`http { … }` block, so a `server { … }` is all that may go there — `worker_processes`, `events`
and `http` are top-level directives and nginx refuses to load them from an included file. On
Windows there are no `sites-available`/`sites-enabled` directories at all, so everything goes in
`nginx.conf`. The two forms are given separately below; use one.

> **Watch the semicolons.** Every directive ends in `;`. Do not put a `#` comment on the same
> line before it — `#` starts a comment that runs to the end of the line, so it swallows the
> semicolon and `nginx -t` fails with an unhelpful "unexpected end of file". Windows paths are
> therefore shown as comments on their **own** lines.

#### Linux — `/etc/nginx/sites-available/offline-pwa`

Only `server` blocks. The surrounding `http { … }` is already there. Copy
`docker/nginx/snippets/security-headers.conf` to `/etc/nginx/snippets/` first (on Windows to
`D:\MyApp\nginx\conf\snippets\`, without its last line): it carries the Content-Security-Policy.

```nginx
server {
    listen 80;
    server_name 192.168.1.4;

    return 301 https://$host$request_uri;
}

server {
    listen 443 ssl;
    server_name 192.168.1.4;

    ssl_certificate     /etc/nginx/ssl/local/nginx.crt;
    ssl_certificate_key /etc/nginx/ssl/local/nginx.key;

    root  /var/www/html/offline-first-pwa/dist;
    index index.html;

    # CSP and the other security headers. A location with an add_header of its own inherits
    # none of these, so it includes the file again.
    include /etc/nginx/snippets/security-headers.conf;

    location / {
        try_files $uri $uri/ /index.html;
    }

    location /api/ {
        proxy_pass http://192.168.1.4:8081/api/;

        proxy_set_header Host              $host;
        proxy_set_header X-Real-IP         $remote_addr;
        proxy_set_header X-Forwarded-For   $remote_addr;   # overwrite, never append: the backend logs the FIRST entry, so appending lets a client choose its recorded IP
        proxy_set_header X-Forwarded-Proto $scheme;
    }

    # The service worker and its manifest must never be served from cache, or a tablet keeps
    # running the previous build for as long as its cached copy is considered fresh.
    location ~* (sw\.js|workbox-.*\.js)$ {
        include /etc/nginx/snippets/security-headers.conf;
        add_header Cache-Control "no-cache";
    }
}
```

#### Windows — the whole of `nginx.conf`

Here the top-level directives are required, because this *is* the main file.

```nginx
worker_processes 1;

events {
    worker_connections 1024;
}

http {
    include       mime.types;
    default_type  application/octet-stream;

    server {
        listen 80;
        server_name 192.168.1.4;

        return 301 https://$host$request_uri;
    }

    server {
        listen 443 ssl;
        server_name 192.168.1.4;

        # Windows paths use forward slashes in nginx.conf.
        ssl_certificate     D:/MyApp/nginx/ssl/192.168.1.101.pem;
        ssl_certificate_key D:/MyApp/nginx/ssl/192.168.1.101-key.pem;

        root  D:/MyApp/nginx/html/offline-first-pwa/dist;
        index index.html;

        # CSP and the other security headers. A location with an add_header of its own inherits
        # none of these, so it includes the file again.
        include D:/MyApp/nginx/conf/snippets/security-headers.conf;

        location / {
            try_files $uri $uri/ /index.html;
        }

        location /api/ {
            proxy_pass http://192.168.1.4:8081/api/;

            proxy_set_header Host              $host;
            proxy_set_header X-Real-IP         $remote_addr;
            proxy_set_header X-Forwarded-For   $remote_addr;   # overwrite, never append: the backend logs the FIRST entry, so appending lets a client choose its recorded IP
            proxy_set_header X-Forwarded-Proto $scheme;
        }

        location ~* (sw\.js|workbox-.*\.js)$ {
            include D:/MyApp/nginx/conf/snippets/security-headers.conf;
            add_header Cache-Control "no-cache";
        }
    }
}
```

Enable and reload (Linux):

```bash
sudo ln -sf /etc/nginx/sites-available/offline-pwa /etc/nginx/sites-enabled/offline-pwa
sudo nginx -t
sudo systemctl reload nginx
```

On Windows, from the nginx directory:

```bash
nginx -t
nginx -s reload
```

**`nginx -t` must pass before reloading.** It is the only step that catches a missing semicolon
or a directive in the wrong file, and a reload with a broken config leaves the previous one
running — so the change appears to have done nothing at all.

Verify from a PC on the LAN:

```bash
curl -k https://192.168.1.4/api/health
# better: curl https://192.168.1.4/api/health  (after trusting localCA on that PC)
```

---

### Step 4 — Tablet install

1. Open `https://192.168.1.4` in Chrome (trusted lock after CA install).
2. Log in as **admin** once per device (recommended):
   - **Settings** → **Server URL** shows the PWA origin (`https://192.168.1.4`), read-only: a browser always uses the address it was opened from.
   - Check **Settings → سیاست‌های سرور** to see what the server currently allows: chip-serial scan check, manual NFC tag entry, image annotation. These are read-only here; they are changed in the **web** admin panel and reach every tablet on its next reconnect.
3. Log in as field users; wait for inbox sync (assigned work appears).
4. Chrome menu → **Install app** (or use the in-app install prompt).

### Step 5 — Subsequent deploys

```powershell
npm run build:mobile
# copy dist/ to /var/www/html/offline-first-pwa/dist/
```

```bash
sudo systemctl reload nginx
```

The service worker waits for all open app tabs to close before activating the next build. Until then, every page except an open round or form shows «نسخهٔ جدید برنامه آماده است» ("a new version of the app is ready"), and «به‌روزرسانی» ("update") applies the new build at once. A deployment leaves an open editor running. Local recovery restores unsaved input for the same operator, site and form or round. Use Save to queue the readings for delivery.

**Differences from dev (`preview:mobile`):**

| | Dev (`preview:mobile`) | Production (nginx) |
|--|------------------------|---------------------|
| HTTPS | mkcert in `certs/` | `/etc/nginx/ssl/local/` |
| Port | 4173 | 443 (or your choice) |
| API proxy | Vite → `127.0.0.1:8081` | nginx → `192.168.1.2:8081` |
| Build command | `build:mobile` | `build:mobile` |

---

## Troubleshooting

### Empty log sheet / no assets

- Inbox sync not run yet — open app online, wait for assigned bundles (or tap **Refresh inbox**)
- Work not in **assigned** (still in pickup pool) — claim first while online
- Offline before first bundle sync for that sheet — open once online
- Opened under a different name or IP than before — each origin has its own local data, so bundles fetched under the old address are not visible here (see [Moving the server to a new address](#moving-the-server-to-a-new-address))
- APK: wrong server address in Settings (see [Production Deployment](#production-deployment))

### Red SSL lock on phone (production)

| Cause | Fix |
|-------|-----|
| `localCA.crt` not installed on tablet | Install as **CA certificate** on Android |
| Wrong cert type (Wi‑Fi user cert) | Remove → install CA cert |
| IP in browser ≠ IP in cert SAN | Regenerate cert with correct `IP.1` in `server-cert.cnf` |

### Red SSL lock on phone (dev only)

| Cause | Fix |
|-------|-----|
| Empty `certs/` | `npm run setup:mkcert` |
| Wrong cert type (Wi‑Fi user cert) | Remove → install **CA certificate** |
| Browser IP ≠ IP in mkcert | Re-run setup with correct IP |
| Using port 5173 | Use **4173** |

### Install prompt does not appear

1. Trusted HTTPS (green lock)
2. **Production:** install from `https://192.168.1.4` (or your PWA URL)
3. **Dev:** install from `https://<PC-IP>:4173`, not `:5173`
4. Force-stop Chrome, reopen
5. iOS: Add to Home Screen manually

### White screen offline after install

PWA was installed from **5173** (dev server). Uninstall → `build:mobile` + `preview:mobile` → reinstall from **4173**.

### Login required every time

- Did you log out?
- Online + expired JWT → expected redirect to login
- Offline should keep session — check IndexedDB not cleared

### NFC does not work

- Trusted HTTPS
- Android Chrome
- Tag NDEF contains text matching `nfcTagId` on the asset
- Asset must be in **current log sheet entries** (pre-provisioned or sheet opened once)
- Log sheet fill page, not dashboard

### API errors

- Backend running on 8081?
- APK only: the server address in Settings is the nginx address (a browser always uses its own origin)
- Phone and server reachable on same network (dev) or DNS (production)

### Terminal: `WARNING: No certs/cert.pem`

```powershell
npm run setup:mkcert
```

### Work shows “In progress” after local submit

Should show **Completed — pending sync** if local `status: submitted`. Refresh inbox list; check local log sheet exists for that `serverId`.

---

## Related Documentation

- **[`CLAUDE.md`](CLAUDE.md)** — entry point for AI agents, and the rule that these files are updated with the code
- **[`AGENTS.md`](AGENTS.md)** — architecture, invariants, commands, and the traps found the hard way
- **[`docs/sync.md`](docs/sync.md)** — synchronisation in full
- **[`docs/storage.md`](docs/storage.md)** — the local database
- **[`docs/device-features.md`](docs/device-features.md)** — NFC, camera, GPS, orientation
- **[`docs/apk.md`](docs/apk.md)** — the Android app, end to end
- **Backend** — `backend-offline-first`, whose `docs/` covers the schema, the log-sheet lifecycle, the background jobs and the reports

---

## License

Copyright (C) 2026 **hadi_hnp**

This project is free software: you can redistribute it and/or modify it under the terms of the [GNU General Public License v3.0 or later](https://www.gnu.org/licenses/gpl-3.0.html) (GPL-3.0-or-later).

See the [LICENSE](LICENSE) file for the full license text.
