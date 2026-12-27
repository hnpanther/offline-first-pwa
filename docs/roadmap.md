# Roadmap — decisions deferred, with the facts they rest on

> **Sections marked built describe the device as it is** (§15 searchable choice, lookup lists
> and signatures; §17 ad-hoc forms). Those facts also live in `sync.md`, `storage.md`, `README.md`
> and `AGENTS.md`. Every other section is work that has been thought through and not done. Keep
> the separation — a reader who cannot tell the two apart will trust a design as if it were
> behaviour, which is exactly the failure the documentation rule in `CLAUDE.md` exists to prevent.
>
> When one of the deferred sections is built, move the content into the reference document it
> belongs to (`deployment.md`, `apk.md`, `sync.md`) and delete the section here.

Each section records the **facts about the current system** that the decision depends on. Those
facts are the part most worth keeping: a design can be re-argued cheaply, a constraint established
by reading five files and a built APK cannot.

The backend keeps its own, with the same convention:
[`backend-offline-first/docs/roadmap.md`](../../backend-offline-first/docs/roadmap.md).

---

# 1. Hardening what nginx serves

*Raised as: "someone could break into the nginx server and change the files it serves — can the
backend check they are intact?"*

The concern is sound, and unlike §3 it is **tractable**, because here the device is honest and the
server is the problem.

## What is true today

| Fact | Where |
|---|---|
| The **Docker** deployment sets the security headers, and since 2026-12-22 the documented **systemd and WinSW** configs include the same file; a site installed earlier must take the new config. Docker's were built and verified on 2026-10-21 (CSP with `connect-src 'self'`, `nosniff`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`). The service worker installs under that CSP and the app opens offline | [deployment.md](deployment.md), [docker/DEPLOY.md §7](../docker/DEPLOY.md) |
| `dist/index.html` carries **no `integrity` attributes** — Vite does not emit SRI by default | verified against a real build |
| The service worker uses prompt mode and activates after the last client closes, or when the operator taps «به‌روزرسانی» ("update") on a page without an editor (issue P-14) | `vite.config.ts`, `components/common/AppUpdateNotice.tsx` |
| Therefore a deploy reaches a browser tablet **the next time it is reopened, or when its operator accepts the update** — not by itself mid-shift | [deployment.md § Publishing a new build](deployment.md#publishing-a-new-build) |
| The APK **bundles** its web assets and fetches none of them | [apk.md §4](apk.md) |
| The API client sends a bearer token explicitly; CORS runs with `allowCredentials: false` | `services/api/client.ts`, backend `CorsConfig` |

## The amplification worth stating plainly

Browser tablets install the static files published on nginx. Replacing those files changes the code each tablet runs when its waiting worker activates after the last client closes. Check one tablet through a close and reopen after publishing a build.

**It does not reach the APK.** Packaged assets are not fetched, so a compromised nginx can alter
what the browsers run and not what the app runs. That asymmetry is worth holding on to when
choosing which delivery a given tablet gets.

## Why the client cannot be the one to check

A page that has already loaded possibly-tampered JavaScript cannot be trusted to report on it —
tampered code answers "intact". **Any integrity check has to run somewhere the attacker has not
already reached**: on the nginx host, on the backend, or from a third machine.

## The options, cheapest first

1. **Security headers, starting with CSP.** A `connect-src` restricted to the app's own origin
   stops an injected script exfiltrating readings to a second destination — the browser refuses
   the request. It does nothing against a rooted device (§3), which controls the browser itself,
   but it is the cheapest real control here. **Built for the Docker deployment**
   (`docker/nginx/snippets/security-headers.conf`); and, since 2026-12-22, included by the documented systemd and WinSW configs.
   **HSTS** was excluded here pending its own decision — with a private CA and IP-based URLs it buys
   little and can strand a site that has to fall back. **Decided and built for the Docker
   deployment in `mfdcs-pwa:1.0.2`** (2026-11-17, after the security unit's review):
   `max-age` one year, configurable as `PWA_HSTS_MAX_AGE`, `0` to make browsers forget. It still
   does nothing for an IP address or for the APK; what it costs is that an expired certificate
   becomes a hard stop for browser tablets (`docker/DEPLOY.md` § "HSTS"). The same release added a
   per-address rate limit on sign-in and an AEAD-only TLS 1.2 cipher list. **Still open for the
   systemd and WinSW configs** in `docs/deployment.md`, which have none of these three.
2. **File integrity monitoring on the nginx host.** Hash the `dist/` tree at build time, store the
   manifest, re-hash on a timer on the host and alert on drift. This is the honest version of
   "can the backend check the files are intact" — the backend can *hold* the expected hashes;
   something outside the browser has to *do* the comparison.
3. **A read-only web root**, with the deploy identity separate from the nginx runtime identity.
   Removes the easiest path from "a process was compromised" to "the served files changed".
4. **Subresource Integrity on the build output.** Makes a modified JS chunk fail to execute. Narrow
   but real: an attacker who can also rewrite `index.html` simply rewrites the hashes, so this
   shrinks the attack surface to `index.html` and `sw.js` rather than closing it.

## What would make it urgent

Any of: the nginx host becoming reachable from a wider network than the plant floor; the web root
becoming writable by a process that also handles untrusted input; or the fleet growing past the
point where "check one tablet after deploying" is a real check rather than a habit.

---

# 2. Noticing a session that is behaving oddly

*The detection half of §3 — and the only part of that problem with a cheap answer.*

## What is true today

| Fact | Where |
|---|---|
| `api_sessions` already records `ip_address`, `user_agent`, `device_label` and `last_seen_at` per session | backend `ApiSession` |
| JWTs are **stateful**: the `jti` must match a live row **belonging to the `uid` in the token** | backend [security.md §8](../../backend-offline-first/docs/security.md) |
| The token carries **no roles or permissions** — authorities are read from the database on every request | same |
| **One device per user**; a new login supersedes the previous session, with the reason recorded | same |
| Deactivating or deleting a user closes live sessions immediately | same |
| `api_key_usage` logs one row per request on the **integration** chain, including refusals | same |

## What is missing

Nothing *records* less than it should — the columns above are populated. What does not exist is
anything that **reads them and complains**: one user seen from two addresses, a session whose IP
changes mid-shift, a `last_seen_at` pattern that does not look like a person walking a round.

This is worth separating from §1 and §3 because it is the only one of the three that needs no new
trust machinery, no device support and no change to how the app is delivered — only a query and
somewhere to send the result.

## Where it would go

The backend, beside the existing session registry — not here. Recorded in this file because it is
the mitigation the PWA and APK threat discussion lands on, and because the facts above were
established while answering that question.

---

# 3. Proving a tablet is running the real app

*Raised as: "someone could root a tablet, change the app so data is also sent somewhere else —
can the device prove it has the version that matches the server?"*

**Recorded largely so that it is not re-attempted.** The direct form of this request cannot be
satisfied, and the reason is structural rather than a gap in this codebase.

## Why the client cannot answer it

A device under an attacker's control cannot attest to its own integrity: whatever check the app
performs, the attacker patches out or feeds a false answer to. Verification has to rest on
something the device's operator does not control, which means hardware.

| Mechanism | Viability here |
|---|---|
| **Play Integrity API** | **Unavailable.** It verifies against Google's servers at call time, and these tablets have no route off the plant network |
| **Hardware key attestation** (Android Keystore) | **Technically possible offline** — the certificate chain validates locally against a bundled Google root, and the attestation record carries `verifiedBootState` and `deviceLocked`, which a rooted device fails |

## Why even the viable one is not obviously worth it

- It covers the **APK only**. The browser-delivered PWA has no equivalent, so a mixed fleet is only
  half covered.
- Attestation quality on low-cost industrial tablets is uneven, and some ship with an unlocked
  bootloader, which fails the check from day one for reasons that have nothing to do with an
  attacker.
- It is a native plugin plus server-side chain validation — a large piece of work against a threat
  whose blast radius is already bounded (below).

## What bounds the damage today, and is the actual defence

| Fact | Where |
|---|---|
| There is **no full master-data pull** — a device holds only the bundles for its own sheets | [sync.md](sync.md), `AGENTS.md` |
| Scope is enforced **server-side** from the database, never from a claim in the token | backend [security.md](../../backend-offline-first/docs/security.md) |
| Outbound sync carries **only the signed-in operator's own work**, on every queue | `AGENTS.md` § Critical invariants |
| A forged token cannot grant authority, impersonate another user, or outlive its session row | backend [security.md §8](../../backend-offline-first/docs/security.md) |

So the reachable loss from one rooted tablet is **that operator's own scope** — which is what the
architecture was built to guarantee, and it holds.

## Where this belongs instead

With device management, not application code: MDM and kiosk mode, a locked bootloader, OEM
unlocking disabled. Those are the controls that make rooting hard; an app cannot make it
detectable from the inside.

Two refinements that *would* add a property, and what each is actually worth:

- **Token binding** (a key in the device's hardware keystore, each request signed with it) closes
  **token theft** — an exfiltrated JWT is useless on another device. It does **not** close a rooted
  device, which can ask its own keystore to sign. Worth knowing the distinction before anybody
  buys the work expecting more.
- **§2's anomaly detection**, which is cheaper than either and is the part that would actually
  surface an incident.

## One idea that was considered and does not work

*"nginx issues an id when it serves the app, tells the backend that id is authorised, and rotates
it periodically."*

Four reasons it adds no security property:

1. **It binds to nothing.** Whatever nginx hands the page, the page's JavaScript can read — and so
   can anyone who controls the device (§3) or nginx (§1). It is a bearer token with exactly the
   properties the JWT already has.
2. **The APK never receives a served page at all** — its assets are bundled, and nginx only
   proxies its API calls. There is nothing for the mechanism to attach to.
3. **It breaks offline-first.** A credential that rotates on a timer expires mid-shift on a tablet
   that is deliberately out of contact for hours, and the queued readings then cannot be delivered.
   That contradicts the first invariant in `CLAUDE.md`.
4. **It duplicates `api_sessions`**, which already does stateful sessions with revocation, expiry
   and per-session IP and user-agent recording.

The existing JWT *is* "an id the backend recognises, which expires and can be revoked". A second
issuer in front of it adds moving parts without adding an answer.

---

# 4. User-visible text that does not live in `fa.ts`

*Found in a full review on 2026-10-15. Nothing has been moved yet.*

`CLAUDE.md` makes it a non-negotiable that all UI text is Persian and lives in `src/i18n/fa.ts`.
The code does not fully keep that rule.

## What is true today

| Fact | Where |
|---|---|
| About **145** Persian string literals sit outside `fa.ts` and outside comments and tests, in **29** files | `grep -P` for Arabic-script literals over `src/`, excluding `i18n/fa.ts`, `*.test.ts` and comment lines |
| The worst files are `utils/logSheetStatus.ts` (26), `pages/LogSheetFillPage.tsx` (24), `pages/LogSheetListPage.tsx` (11), `components/forms/DynamicClassForm.tsx` (9), `utils/mediaPermissions.ts` (8), `services/api/client.ts` (8), `utils/mediaCapture.ts` (7) | same scan |
| Some messages mix English nouns into the Persian text: «Log Sheet یافت نشد», «Asset مربوط به تگ … وجود ندارد» | `LogSheetFillPage.tsx` |
| `SYNC_OUTCOME_MESSAGES` is **stored**, not only displayed. It is written into `logSheets.syncError` and later **compared by value**: `local.syncError === SYNC_OUTCOME_MESSAGES.EXPIRED` in `mergeInboxIntoLocalSheets` | `utils/logSheetStatus.ts`, `services/sync/logSheetSync.ts` |
| The one in `main.tsx` is deliberate: the database-failure screen is plain DOM and must not depend on anything that could itself be broken | `main.tsx`, AGENTS.md |

## The trap in moving them

Moving a string into `fa.ts` is mechanical. **Changing its wording is not**, for any message that is
persisted. Rows already on tablets hold the old text. A comparison against new text then fails, so a
sheet rejected as `EXPIRED` stops being recognised and is no longer re-queued when the device can
prove it finished in time. Any such move must keep the text byte-identical, or it must also move the
comparison onto `serverStatus` / `lastSubmitOutcome`. `mergeInboxIntoLocalSheets` already prefers
`serverStatus`.

## Suggested order

1. Components and pages first. They are display-only and carry no stored-text risk.
2. Then `utils/` and `services/`, checking each message for a stored-and-compared use first.
3. Last, a test like `noSystemFonts.test.ts` that fails when a new Arabic-script literal appears
   outside `fa.ts`. It needs an allow-list for `main.tsx`. Without the test the count drifts back.

---

# 5. Dependencies — where they stand on 2026-10-15

*Recorded so the next upgrade starts from facts rather than from a bare `npm audit` count.*

## What is true today

| Fact | Where |
|---|---|
| `npm audit` reports **16** findings: 3 critical, 4 high, 9 moderate | `npm audit`, 2026-10-15 |
| Every one is **build tooling** (`vite`, `esbuild`, `vitest`, `tar` via `@capacitor/cli`, `sharp` via `@capacitor/assets`, `uuid` via `xcode`). The shipped bundle is clean | backend `docs/roadmap.md` §16 has the per-advisory analysis |
| The two `react-router` advisories are unreachable here | AGENTS.md, the `npm audit` entry |
| `npm audit fix --force` would install `vitest@5` and other breaking majors | `npm audit` |
| These updates are **inside the declared ranges**: `@capacitor/android` and `@capacitor/core` 8.5.1 → 8.5.3, `dexie` 4.4.4 → 4.4.6, `react-hook-form` 7.80 → 7.90, `zustand` 5.0.14 → 5.0.15, `@typescript-eslint/*` 8.62 → 8.71 | `npm outdated` |
| The main stack is one or more majors behind: React 18 (19), MUI 5 (9), Vite 5 (8), react-router 6 (7), vitest 2 (5), TypeScript 5 (7), vite-plugin-pwa 0.20 (2.0), zod 3 (4) | `npm outdated` |

## The options, cheapest first

1. **The in-range updates.** No API change. A Capacitor bump still means rebuilding the APK
   (`docs/apk.md` §10), because the native side ships inside it.
2. **The test and build toolchain** (`vitest`, `vite`, `vite-plugin-pwa`). This closes the build-machine
   advisories. Risk: the service-worker output changes, so offline install must be re-verified on a
   tablet from `preview:mobile`, not only by the test suite.
3. **The UI stack** (React 19, MUI 9, router 7). This is its own project: RTL via `stylis-plugin-rtl`,
   MUI's theme API, and every page.

## What would make it urgent

A runtime advisory in something that reaches a tablet: `dexie`, `react`, `@mui/*`, `zustand`,
`react-hook-form` or `@capacitor/core`. Also anyone running `npm run dev` on a network they do not
control, because the `esbuild` advisory exposes the dev server's responses.

---

# 6. Open items already recorded elsewhere

*An index, so a reader looking for "what is left" finds all of it from here. Each fact lives in the
linked document. Do not copy it here.*

| Item | Recorded in |
|---|---|
| APK fleet decisions: release keystore, moving `versionCode`, a meaningful `versionName`, user-store CA, iOS. Each is cheapest before tablets carry real work | [apk.md §13](apk.md) |
| A changed sync interval only takes effect on the next app launch | AGENTS.md, common pitfalls |
| NFC fault reports filed elsewhere arrive in the bundle but do not unlock manual entry on this device | AGENTS.md, NFC fill page |
| `ensureLocalLogSheet`'s offline fallback does not have the submitted-pending guard (not reachable from any current caller) | AGENTS.md, log sheet merge |
| Showing the last recorded value while a reading is taken, which needs the value in the bundle | backend `docs/roadmap.md` §9 |
| The cost of rebuilding the inbox on every sync tick | backend `docs/roadmap.md` §3 |
| `scripts/generate-icons.mjs` still defaults to `../../JavaProject/backend-offline-first` for the backend's `static/` folder; on the current machine the backend is the sibling `../backend-offline-first`, so set `BACKEND_STATIC_DIR` (or change the default). The documents' own paths and links were corrected on 2026-11-19 | README «icons», the script |

---

# 7. A tablet whose clock is wrong — **the offset, the floor and the server's upper bound built (2026-11-18, backend V28), the warning and the mark on the work (2026-12-26, backend V81)**

*Found in a production-risk review on 2026-10-15.*

> **Built**, and described where built behaviour belongs — [sync.md](sync.md), «The server's clock,
> on this device»: the server-clock offset measured on sign-in, bootstrap and the inbox and
> persisted (design item 1); every absolute-time decision and `completedAt` on `serverNow()`, with
> durations and device-only stamps left on the device clock (item 2); a floor so `serverNow()` never
> reads earlier than the server time last seen («the clock must not run backwards», detection rule 1,
> applied rather than only detected); the offset sent with each completion as `clientClockOffsetMs`
> and stored by the server as evidence; the session check on the server's clock; and on the server,
> **`completedAt` no later than its receipt plus 5 minutes** — the first of the three server bounds
> (backend issue B-17). The cleanup guard (item 3) was already in place since P-05.
>
> **Still open, as designed below:** detection within a run (`performance.now()`) and across
> restarts in the APK (`elapsedRealtime`) — note `performance.now()` stops during Android's deep
> sleep, so the in-run comparison must tolerate a sleep, not read it as a clock change; the server's
> **lower** bound (`completedAt` not earlier than the claim, the assignment or the latest progress
> `savedAt` the server itself recorded). Item 4, the banner, and the flag sent with the work are built for a clock
> behind the last contact ([sync.md](sync.md)); a clock that runs ahead is corrected from the offset and needs none. A clock set back offline by less than the time since the last sync is still
> believed — that is the limit stated below, unchanged.
>
> The «What is true today» table below is the state **before** that change and is kept as the record
> of what was decided.
>
> **2026-12-19**: the backend roadmap §72 records the complete answer — what the floor and B-17
> already catch on both deliveries, why a browser cannot detect a small change made after a
> restart, and the APK's native counters (`elapsedRealtime`, `BOOT_COUNT`, `AUTO_TIME`,
> `ACTION_TIME_CHANGED`) with a `clockState` per reading that would close it.

Every deadline and retention decision on the device is taken against the **device's** clock. The
server already sends its own time, and the client stores it and uses it for nothing. On a plant
network with no internet route, NTP cannot correct a tablet. After a full battery drain, the clock
can be arbitrarily wrong.

## What is true today

| Fact | Where |
|---|---|
| `isLogSheetExpired` returns true once `dueAt <= now`, where `now` defaults to `Date.now()` | `utils/logSheetStatus.ts` |
| `expireStaleLocalDrafts` uses that to mark an open draft `EXPIRED` locally, with no server involved | `services/sync/logSheetSync.ts` |
| `cleanupLocalLogSheets` **deletes** an expired draft once `now − dueAt > 24h`, readings included, with no archive copy | `services/sync/cleanupLogSheets.ts` |
| The inbox merge decides "extended" with `dueAt > Date.now()`, so a clock that is ahead also blocks the recovery path | `mergeInboxIntoLocalSheets` |
| `isSessionValid` compares `now < expiresAt − 60s` while the server is reachable | `types/auth.ts` |
| `completedAt` is the device's `Date.now()` at submit | `LogSheetFillPage.tsx` |
| The server judges the deadline on that `completedAt` (`completedAt > dueAt` → expired), and nothing checks that it is not in the future or implausibly old | backend `LogSheetService` |
| `serverTime` (epoch ms) arrives on `GET /api/bootstrap` and `GET /api/log-sheets/inbox`, is stored in the inbox snapshot and `lastBootstrapAt`, and drives no decision | `services/api/index.ts`, `pullInbox.ts`, `pullBootstrap.ts` |

## What a wrong clock does

| Clock | Effect |
|---|---|
| **Ahead by more than a day past a sheet's `dueAt`** | An open draft is marked `EXPIRED` here, then **deleted with its readings** while the server still has it open. This breaks the first non-negotiable in `CLAUDE.md`. |
| Ahead by more than the token's remaining life | A fresh session is dropped the moment the server is reachable: an apparent sign-out loop |
| **Behind** | `completedAt` is early, so late work is accepted as on time. This is an integrity problem rather than data loss. |

## The design worked out

1. **A server-clock offset.** Measure `offset = serverTime − (sentAt + receivedAt) / 2` on every
   bootstrap and inbox pull. Persist it in `syncMeta`, so it survives going offline. Expose one
   `serverNow() = Date.now() + offset`, with offset 0 until the first measurement, which is
   exactly today's behaviour.
2. **Absolute-time decisions use `serverNow()`:** expiry, extension, retention, the session
   check, the "due in" display and `completedAt`. Durations (recording length, timers) stay on the
   device clock, where only a difference matters.
3. **A destructive guard that does not depend on any clock.** Cleanup never deletes a draft that
   holds readings this device has not delivered (any entry with `locallyEditedAt`). It keeps the
   draft instead. The offset can be stale after a clock jump while offline, so the guard is what
   actually upholds "never discard local work".
4. **Say so.** When `|offset|` exceeds a few minutes, show a Persian banner telling the operator
   the tablet's clock is wrong. The root cause is fixed on the device, and today nothing reveals
   it.
5. **Backend, separately:** refuse or flag a `completedAt` later than server time plus a tolerance.
   This belongs in the backend's roadmap, not here.

## When someone changes the clock on purpose

Everything above assumes a clock that is wrong by accident. An operator holding the tablet can
also move it on purpose. The offset does not survive that. It was measured when the clock was
right, so after a deliberate change made while offline, `serverNow()` moves with the clock.

| Deliberate change | Today | With the design above |
|---|---|---|
| **Forward, offline** | An open draft is marked `EXPIRED` and later **deleted with its readings** | Not deleted. The cleanup guard (item 3) depends on no clock |
| **Forward, online** | The session may be dropped locally | The offset is re-measured on the next pull and the banner shows (item 4). See also "Sessions" below |
| **Back, offline, after the deadline passed** | Late work is submitted with an early `completedAt` and **accepted as on time** | **Still accepted.** This is the case the offset cannot help with |

### The limit, stated plainly

**A device that is offline and entirely in its holder's hands cannot prove that something happened
*before* a given moment.** This is the same conclusion §3 reaches for "is the tablet running the
real app", for the same reason: whatever the device reports, the person controlling it can make it
report. On the device the change can only be **detected**. It can only be **refused** on the
server, and only for times the server itself witnessed.

### Detection on the device

1. **The clock must not run backwards.** Persist the latest time the app has seen. A
   `Date.now()` below it means the clock was moved back.
2. **Within one run of the app,** compare elapsed `Date.now()` against elapsed `performance.now()`,
   which is monotonic and ignores clock changes. A divergence beyond a few seconds is a change.
3. **In the APK, across restarts:** the native plugin can also return Android's
   `SystemClock.elapsedRealtime()`. That counter runs from boot, and no user setting changes it.
   Store the pair `(Date.now(), elapsedRealtime)` with each offset measurement. Later, the two
   deltas must agree. If they do not, the wall clock was moved. A reboot resets the counter, and
   the reset is itself visible, because the value is smaller than the stored one. The browser
   build has no equivalent, so it gets rules 1 and 2 only.

### Evidence with every submission

Send, with each completion, the offset in force at `completedAt` and whether a clock change was
detected since the last server contact. The server stores both and **flags** the round for the
supervisor. It does not reject the round. Refusing on the device's own word would also refuse
genuine work from a tablet whose clock merely drifted, and work lost is worse than work
questioned.

### Bounds on the server — the only part that cannot be bypassed

- **`completedAt` must not be later than the time the server received it**, plus a small
  tolerance. This catches a clock moved forward.
- **`completedAt` must not be earlier than times the server itself recorded for that sheet:** when
  it was claimed or assigned to this operator, and the server's `savedAt` of the latest progress
  report. This catches part of a clock moved back. The device cannot claim to have finished before
  the server saw it still working.
- **Between the last time the server saw the device and the moment of receipt, the claim is
  unverifiable.** There the server can only flag it, using the evidence above. These bounds belong
  in the backend's roadmap (`backend-offline-first/docs/roadmap.md`).

### Sessions

While the server is reachable, the device should not end a session on its own clock at all. The
server checks the token's expiry on its own clock and answers `401`, which already signs the
operator out. Leaving the decision to the server removes every clock effect on sessions,
accidental or deliberate. Offline, the session is already accepted regardless of expiry, by design.

### Net result

With the design and these additions, a deliberate clock change **loses no data and breaks no
session**. Back-dating late work to make it look on time becomes **detectable and flagged**. It
does not become impossible, and no client-side change can make it impossible.

## What would make it urgent

Any report of a draft vanishing from a tablet. Any dispute about whether a round was really
completed on time. Also tablets kept on Wi-Fi with no internet route
and no SIM, which is exactly the setup in which nothing corrects the clock.

---

# 8. Protect open editors during deployments

Implemented in the web delivery. The new service worker waits until every client of the current installation closes. An installed app is rarely fully closed, so `AppUpdateNotice` also offers the waiting build («نسخهٔ جدید برنامه آماده است», "a new version of the app is ready") on every page that is not a fill route. Tapping «به‌روزرسانی» ("update") activates it and reloads that window. An operator inside a round or a form never sees it (issue P-14). Round questions, asset readings and ad-hoc form input have local editor recovery. Timed session checks defer interruptions on fill routes. Operators still explicitly save or submit work for delivery. The packaged Android app updates through its installation process.

---

# 9. Nothing tells anyone when a tablet stops working

**Built on the server (V80, 2026-12-24); no change in this app.** The panel's «تبلت‌های بی‌خبر» lists an operational tablet
that has not contacted the server for 24 hours (a setting) while its user has open rounds or it last reported undelivered
work, and counts it on the dashboard, for the system administrator only. A tablet out of use is marked «غیرعملیاتی» and
raises no notice. It uses what the app already sends: every request marks the session as seen, and
`POST /api/sync/backlog` reports the undelivered count (option 2 below, since V25). Rules:
[backend reports.md](../../backend-offline-first/docs/reports.md#silent-tablets). **Left:** the reason. Parked uploads or a stale CA
reach nobody as such; they show as silence or as a count that does not fall. The rest of this section is the reasoning.

## What is true today

| Fact | Where |
|---|---|
| Sync failures, attachment parking and database refusals are logged to the console only | `services/sync/*`, `main.tsx` |
| `debuggable` is off, so the console of an APK is unreachable in service | `docs/apk.md` §3 |
| The server records `last_seen_at` per session, which is the only remote signal | backend `api_sessions` |

A tablet that silently stops delivering (unbound session, parked uploads, a stale CA in the APK)
is discovered when an operator mentions it.

## The options, cheapest first

1. **A query, server-side**: sessions whose `last_seen_at` is old while their user has open
   rounds. This overlaps §2.
2. **A small client report**: on each sync pass, the counts the device already computes (pending,
   parked attachments, unbound session, app version) sent with the next request, and shown in the
   web panel per device.

## What would make it urgent

A fleet large enough that "an operator will mention it" stops being a monitoring strategy.

---

# 10. Changing the server address without rebuilding

*Raised as: "every time the domain or IP changes we edit `.env.mobile` and rebuild — can we put
something in `dist/` and change it on nginx instead?"*

The request is reasonable and the facts below are worth having before anybody builds it, because
**three of them say the file would not do what it looks like it does.**

## What is true today

| Fact | Where |
|---|---|
| `VITE_SERVER_URL` is read once, at build, into `DEFAULT_SETTINGS.serverUrl` | `services/storage/db.ts` |
| `getSettings()` returns `{ ...DEFAULT_SETTINGS, ...stored }` — **the stored row is spread second and wins** | `services/storage/index.ts` |
| So the build value applies only to a device with no settings row: a genuinely fresh install. Rebuilding moves no tablet already in the field | [apk.md § The server address changed](apk.md) |
| `getBaseUrl()` returns `''` — a **relative** `/api` — whenever the stored origin equals `window.location.origin` | `services/api/client.ts` |
| In the APK the document origin is `https://localhost` (Capacitor's `androidScheme` + `hostname` defaults, no `server.url` set), so it can **never** match and the APK always needs an absolute address | `capacitor.config.ts`, Capacitor `CapConfig` |
| The supported way to repoint one device is the Settings page, through `applyServerUrlChange` — which tears the session down *before* writing the new address, so no token is ever sent to the new host | `services/settings/applyServerUrlChange.ts` |
| Workbox's `globPatterns` covers `js,css,html,ico,png,svg,woff,woff2,webmanifest` — **`json` is not in it** | `vite.config.ts` |
| The served CSP sets `connect-src 'self'` | `docker/nginx/snippets/security-headers.conf` |
| `index.html` and `sw.js` are served `no-cache`; `/assets/` is `immutable` | `docker/nginx/templates/default.conf.template` |

## The three things that decide this

**1. For the browser there is no address to change.** When the stored origin matches the page's
own, the app already calls `/api` relative to wherever it was served — the address is whatever
host answered. And `connect-src 'self'` means the browser **cannot** be pointed at a different
origin even if a config file said so; the request is refused before it leaves. A runtime config
for the browser delivery would therefore either do nothing, or require widening the CSP that §1
exists to add.

**2. For the APK — the case that actually needs it — the file cannot be fetched without already
knowing an address.** Its assets are bundled, so `dist/config.json` inside the APK is the
build-time copy; reaching nginx's copy needs the address the file is supposed to supply.

There is one shape that does work, and it is worth separating from the request: the APK keeps its
bundled address for bootstrap, and treats a config fetched **from that address** as a *redirect*
to a new one. That is a migration path — "this server has moved" — not initial configuration, and
it only helps while the old address still answers.

**3. The stored row still wins.** A runtime config changes where the *default* comes from, not
which value is used. To actually move a configured tablet the file would have to take precedence
over the stored settings, which overrides the per-device choice an admin made deliberately in
Settings. That is a real conflict to resolve, not a detail.

## Two facts that would make it cheap, if it is built anyway

- `json` is outside `globPatterns`, so a `dist/config.json` is **not precached** — an edit on
  nginx takes effect without waiting for a service-worker update. The same fact means it is **not
  available offline**, so the app must fall back to the last known value and must never block
  startup on it. For an app whose first requirement is opening with no network, that fallback is
  the design, not an edge case.
- It would need its own `no-cache` location in the nginx template, beside `index.html` and
  `sw.js`, or the immutable rules elsewhere will outlive the edit.

## The security cost, which belongs with §1

§1 records that a compromised nginx cannot change what the **APK** runs, because the APK fetches
none of its assets — the one asymmetry that delivery has. A config file the APK fetches *and
obeys* hands that back: an attacker holding nginx could repoint every tablet at a server of their
own, and the session token and every reading would follow. If this is built for the APK, the
payload has to be signed and the signature checked against a key shipped in the APK — which is
most of the work, and is the part that would get dropped under time pressure.

## The options, cheapest first

1. **Use an internal DNS name instead of an IP** — `https://mfdcs.plant.local`. This removes the
   problem rather than solving it: the IP moves, one DNS record changes, and **the certificate
   does not need re-issuing either**, because it is issued for the name. Today the cert is issued
   for the IP (`setup-mkcert.ps1 -Ip …`), so an address change means a new certificate *and* a new
   build *and* a visit to every tablet. See [deployment.md § Internal DNS](deployment.md).
2. **Make the browser delivery relative by default** — in a browser, always resolve `/api`
   against the serving origin rather than a stored absolute URL. Correct by construction for
   production and for `preview:mobile`, both of which proxy `/api`. The exception to handle is
   plain `npm run dev`, which does **not** proxy (`vite.config.ts` adds the proxy only in mobile
   mode) and so still needs an absolute address.
3. **A first-run setup screen in the APK** — the address entered once per install. Fits the
   uninstall-and-reinstall update procedure (§[apk.md](apk.md) §10) and needs no rebuild ever.
4. **`dist/config.json` as a signed redirect for the APK only**, with the browser left on
   relative. The narrowest version of the original request, and the only one that both works and
   does not undo §1.

## What would make it urgent

The address changing often enough that visiting each tablet's Settings page is the bottleneck —
or a move that has to happen while tablets are out in the plant and cannot be visited at all.

---

# 11. Sheet-level fields, and a round with no assets — **built**

*The device half of the backend's [roadmap §24](../../backend-offline-first/docs/roadmap.md).
Raised as: "a log sheet should be able to carry a few fields of its own beside the assets — and a
sheet may have no asset at all, just a few questions."*

> **Status. Built, both halves.** The round's own questions arrive with the bundle,
> `SheetQuestionsCard` renders them at the top of the round with a save of its own, and both the
> submit payload and the progress push carry the answers. The backend has since shipped its phase
> D, so **a round with no assets** is real: the three guards below read `hasAnythingToAnswer`
> rather than `entries.length`, and such a round is claimed, walked, answered and submitted like
> any other. The behaviour is in [sync.md](sync.md#the-rounds-own-questions).
>
> Four things the build corrected in this section:
>
> - **No Dexie version bump was needed** — not for the three question fields, and not for
>   round-level media either. All of them are plain, non-indexed properties (and an index simply
>   does not list a row whose property is undefined), exactly like `fieldDefinitions` and
>   `fieldOverridesSnapshot`.
> - **The merge rule did have an existing answer**, and it is the entry rule one level up:
>   `sheetFormLocallyEditedAt`, stamped by the save itself. The "device wins while a draft,
>   server wins afterwards" shape sketched below would have been a third predicate over the
>   data, which is the family of answer `mapServerEntryToLocal` rejects.
> - **A round-level question can carry media**, which this section assumed it could not. The
>   server made `attachments.asset_id` nullable, so `LocalAttachment.assetId` became optional and
>   absence is the owner — the round rather than an asset. `uploadAttachment` omits the field
>   instead of sending `"undefined"`, which would have parked an operator's photograph as a
>   permanent failure.
> - **`required` is enforced in exactly one place**, `SheetQuestionsCard`'s own `handleSubmit`,
>   and nowhere near the submit. The section below expected it to wait for every tablet to carry
>   the field; moving the enforcement point removed that constraint rather than scheduling around
>   it. See [sync.md](sync.md#where-a-required-question-is-enforced).
>

**Read the backend's §24 first.** It owns the model, the migration and the decisions; this section
is only what has to change here, and the two places where this repository is the harder half.

Two other backend changes in the same batch need **nothing on the device**, and it is worth saying
so rather than leaving somebody to check: §26 (filtering the panel's log-sheet list) is a web-panel
list the app does not have, and §27 (withdrawing an approval becomes admin-only) touches no mobile
endpoint — approve and unapprove have never existed in `/api`.

## The one piece of luck, and the two that are not

**Downward there is nothing to do.** The backend serialises the whole `LogSheet` entity into
`bundle.sheet`, so `sheetFieldDefinitionsSnapshot` and `sheetFormData` arrive on the device with no
contract change and no new endpoint. Whatever this app does with them, it does not have to be told
about them.

What is not lucky:

**1. The round screen refuses to submit a sheet with no entries, and blames the network.** Three
conditions in `src/pages/LogSheetFillPage.tsx`:

| Line | Today | On a questions-only round |
|---|---|---|
| 1477 | `entries.length === 0` renders «هیچ Asset ای برای این کار یافت نشد… باید آنلاین باشید» | **untrue** — nothing failed to load, and the operator is sent to look for signal |
| 1327 | the submit button renders only when `entries.length > 0` | **the round cannot be submitted at all** |
| 1316 | the progress line, same condition | merely absent |

The condition all three want is "is there anything on this round to answer" —
`entries.length > 0 || sheetFields.length > 0`. The «not found» alert has to keep its present
meaning and fire only when the sheet is *supposed* to have assets, which the device can now tell:
a sheet with no entries **and** no sheet-level fields really is a sheet that failed to load.

`canSubmitLogSheet` itself has no asset-count condition, so this is three JSX conditions — not a
lifecycle change.

**2. The round's own counters are per entry.** `LogSheetFillPage` derives `totalCount` and
`filledCount` from `entries` (lines 1150–1151) and `getEntryCompletion` per row. A questions-only
round reads «۰ از ۰». The sheet-level form has to count as one more item in that pair, or the
header contradicts a screen that visibly has something to fill in.

## What changes, file by file

| | Change |
|---|---|
`src/types` | `sheetFieldDefinitionsSnapshot?: FieldDefinition[]` and `sheetFormData?: Record<string, unknown>` on `LogSheet` |
`services/storage/db.ts` | a Dexie version bump. Purely additive — no index on either field, no data transform, and an older row simply has neither |
a resolver beside the per-asset one | `resolveSheetFields(sheet)`, which **prefers the sheet's own snapshot and never today's definitions**. The same rule the per-asset resolution already follows, and for the same reason: a question edited on the template next month must not re-describe a round already walked |
`LogSheetFillPage.tsx` | one `DynamicClassForm` at the **end** of the round, after the asset list — "were all the pipes checked" is answerable only once they have been. The component itself does not change; it already takes a definition list and a value map |
the three guards above | `entries.length > 0 \|\| sheetFields.length > 0` |
the counters above | the sheet-level form as one more item |
`utils/formDataValidation.ts` | `findSubmitBlockingIssues` must look at the sheet-level required fields too |
the submit payload | `sheetFormData` on the sheet object the outbox sends |
the progress push | `sheetFormData` as well — a partial round reports partial answers, and the server deliberately does **not** apply the required check to a progress push |

## The two rules this feature must not break

**Blankness is judged by `isFieldValueBlank`, never by key presence.** `formDataValidation.ts`
already carries the whole argument — its rules are transcribed from the server's
`FormDataValidationSupport.isBlank` precisely because `evaluateEntryCompletion` disagrees in ways
that matter. The sheet-level form is a second caller of the same question, and the first instinct
(`Object.keys(sheetFormData).length > 0`) is the exact test that once let a device's blank copy win
a merge and overwrite the server's values. Use the existing helper; add no second definition of
"answered".

**The local gate stays conservative.** That file's governing rule is *"this must never block a
submission the server would have accepted"* — a false block strands the operator with no error
from anyone. So a required sheet-level field blocks the submit **only when the device actually
holds the sheet's field snapshot**. A sheet synced by an older build carries none, and that case
must fall through to allow and let the server answer. This is also what makes the backend's
phase-1 choice (nothing required at first) safe to ship in either order.

## Two things the device does not get, and one it decides

**Revisions are web-only, deliberately.** The backend keeps what a correction replaced
(`log_sheet_revisions`, §24), and `LogSheetBundleDto` carries `sheet`, `entries`, `context`,
`nfcFaultReports` and `attachments` — **no revisions**, for entries today and for the sheet-level
answers tomorrow. So there is nothing to render here and nothing to store. An operator sees the
current answers; a supervisor reads the history in the panel.

**There is no save button to add.** The panel needs one because its fill page posts to the server;
this app writes to Dexie as the operator works and reports through the progress push. Nothing in
§24's save-button half reaches the device.

**But the push cadence now decides how the history reads.** `LogSheetProgressItem` carries *only
what changed since the last accepted push*, and the server writes one revision row per push that
genuinely replaces a stored value. So an operator who corrects a round-level answer across three
pushes leaves three history rows, and one who corrects it three times between two pushes leaves
one. Both are honest. What would not be honest is pushing on every keystroke: the history would
fill with rows nobody made a decision in. Keep the sheet-level form on the same
confirm-or-debounce rhythm the asset forms already use, and treat "how many revisions did this
round produce" as a thing worth looking at once after the first week in service.

## Merging, which has no existing answer

Every conflict rule in `services/sync` operates on `entries`. `sheetFormData` is a field of the
*sheet*, so none of them covers it, and the sheet record is the one the server rewrites wholesale
on every bundle fetch.

The narrow rule that matches what the rest of the app already does: **the device's answers win
while the round is still a local draft, and the server's copy wins once the sheet is no longer
editable here** — with blankness decided by `isFieldValueBlank`, so an empty local map never
overwrites stored answers. Write it as its own small function with the reasoning next to it, next
to the entry merge rather than inside it; a flag threaded through the entry merge would be read as
applying per asset.

## What this does not need

No new store, no new queue, no new endpoint, no service-worker change, and no change to
`DynamicClassForm`, `DynamicFormField` or any field control. That is the whole point of the
backend building the questions as `field_definitions` in a different owner rather than as a new
kind of thing.

## What would make it urgent

A round that exists only to ask questions — a shift handover, a security patrol's closing
checklist, an area inspection with no equipment in it. Until the backend ships §24 there is nothing
to render; once it does, the device is the half that decides whether the feature is usable in the
field.

---

# 12. QR beside NFC on the device — **built**

*The device half of the backend's [roadmap §25](../../backend-offline-first/docs/roadmap.md).
Raised as: "a template should be able to allow NFC, or QR, or either of the two — with NFC the
default."*

> **Superseded on 2026-11-10: the platform decoder is gone, and ZXing is bundled.** Everything
> below about choosing between `BarcodeDetector` and a fallback is **history**. It is kept because
> it was reasoned carefully and was still wrong, and because the way it was wrong is the single
> most useful thing in this file.
>
> The branch tried, in order: a `typeof` check; then an empty-format-list gate; then a trial
> `detect()`; then a failover on the first frame error; then, after two seconds of silence, a
> re-read off a canvas and through `jsqr`. **Every one of them failed on the same device**, because
> each waited for a signal that never arrives. On an Android handheld with no network the Play
> Services barcode module is never downloaded, and `BarcodeDetector` then constructs, lists real
> formats, resolves every `detect()` call without throwing, and returns an empty array for ever:
> 434 frames, no errors, no reads, while the phone's own camera app read the same label instantly.
> There is no gate and no failover that catches that, because nothing ever reports a failure.
>
> **The lesson is not «check harder».** Four increasingly careful checks were all answered «yes»
> by a decoder that could not decode. The lesson is that a capability fetched over a network is not
> a capability on a device that has no network, and the only fix is to stop depending on it. The
> decoder is now `zxing-wasm` (`zxing-cpp` compiled to WebAssembly), compiled into the app: one
> code path in the browser and in the APK, 925 KB of `.wasm` precached once, and «offline» is no
> longer a condition scanning can fail under.
>
> Two of this section's own conclusions were inverted by that:
>
> - **«Both decoders ship, and the reason is a measurement»** — no longer true, and the measurement
>   it rested on (a current Chromium on Windows has no `BarcodeDetector`) argued for the wrong
>   thing. It argued for a *fallback*; what it was evidence of is that the platform API is not a
>   foundation at all. One bundled decoder makes the availability question disappear rather than
>   routing around it.
> - **«In the APK a `BARCODE`-only field may be unfillable by camera»** — fixed, and it was worse
>   than this said. It was not «may be»: `jsqr` reads QR and **no** linear symbology, so on these
>   devices a linear-barcode field could never be scanned by anyone. ZXing reads Code 128, Code 39,
>   Code 93, Codabar, EAN-8/13, ITF and UPC-A/E in the same pass as QR. The native-plugin door
>   (`startQrScan` still prefers a Capacitor `Qr` plugin) stays open and now has **no reason to be
>   used**: its only argument was giving the APK linear barcodes, which is done.
>
> **And the last bullet of this section was right, and is now the thing the feature hangs on.** It
> warned that `globPatterns` has no `wasm`, so a wasm decoder "would therefore work online and fail
> offline, which for this app is the only mode that matters… it fails exactly once, in the field, in
> a basement." It said: choose pure JS, **or** add `wasm` in the same commit and verify with the
> network off. The second path was taken — `wasm` is in `globPatterns`,
> `maximumFileSizeToCacheInBytes` is raised to 3 MiB because workbox drops an oversized file from
> the precache *silently*, and the check is that `zxing_reader-<hash>.wasm` appears in `dist/sw.js`.
> **Do not remove that glob.** It is the whole difference between this decoder and the one it
> replaced.
>
> The behaviour is in [device-features.md](device-features.md); the traps are AGENTS.md #182–#184.

> **Status. Built.** `scanMode` arrives on the sheet, the fill page offers the button(s) that
> round allows, `QrScanDialog` drives the camera, and a QR reading is labelled `PWA_QR` all the
> way to the server. Four things differ from the plan below, and each is worth reading before
> acting on the rest of this section:
>
> - **There is a fourth mode: `NONE`.** Not in the original sketch, and it turned out to be the
>   one a plant asks for first — a position nobody will ever label, or a questions-only round
>   with no asset to scan at all. On such a round the asset row opens the form directly and the
>   reading is recorded as manual, which is what it is. A round with no assets is forced to it
>   by the server, whatever the form said.
> - **No site-wide `qrEnabled`, and none is planned.** The sketch wanted one AND-ed with the
>   sheet's value so a site with no printed labels could switch the control off everywhere. The
>   per-round setting already is that switch, at the resolution the decision is actually made:
>   labels are printed per area, not per plant. A second global flag would be a second place to
>   look when a button fails to appear.
> - **Both decoders ship, and the reason is a measurement.** This first went out on
>   `BarcodeDetector` alone, on the argument below that the platform API wins on size and on
>   speed with a live camera. It does — but it is **not present everywhere**: a current Chromium
>   browser on Windows reports `window.BarcodeDetector === undefined`, because Shape Detection
>   ships on Android and macOS rather than on every Chromium platform. Betting the feature on it
>   meant QR silently not working on whatever the plant buys. `jsqr` is now the fallback, a
>   **dynamic import in its own 130 KB / 47 KB-gzipped chunk**, so a device with the platform API
>   never downloads it and a device without one still has it offline (workbox precaches every
>   chunk). The argument below was right about cost and wrong about availability.
> - **The native door is open and unused.** `startQrScan` prefers a Capacitor plugin named `Qr`
>   if a build registers one, exactly as `nativeNfc` does. None is written: a native decoder
>   means an ML Kit or ZXing Gradle dependency, and adding one that cannot be fetched, built or
>   tested here would be shipping an unverified APK path. It is the packaged app's fallback if
>   the WebView turns out to lack `BarcodeDetector`.
>

**Read the backend's §25 first** for the model (`scan_methods` on the template, frozen onto the
sheet) and for the one fact that governs everything: **a QR code has no hardware serial**, so
`nfcStrictSerialMatch` has nothing to check and a printed label is clonable by photocopier. The
device must not present a QR scan as if it were a verified one.

## What arrives, and what has to be built

`scanMethods` (`NFC` | `QR` | `NFC_OR_QR`) reaches the device inside `bundle.sheet` with no
contract change, exactly as §11's two fields do. A site-wide `qrEnabled` belongs on
`mobilePolicy` beside `nfcStrictSerialMatch` and `nfcManualEntryEnabled`, mirrored into `settings`
so it still answers offline — and **AND-ed** with the sheet's own value, never OR-ed, so a site
that has printed no labels can turn the control off for every tablet at once.

The payload is **the same `tag` string** an NDEF record 1 carries. So `matchLogSheetEntryByTag` is
reused **verbatim**, and the whole of `matchLogSheetEntry.ts` — including the one outcome that
stays specific, *a valid tag that is simply not on this sheet* — keeps working unchanged. Anything
richer in the QR payload would create a second identifier space to keep in step, which is the
mistake the single `decodeRecordData` exists to prevent.

## The decoder — and `BarcodeDetector` is `NDEFReader` all over again

| Where | Web NFC | `BarcodeDetector` |
|---|---|---|
| Chrome on Android | available | available |
| **Android's WebView — i.e. inside the APK** | **absent** | **present, and may not work** |
| Everywhere else | absent | absent |

> **Corrected after the first live Android run — and the original wrong row is why the bug
> happened.** This table said `BarcodeDetector` was *absent* in the WebView. If that were true,
> `typeof window.BarcodeDetector` would be a sufficient support check, and that is exactly what
> the code did. It is not true: the API is exposed in Android WebView (Chrome 83+), but it is
> backed by a Play Services module fetched on demand — Chrome has it, a plain WebView host does
> not. So the constructor succeeded, `getSupportedFormats()` resolved with an **empty list**
> (which the spec defines as "cannot decode", and nothing read), and every `detect()` call
> rejected into a frame loop that swallowed errors forever. The camera opened and nothing ever
> happened. **Present-but-broken is a worse failure mode than absent, because every cheap
> feature check says yes.** See `device-features.md` for the two gates now required, and
> AGENTS.md #172 in the backend repo.

`device-features.md` records the first row of that trap already: *"not iOS, not desktop, and — the
one that catches people — not Android's WebView"*. `BarcodeDetector` is a Chrome API with exactly
the same shape of availability, so building on it would make QR scanning vanish inside the
packaged app with no error anywhere — the same failure NFC needed a native plugin
(`android/app/src/main/java/com/hnp/mfdcs/NfcPlugin.java`) to escape.

> **What was actually built, and it is not "no second path".** Both decoders ship. The platform
> one is kept because it is faster on a live stream and because it is the **only** one that reads
> a linear barcode — `jsqr` decodes QR and no 1-D symbology at all. What the recommendation below
> got right is that a bundled decoder must exist; what it got wrong is that one is enough. The
> cost of two is paid in a selection rule, not in a second permission story: the platform decoder
> is used only after `getSupportedFormats()` lists a wanted format **and** a trial `detect()`
> completes, and a failure on a real frame fails over to `jsqr` once, mid-session.
>
> **The consequence to keep in mind: in the APK a `BARCODE`-only field may be unfillable by
> camera.** It is refused in words rather than silently, and the device-check page answers it per
> tablet — but the only real fixes are a native plugin (ML Kit / ZXing) or getting the WebView's
> own binding a model to load.

**Recommended: one bundled JavaScript decoder fed by `getUserMedia`, and no second path.** It
works in Chrome and in the WebView alike, which is strictly better than the position NFC is in —
there, two readers answer one `isNFCSupported()` and the project has to keep them decoding
identically on purpose. A camera decoder has no such obligation if there is only one of it.

Three facts make that concrete:

- **`getUserMedia` is already used here**, for audio and video capture (`utils/mediaCapture.ts`),
  and `utils/mediaPermissions.ts` already maps a rejection to a Persian sentence and says whether
  it is recoverable in-app. Reuse both; do not write a second permission story. Photo capture is
  **not** a precedent — it uses `<input accept="image/*" capture="environment">` and never opens a
  stream, so a live preview is genuinely new UI.
- **`getUserMedia` needs a secure context.** `mediaPermissions.ts` notes that over plain HTTP
  `navigator.mediaDevices` is not merely empty, it is undefined. Production is TLS and the APK's
  origin is `https://localhost`, so both are fine — but a developer on `http://…:5173` will see
  the feature simply not exist, and the message should say why.
- **Workbox would not precache a `.wasm` decoder.** `globPatterns` in `vite.config.ts` covers
  `js,css,html,ico,png,svg,woff,woff2,webmanifest` — **no `wasm`** (the same gap §10 found for
  `json`). A wasm-based decoder would therefore work online and fail offline, which for this app
  is the only mode that matters. Either choose a **pure-JS** decoder, or add `wasm` to
  `globPatterns` in the same commit and verify it with the network off. Nothing about this is
  discoverable later: it fails exactly once, in the field, in a basement.

## The scan control, per `scanMethods`

| Sheet value | What the operator sees |
|---|---|
| `NFC` | today's «اسکن NFC», unchanged |
| `QR` | a camera scan action, and no NFC affordance |
| `NFC_OR_QR` | **both offered, NFC first** — the default stays visually the default |

`isNFCSupported()` gains a sibling `isQRSupported()`, and the control shows what the sheet allows
**intersected with what the device can do**: a `QR`-only round on a tablet whose camera is refused
has to fall back the way an unreadable chip already does — the **NFC fault report**, which unlocks
manual entry for that one asset and leaves a maintenance ticket behind. Do not invent a second
bypass; the existing one is what turns "the scan was skipped" from a hole in the data into
somebody's job.

## What the device sends back

`captureMethod` (`'NFC'` | `'QR'` | `'MANUAL'`) on the submitted entry, beside the existing
`manualEntry` boolean rather than instead of it: the server reads `captureMethod` when present and
falls back to `manualEntry` otherwise, so an older server and a newer device still agree about a
manual entry. The backend stamps `entry_source = PWA_QR` from it.

**The device must not claim verification it did not perform.** Strict serial matching governs NFC
and says nothing about QR; a QR scan is never "strict". Whatever the round summary says about a
scanned position must not say the same thing for both carriers — the data-quality report splits
them on the server (§25 point 7), and a screen that calls them both «تأییدشده» would make that
split pointless.

## Documentation to update when it is built

| | |
|---|---|
[device-features.md](device-features.md) | a QR section beside the NFC one: availability, the payload, why there is no strict mode, and the fallback |
[apk.md](apk.md) | §7 holds the NFC plugin contract; if a native decoder is ever chosen over the bundled one, its contract belongs beside it. If the bundled decoder is used, say **that** — "no plugin, deliberately" is the fact a future reader needs |
[storage.md](storage.md) | only if `qrEnabled` lands in the settings mirror, which it should |

## What would make it urgent

Positions that cannot take a chip — too hot, too small, outdoors, behind glass — or tablets
without NFC hardware. Both are facts about equipment rather than preferences, and either one makes
this the difference between a round that can be walked and one that cannot.

---

# 13. A page where an administrator can test the device's hardware

*Raised as: "a page in the PWA, admin only, to test the camera, NFC and GPS."*

## What happens today

Nothing — and the gap shows up at the worst moment. An operator says «اسکن کار نمی‌کند» and
there is no way to tell, on that tablet, whether NFC is switched off in Android settings, the
WebView lacks Web NFC, camera permission was denied six months ago, or location is off. Every
one of those produces the same thing in the field: a button that does nothing useful, and a
support call that begins by guessing.

The pieces are all already written and already feature-detect: `useNFC` and `nativeNfc`,
`qrScanSupport()` plus `startQrScan`, `geolocation.ts`, and `mediaPermissions.ts`. What is
missing is one screen that *asks all of them at once* and shows the answers side by side.

## The shape

A route under the existing settings area, gated the way the rest of the admin-only UI is gated —
a permission the session carries, not a role code (the backend's `security.md` is explicit about
why). Four rows, each with a live state and a «تست» button:

| Row | Checks | Reports |
|---|---|---|
| NFC | `NDEFReader` present / native plugin present / neither | available, and the first tag it reads with its record-1 payload and hardware serial |
| Camera + QR | `qrScanSupport()`, then an actual scan | `noDecoder` vs `noCamera` vs a decoded payload |
| GPS | permission state, then one fix | accuracy in metres and how long the fix took |
| Storage | the quota helpers that already exist | used / available, and whether the browser is in the «low» state the attachment capture refuses in |

**It must report rather than fix.** A page that quietly asks for every permission on load teaches
an operator to press «رد». Each row asks only when its own button is pressed.

**Show the raw answer, not a verdict.** «NFC در دسترس نیست» sends somebody to the wrong place
half the time; «`NDEFReader` تعریف نشده — این WebView از Web NFC پشتیبانی نمی‌کند» names what to
do about it. The reader of this page is an administrator standing next to the tablet.

## What would make it urgent

A fleet large enough that a support call costs a site visit, or the first time a model of tablet
turns out to differ from the ones the system was built on — which is exactly when nobody can
tell whether the problem is the hardware, the build, or a setting somebody changed.

---

# 14. The round's own answers say, in the form, that they are not saved yet

*Raised as: "above the save button write that these will not be sent unless saved, and when
they are unsaved say so — in orange."*

## What happens today

`SheetQuestionsCard` has its own save button, deliberately: one small save per section means a
closed app costs a field rather than an afternoon. But the consequence of **not** pressing it is
invisible. The answers sit in a `react-hook-form` state that nothing persists, so closing the
round — or letting the tablet sleep until the app is evicted — loses them silently. The operator
has no reason to suspect it: every other field on the page belongs to a dialog that saves when
it closes.

This is the one place in the app where typing into a visible form and walking away loses the
typing.

## The shape

Two additions, both inside that card:

- **A line above the button**, always: «تا وقتی ذخیره نکنید، این پاسخ‌ها به سرور ارسال نمی‌شوند.»
- **A warning while the form is dirty**, in `warning.main`: «این پاسخ‌ها هنوز ذخیره نشده‌اند.»
  `useForm` already tracks `formState.isDirty`, so this is a read of state that exists, not a
  second source of truth about whether there is unsaved work.

**Dirty, not "different from the server".** Comparing against `values` would call a re-typed
identical answer clean, and the operator who retyped it would be told there is nothing to save
while the button still has something to do.

**A `beforeunload` / navigation guard is NOT part of this**, and that is a decision rather than
an omission: a tablet navigating away mid-round is ordinary (an NFC scan opens a dialog; the
operator checks the asset list), and a confirm dialog on each of those trains people to dismiss
it. The warning is the honest version — it says what is true, and leaves the operator to act.

## What would make it urgent

The first report of a round whose questions came back blank on the panel while the operator is
certain they answered them. By then the data is gone and nobody can prove what happened, which
is the shape of bug this warning exists to make impossible to have.

---

# 15. A choice you can search and type into, lookup lists, and a signature — the device half — **built**

*The device side of backend roadmap §31 and §32*
([`backend-offline-first/docs/roadmap.md`](../../backend-offline-first/docs/roadmap.md)).
The reasoning, the server rules and the declined fingerprint field (§33) live there. This section
records only what is particular to the tablet.

> **Built — all three** (corrected 2026-11-19; this section used to say «nothing here is built»
> after the code had shipped). Where each now lives:
>
> - **Searchable choice and free entry** — `components/forms/ChoiceAutocomplete.tsx` and
>   `choiceControl.ts` (the threshold: more than eight options), the Persian normaliser in
>   `utils/persianSearch.ts` with its test; README «Searchable choice lists».
> - **Lookup lists** — `services/lookups/` (`lookupStore`, `lookupSync`, `lookups.test.ts`) and
>   `components/forms/LookupFieldInput.tsx`; Dexie `version(4)` in [storage.md](storage.md); README
>   «Lookup»; AGENTS.md's lookup rows.
> - **Signature** — `components/forms/SignatureFieldInput.tsx` and `utils/signatureValue.ts`;
>   README «Signature field».
>
> **Where the build departed from the plan below**, so the plan is not mistaken for behaviour:
>
> - The lookup store is two stores, `lookupLists` (keyed by the list's code) and `lookupItems`
>   (keyed by the server's item id, indexed by list) — not one store keyed on `[list+code]`; and
>   lists are delivered by the round's `requiredLookups` grant **union** bootstrap
>   `requiredFormLookups` (lists FILL-able forms actually use) and a lease — not by a general
>   incremental sync, and not by downloading every catalog (backend §31 «Decided while building it»).
> - The personal-data question was decided: a reference list is the **one** store that does not
>   survive sign-out. `clearAllLookups` drops form lists and round lists together, and the
>   `requiredFormLookups` key goes with them. An expired lease deletes the copy (AGENTS.md).
>   Drafts, queued finals and signature blobs stay.
> - Dexie is at `version(5)` (`formDefinitions`, `formSubmissions`, form attachment indexes).
>   The «before the build» table below still says `version(3)`; that line describes the device
>   before this work, not the schema on disk now.
> - **The signature's hash is computed by the server, never by the device** — the opposite of the
>   last bullet below. The device sends `{ type: 'signature', ids, signedAt }`; the signer and the
>   hash are stamped at sync, because two canonicalisations would drift and every signature taken
>   offline would then read as stale (backend §32 «The shape, decided»).
>
> The rest of this section is the original plan, kept for its reasoning; its «What happens today»
> table describes the device before the build.

## What happens today (before the build)

| Fact | Where |
|---|---|
| A `select` is an MUI `Select`; a `multiselect` is a **column of checkboxes**, one per option | `components/forms/DynamicFormField.tsx` |
| The `shrink` / `notched` labels on the select are forced on purpose — a replacement must keep the label from overlapping the value | the comment above the `select` case |
| Options arrive in the field definition, already on the device in the bundle — searching them needs no network | `normalizeFieldOptions` |
| Nothing normalises Persian for comparison | searched, none found |
| Dexie is at `version(3)`; `version(1)` is closed, and a new store is a new `version(n)` block | `services/storage/db.ts`, [storage.md](storage.md) |

## Searchable choice and free entry (backend §31, phase 1)

- Above a threshold of options (around 8), `select` becomes `Autocomplete` and `multiselect`
  becomes `Autocomplete multiple` with chips; below it, nothing changes. The threshold and the
  normaliser live in one pure module with a test, as `fillPageHints.ts` does for the fill page's
  wording.
- **Free entry only when the field says `validation.allowCustom === true`** (`freeSolo`). Never
  inferred: only a server that accepts a typed value can write that flag, so a tablet that offers
  free entry is always talking to a server that will take it — a typed answer can never become a
  sync item the server refuses.
- **The value keeps its shape** — a string, or an array of strings — so the queue, the merge, the
  archive and the restore need nothing new. The one place to check is the scan path (backend AGENTS.md #172 and #178):
  a scanned value on a choice field must still be checked against the options unless
  `allowCustom` is set.
- The normaliser (`ي→ی`, `ك→ک`, ZWNJ and tatweel removed, Persian/Arabic digits to Latin) is for
  **matching only**; what is stored is exactly what was chosen or typed. Its test cases are the
  same table as the server's, so the two cannot disagree on what matches.

## Lookup lists (backend §31, phase 2)

- A new Dexie store in a **new `version(4)` block**, keyed on `[list+code]` with an index on the
  normalised label, synced on its own and incrementally by `updated_at` — never inside a sheet's
  bundle.
- A list that has not finished its first sync says so in the field («فهرست هنوز دریافت نشده»)
  rather than looking empty, because an empty list on a tablet that is offline reads as "nobody
  matches".
- The value written is the code plus the label as shown, as the server stores it.
- Personal data on a shared tablet: the store must follow the same per-user rules as the rest of
  a user's data there ([sync.md](sync.md)) — decide this before building it, not after.

## Signature (backend §32)

- A canvas pad (pointer events; works with a finger or a stylus), saved as a PNG **into the
  existing attachment queue**, so it is uploaded, retried and archived exactly as a photo is.
- The pad lives in the round's questions card first (the «امضای سرپرست شیفت» case).
- The hash of the answers it was given over is computed on the device at signing time and sent
  with it; an answer edited afterwards shows the signature as taken before the change.

---

# 16. A voided round's photos were retried forever and held the pending badge up — **built**

*Raised on 2026-11-09 as: "in history, a log sheet that no longer belongs to the operator, whose
sync was voided and shows a send error, makes the bar at the top say «1 رکورد در انتظار» — or n."*
**Built on 2026-11-09**: `isVoidedSubmission` (from `lastSubmitOutcome`) makes a voided round's
files uploadable as the void's evidence, and a 403 on such a file parks it — bytes kept, out of the
badge — instead of retrying it for ever (`attachmentSync.isRefusedVoidEvidence`). Tests in
`attachmentSync.test.ts`. A row parked by that 403 is also exempt from the cleanup that retires a
failed sheet with its parked files (since backend V24 that cleanup is off by default for failed
sheets) (`deleteSyncedAttachmentsForLogSheet`), so the wrong
deploy order cannot turn "parked" into "deleted" (`attachmentsDb.test.ts`). The server half,
built at the same time, is backend roadmap
§35 ([`backend-offline-first/docs/roadmap.md`](../../backend-offline-first/docs/roadmap.md)).

## What happens today

| Fact | Where |
|---|---|
| The badge is `pendingSheets + pendingFaultReports + getOwnPendingAttachments()` — every queued file this user may still deliver counts as one record | `SyncManager.getPendingCount` |
| A takeover / reassignment / release that lands before the submit makes the server answer `outcome: 'SUPERSEDED'` with the error «این لاگ‌شیت دیگر به شما تخصیص ندارد.» (translated server-side) | backend `LogSheetService`, `ErrorTranslator` |
| `normalizeLogSheetSyncError` returns that text unchanged for `SUPERSEDED`; it matches `isOwnershipReassignError` (`تخصیص ندارد`), so the sheet is stored `syncStatus: 'failed'`, that text as `syncError`, `lastSubmitOutcome: 'SUPERSEDED'` — and **`serverStatus` is not touched** | `services/sync/index.ts`, the `isOwnershipReassignError` branch |
| A file is uploadable unless `isRevokedAssignment(sheet)` (needs `syncError` to equal the **client's** `REVOKED` constant) or `isSupersededSyncError(sheet)` (needs a **completed** `serverStatus`, or the client's `SUPERSEDED` constant). Neither holds here: the text is the server's, and the server sheet is still `IN_PROGRESS` under its new owner | `utils/attachmentOwnership.isAttachmentUploadableByUser`, `utils/logSheetStatus` |
| `reconcileInboxRevocations` deliberately never marks a **submitted** sheet revoked ("handled by batch submit outcomes instead") — so nothing later corrects it | `services/sync/logSheetSync.ts` |
| Each pass uploads the file, the server answers **403**, and a 403 is deliberately **not** permanent (on a shared tablet it can mean the wrong person is signed in), so the row stays queued and counted | `attachmentSync.isPermanentFailure` |

So the badge counts **the number of photos** on voided rounds, the history shows them with a send
error, and none of it ever drains. «1 رکورد» is a round with one photo; sheet 52 would show two.
The sheet itself is not counted — a failed sheet is excluded — which is why the number matches
the files, not the rounds.

A round voided because **somebody else completed it** does not do this: that branch stores
`serverStatus: 'SUBMITTED'` and the structural check catches it. It is the *ownership* void —
the common one — that slips through.

## Why it matters

A badge that never drains teaches operators that the badge means nothing, which is how a real
undelivered reading gets ignored. And every pass spends an upload of the full photo on a request
the server will refuse.

## The fix

**1. Decide from the recorded outcome, not from text.** `lastSubmitOutcome` is already stored
structurally on the row. `SUPERSEDED` (and `CANCELLED`) are this user's final answer for that
sheet, whatever wording came with them — the same lesson as `isSupersededSyncError`'s own comment
about server-translated messages never equalling the client's constants. A file of such a sheet
is not live work.

**2. Until backend §35 exists: park, do not delete.** Mark those rows parked with a reason the
operator can read — «کار پیش از ارسال این فایل از شما گرفته شد؛ فایل روی همین دستگاه نگه داشته
می‌شود» — out of the queue and out of the badge, and **never purged**: they are the only copy.
Leave the 403 rule for live sheets exactly as it is; this keys off the outcome, not the status.

**3. Once backend §35 exists: deliver them as void evidence.** Route a voided round's parked
files to the void-evidence upload; they leave the badge when they are delivered, or when the
server refuses them for a reason that is about the file.

**4. Tests**: an ownership void with photos → the badge does not count them and no upload is
attempted; a void by somebody else's completion stays as it is; a live sheet's 403 on a shared
tablet is still retried (the case `isPermanentFailure` was written for); nothing is purged.

## What would make it urgent

Already worth doing on its own: it is one predicate and a parked reason, and the badge is the one
signal an operator has that work has not reached the server.

---

# 17. Ad-hoc field forms on the tablet (carrier 3) — **built (infra)**

*Backend V29 + PWA Dexie v5.* Separate submission carrier from log sheets. Log-sheet sync order
is unchanged: the inbox merge still runs before any form catalog, form history or lookup wait;
the batch is still before fault reports; the shared attachment pass still delivers a round's
photos after that batch. A transport failure inside the form lane does not skip the log-sheet
purge or that pass.

What the device does:

- `formDefinitions` / `formSubmissions` (Dexie `version(5)`). `formDefinitions` indexes `id, code`
  only — the catalog is sorted in memory.
- Draft upsert (`POST /api/forms/drafts`) does not write the final-submit fields. Final submit
  (`POST /api/forms/submit`) runs only after **that form's** pending files, signature included,
  have been uploaded while the server row is still a `DRAFT`. Unsent media holds the form back.
  The signature row, its bytes and the ids in `formData` stay.
- Login stores bootstrap `requiredFormLookups` (lists FILL-able forms use) and the inbox path
  unions that with the assigned rounds' `requiredLookups` before `syncRequiredLookups`. No other
  catalog is downloaded. Sign-out calls `clearAllLookups` (one pair of stores for form lists and
  round lists) and deletes the lease key. Drafts, queued finals and signature blobs stay.
- Own history uses the paged `GET /api/form-submissions/changes` feed. Reopened drafts return to active work. Finished filings and refused finals appear in the history view. Local pending edits and conflicts survive a pull. The title on screen is the Persian segment only
  (`persianFormTitle`); a code or an English segment is not shown.
- The fill page scrolls the window. The end-of-form jump is kept off: `fixed` combobox popper,
  lookup hint after the lease read, signature bitmap in an aspect-ratio box, `overflow-anchor:
  none` while the page is mounted.
- List and deep-link visibility: the signed-in author, and `reporterUnitId` or `subjectUnitId`
  in `accessibleUnitIds` (plant-wide skips the unit filter). Outbound sync is scoped by
  `createdByUserId`.
- After a successful sync pass, and when coming online with a session,
  `cleanupLocalFormSubmissions` applies the same `deviceRetention` windows as rounds. Open
  drafts and pending finals are never purged.
- Attachment owner is XOR via `formSubmissionId` (including signatures). UI at `/forms`.

Still deferred: void/reopen actions (the client already coerces `APPROVED`/`VOIDED` if the wire
grows, and history lists them), review triage, fixed CBM/HSE templates, Kafka handoff. Contract:
project store `docs/form-mobile-api.md`.

---

# 18. Data from other systems on a form and on an asset — the device half — **not built; designed 2026-12-27**

The design is the backend's [roadmap §76](../../backend-offline-first/docs/roadmap.md#connected-form). What it asks of the
tablet, so that it is not discovered late:

- **The tablet talks to the site server only.** It sends a code and draws what comes back; it holds no address and no key.
- **Three connection modes per field.** «آنلاین در صورت امکان» asks at the scan and otherwise keeps the code as `PENDING`;
  «فقط آنلاین» also stops the final submit until the operator has seen an answer, and says so when the form opens;
  «فقط اسکن» never asks. «Online» is an answer to this request within 7 seconds, not `navigator.onLine` and not
  `serverReachable`, which is the lesson of issue S-01.
- **A draft is always saved**, whatever the mode. The code lives in `formSubmissions.formData` like any answer, so a restart,
  a sign-out and the retention rules treat it as work. No new table and no Dexie version.
- **A changed key empties the values in the same write**, and an answer for an earlier code is dropped. The request carries
  the code it asked about, and the answer is compared with the field as it is then.
- **On reconnection** a draft in «فقط آنلاین» asks again by itself; nothing is submitted without the operator.
- **A value the server wrote later** replaces that one field when the filing is refreshed. It is not an edit, does not mark
  the filing unsent, and never replaces an answer the operator changed since.
- **The section on an asset** is fetched on demand and kept in memory, as «سوابق بیشتر» is. It follows a third switch beside
  the two of backend V83 through `useTabletVisibility`.
- `X-Client-Features` gains `external-v1`; an app without it cannot start such a form.

Tests to write first: the three modes × (online, offline, server up and other system down); a connection lost between the
scan and the answer; two scans with the answers in the wrong order; an app restart in each state; the server's value arriving
while the operator edits another field of the same filing.
