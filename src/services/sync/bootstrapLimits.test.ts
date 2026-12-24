import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { db, DEFAULT_SETTINGS } from '@/services/storage/db'
import { getSettings, saveSettings } from '@/services/storage'
import { pullBootstrap, pullBootstrapIfStale } from '@/services/sync/pullBootstrap'
import { useAppStore } from '@/store'

const fetchBootstrap = vi.fn()
vi.mock('@/services/api', () => ({
  fetchBootstrap: (...args: unknown[]) => fetchBootstrap(...args)
}))

/**
 * Attachment ceilings are owned by the server and mirrored onto the device.
 *
 * The whole point is that an administrator edits them once in the web panel and every tablet
 * follows on its next reconnect, with nobody touching the device. These tests pin down the two
 * halves of that: the refresh actually happens, and it never fires backwards — a device must
 * not push its stale copy anywhere, and a server that says nothing must not wipe what is there.
 */

const LIMITS = {
  maxImagesPerField: 5,
  maxAudiosPerField: 2,
  maxVideosPerField: 1,
  maxAudioSeconds: 60,
  maxVideoSeconds: 45
}

function bootstrapPayload(overrides: Record<string, unknown> = {}) {
  return {
    serverTime: 1_700_000_000_000,
    userId: 7,
    operationalUnits: [],
    accessibleUnitIds: [],
    supervisorScopeUnitIds: [],
    primaryUnitId: null,
    ...overrides
  }
}

beforeEach(async () => {
  if (!db.isOpen()) await db.open()
  await db.settings.clear()
  await db.syncMeta.clear()
  await db.operationalUnits.clear()
  fetchBootstrap.mockReset()
})

describe('attachment limits over bootstrap', () => {
  it('starts from the shipped defaults before any sync', async () => {
    expect((await getSettings()).attachmentLimits).toEqual(DEFAULT_SETTINGS.attachmentLimits)
  })

  it('adopts the server ceilings on a successful pull', async () => {
    fetchBootstrap.mockResolvedValue(bootstrapPayload({ attachmentLimits: LIMITS }))

    const result = await pullBootstrap()

    expect(result.success).toBe(true)
    expect((await getSettings()).attachmentLimits).toEqual(LIMITS)
  })

  it('keeps the settings the device does own untouched', async () => {
    // serverUrl and the sync interval are the tablet's own; the ceilings and policies are the
    // server's. A refresh of one must not clobber the other, or a sync would silently reset
    // the connection settings somebody configured on that device.
    await saveSettings({
      ...DEFAULT_SETTINGS,
      serverUrl: 'https://plant.example',
      syncIntervalMs: 45_000,
      screenOrientation: 'landscape'
    })
    fetchBootstrap.mockResolvedValue(bootstrapPayload({ attachmentLimits: LIMITS }))

    await pullBootstrap()

    const settings = await getSettings()
    expect(settings.serverUrl).toBe('https://plant.example')
    expect(settings.syncIntervalMs).toBe(45_000)
    expect(settings.screenOrientation).toBe('landscape')
    expect(settings.attachmentLimits).toEqual(LIMITS)
  })

  it('leaves the stored ceilings alone when the server does not send any', async () => {
    // An older server, or a payload trimmed by a proxy. Falling back to defaults here would
    // silently widen limits an administrator had tightened.
    await saveSettings({ ...DEFAULT_SETTINGS, attachmentLimits: LIMITS })
    fetchBootstrap.mockResolvedValue(bootstrapPayload())

    await pullBootstrap()

    expect((await getSettings()).attachmentLimits).toEqual(LIMITS)
  })

  it('leaves the stored ceilings alone when the pull fails', async () => {
    await saveSettings({ ...DEFAULT_SETTINGS, attachmentLimits: LIMITS })
    fetchBootstrap.mockRejectedValue(new Error('offline'))

    const result = await pullBootstrap()

    expect(result.success).toBe(false)
    // Offline capture has to keep working against the last known rules.
    expect((await getSettings()).attachmentLimits).toEqual(LIMITS)
  })

  it('respects the staleness throttle for an ongoing session', async () => {
    // Bootstrap is throttled to once an hour so a running app does not re-pull constantly.
    // The consequence — an admin's change can lag by up to that hour — is real and documented;
    // the sign-in path below is what makes it immediate when it matters.
    await saveSettings({ ...DEFAULT_SETTINGS, attachmentLimits: LIMITS })
    await db.syncMeta.put({ key: 'lastBootstrapAt', value: Date.now() })
    fetchBootstrap.mockResolvedValue(
      bootstrapPayload({ attachmentLimits: { ...LIMITS, maxImagesPerField: 9 } })
    )

    await pullBootstrapIfStale(60 * 60 * 1000)

    expect(fetchBootstrap).not.toHaveBeenCalled()
    expect((await getSettings()).attachmentLimits.maxImagesPerField).toBe(5)
  })

  it('ignores the throttle when asked for a forced pull', async () => {
    // What a fresh sign-in does: a device starting a new session must start from the current
    // rules, and "log out and back in" is the one instruction support can reliably give.
    await saveSettings({ ...DEFAULT_SETTINGS, attachmentLimits: LIMITS })
    await db.syncMeta.put({ key: 'lastBootstrapAt', value: Date.now() })
    const tightened = { ...LIMITS, maxImagesPerField: 1 }
    fetchBootstrap.mockResolvedValue(bootstrapPayload({ attachmentLimits: tightened }))

    await pullBootstrapIfStale(0)

    expect(fetchBootstrap).toHaveBeenCalledOnce()
    expect((await getSettings()).attachmentLimits).toEqual(tightened)
  })

  it('applies a tightened ceiling, not just a loosened one', async () => {
    await saveSettings({ ...DEFAULT_SETTINGS, attachmentLimits: LIMITS })
    const tightened = { ...LIMITS, maxImagesPerField: 1, maxVideoSeconds: 20 }
    fetchBootstrap.mockResolvedValue(bootstrapPayload({ attachmentLimits: tightened }))

    await pullBootstrap()

    expect((await getSettings()).attachmentLimits).toEqual(tightened)
  })
})

/**
 * Rules the device follows but does not own: the scan policy (a deployment property, editable
 * nowhere in the UI) and the annotate-before-save switch (admin-editable in the web panel).
 *
 * They travel on bootstrap for the same reason the ceilings do — it is the one call every
 * reconnect already makes — and they are held to the same two rules: a change must actually
 * reach the device, and a server that says nothing must never reset one.
 */
describe('mobile policy over bootstrap', () => {
  const POLICY = { imageAnnotationEnabled: false, nfcStrictSerialMatch: false }

  it('ships with the strict rule and annotation on, before any sync', async () => {
    const settings = await getSettings()
    expect(settings.nfcStrictSerialMatch).toBe(true)
    expect(settings.imageAnnotationEnabled).toBe(true)
  })

  it('ships with manual tag entry refused until the plant says otherwise', async () => {
    // The opposite direction to the server's own seeded value, deliberately. A device that has
    // never reached the server has no authorisation to hand out: refusing costs a scan, while
    // assuming it is allowed grants a capability nobody chose.
    expect((await getSettings()).nfcManualEntryEnabled).toBe(false)
  })

  it('adopts the plant policy for manual tag entry', async () => {
    fetchBootstrap.mockResolvedValue(bootstrapPayload({
      mobilePolicy: { ...POLICY, nfcManualEntryEnabled: true }
    }))

    await pullBootstrap()

    expect((await getSettings()).nfcManualEntryEnabled).toBe(true)
  })

  it('turns manual tag entry off again when the plant withdraws it', async () => {
    // The change has to *reach* the device — a policy that only tightens on a fresh install is
    // not a policy.
    await saveSettings({ ...DEFAULT_SETTINGS, nfcManualEntryEnabled: true })
    fetchBootstrap.mockResolvedValue(bootstrapPayload({
      mobilePolicy: { ...POLICY, nfcManualEntryEnabled: false }
    }))

    await pullBootstrap()

    expect((await getSettings()).nfcManualEntryEnabled).toBe(false)
  })

  it('treats a server too old to mention it as a refusal, not a grant', async () => {
    await saveSettings({ ...DEFAULT_SETTINGS, nfcManualEntryEnabled: true })
    // A policy block that carries the other two fields but not this one.
    fetchBootstrap.mockResolvedValue(bootstrapPayload({ mobilePolicy: POLICY }))

    await pullBootstrap()

    expect((await getSettings()).nfcManualEntryEnabled).toBe(false)
  })

  it('takes the reasons for an undone round, and keeps them when a server says nothing', async () => {
    const reasons = [{ code: 'WEATHER', label: 'شرایط جوی', needsComment: false }]
    fetchBootstrap.mockResolvedValue(bootstrapPayload({ excuseReasons: reasons }))
    await pullBootstrap()
    expect((await getSettings()).excuseReasons).toEqual(reasons)
    expect(useAppStore.getState().settings.excuseReasons).toEqual(reasons)

    fetchBootstrap.mockResolvedValue(bootstrapPayload({}))
    await pullBootstrap()
    expect((await getSettings()).excuseReasons).toEqual(reasons)
  })

  it('adopts the server policy on a successful pull', async () => {
    fetchBootstrap.mockResolvedValue(bootstrapPayload({ mobilePolicy: POLICY }))

    await pullBootstrap()

    const settings = await getSettings()
    expect(settings.nfcStrictSerialMatch).toBe(false)
    expect(settings.imageAnnotationEnabled).toBe(false)
  })

  it('applies the policy even when the payload carries no ceilings', async () => {
    // The two blocks are independent; gating the policy write on attachmentLimits being
    // present would make it depend on an unrelated part of the response.
    fetchBootstrap.mockResolvedValue(
      bootstrapPayload({ mobilePolicy: { imageAnnotationEnabled: false, nfcStrictSerialMatch: true } })
    )

    await pullBootstrap()

    expect((await getSettings()).imageAnnotationEnabled).toBe(false)
  })

  it('applies both blocks in the same pull without either overwriting the other', async () => {
    // Two read-modify-write passes over the settings row would race, and the second would win
    // with its own stale copy — losing whichever block was written first.
    fetchBootstrap.mockResolvedValue(
      bootstrapPayload({ attachmentLimits: LIMITS, mobilePolicy: POLICY })
    )

    await pullBootstrap()

    const settings = await getSettings()
    expect(settings.attachmentLimits).toEqual(LIMITS)
    expect(settings.imageAnnotationEnabled).toBe(false)
    expect(settings.nfcStrictSerialMatch).toBe(false)
  })

  it('leaves the stored policy alone when the server sends none', async () => {
    // An older server. Falling back to defaults here would silently re-enable a step an
    // administrator had switched off — and, worse, could hand a device a scan rule nobody chose.
    await saveSettings({ ...DEFAULT_SETTINGS, ...POLICY })
    fetchBootstrap.mockResolvedValue(bootstrapPayload({ attachmentLimits: LIMITS }))

    await pullBootstrap()

    const settings = await getSettings()
    expect(settings.nfcStrictSerialMatch).toBe(false)
    expect(settings.imageAnnotationEnabled).toBe(false)
  })

  it('leaves the stored policy alone when the pull fails', async () => {
    await saveSettings({ ...DEFAULT_SETTINGS, ...POLICY })
    fetchBootstrap.mockRejectedValue(new Error('offline'))

    await pullBootstrap()

    const settings = await getSettings()
    expect(settings.nfcStrictSerialMatch).toBe(false)
    expect(settings.imageAnnotationEnabled).toBe(false)
  })

  it('re-tightens the scan rule when the server turns it back on', async () => {
    await saveSettings({ ...DEFAULT_SETTINGS, nfcStrictSerialMatch: false })
    fetchBootstrap.mockResolvedValue(
      bootstrapPayload({ mobilePolicy: { imageAnnotationEnabled: true, nfcStrictSerialMatch: true } })
    )

    await pullBootstrap()

    expect((await getSettings()).nfcStrictSerialMatch).toBe(true)
  })
})

/**
 * Writing the refreshed values into the **store**, not only into IndexedDB.
 *
 * `useSettings` reads the settings row once per app lifetime and caches it in the store;
 * nothing re-reads it afterwards, and signing out and back in does not reload the page. So a
 * bootstrap that only wrote IndexedDB left every store consumer on the value that happened to
 * be there when the tab was opened — the Settings screen reported a policy the device was not
 * running under, and the fill page kept scanning under the previous `nfcStrictSerialMatch`.
 *
 * Reported from the field as "I disabled photo annotation in the panel, signed out and back
 * in, and the app still shows it enabled".
 */
describe('the store follows the server, not just IndexedDB', () => {
  beforeEach(() => {
    useAppStore.getState().setSettings({ ...DEFAULT_SETTINGS })
  })

  it('publishes a refreshed policy to the store so open screens stop showing the old one', async () => {
    fetchBootstrap.mockResolvedValue(
      bootstrapPayload({
        mobilePolicy: { imageAnnotationEnabled: false, nfcStrictSerialMatch: false }
      })
    )

    await pullBootstrap()

    const inStore = useAppStore.getState().settings
    expect(inStore.imageAnnotationEnabled).toBe(false)
    expect(inStore.nfcStrictSerialMatch).toBe(false)
    // …and the two never disagree, which is the actual invariant.
    expect(inStore).toEqual(await getSettings())
  })

  it('publishes refreshed ceilings too', async () => {
    fetchBootstrap.mockResolvedValue(bootstrapPayload({ attachmentLimits: LIMITS }))

    await pullBootstrap()

    expect(useAppStore.getState().settings.attachmentLimits).toEqual(LIMITS)
  })

  it('leaves the device-owned settings in the store untouched', async () => {
    // The store carries the tablet's own configuration as well; a policy refresh must not
    // reset the server URL somebody typed on that device.
    await saveSettings({ ...DEFAULT_SETTINGS, serverUrl: 'https://plant.example' })
    useAppStore.getState().setSettings({ ...DEFAULT_SETTINGS, serverUrl: 'https://plant.example' })
    fetchBootstrap.mockResolvedValue(
      bootstrapPayload({ mobilePolicy: { imageAnnotationEnabled: false, nfcStrictSerialMatch: true } })
    )

    await pullBootstrap()

    expect(useAppStore.getState().settings.serverUrl).toBe('https://plant.example')
  })

  it('does not touch the store when the server sends no policy and no ceilings', async () => {
    useAppStore.getState().setSettings({ ...DEFAULT_SETTINGS, imageAnnotationEnabled: false })
    fetchBootstrap.mockResolvedValue(bootstrapPayload())

    await pullBootstrap()

    expect(useAppStore.getState().settings.imageAnnotationEnabled).toBe(false)
  })
})

/**
 * Backend roadmap §41 — how long a round stays on the tablet, carried on the same bootstrap as the
 * ceilings and the policies, and held to the same two rules: a change in the panel must reach the
 * device, and a server that says nothing must never reset what the device has.
 *
 * The third rule is this feature's own: the device clamps, and nothing it receives can turn on
 * the purge of rounds that never reached the server unless the server said exactly `true`.
 */
describe('device retention over bootstrap', () => {
  const RETENTION = {
    syncedRetentionHours: 48, unsyncedPurgeEnabled: false, unsyncedRetentionHours: 168,
    maxDataAgeEnabled: true, maxDataAgeDays: 14
  }

  beforeEach(() => {
    useAppStore.getState().setSettings({ ...DEFAULT_SETTINGS })
  })

  it('has no policy before any sync — the purge then runs on the shipped constants', async () => {
    expect((await getSettings()).deviceRetention).toBeUndefined()
  })

  it('adopts the server values and publishes them to the store', async () => {
    fetchBootstrap.mockResolvedValue(bootstrapPayload({ deviceRetention: RETENTION }))

    await pullBootstrap()

    expect((await getSettings()).deviceRetention).toEqual(RETENTION)
    expect(useAppStore.getState().settings.deviceRetention).toEqual(RETENTION)
  })

  it('applies the block even when the payload carries nothing else', async () => {
    // Gating the write on attachmentLimits/mobilePolicy being present would make the retention
    // depend on an unrelated part of the response.
    fetchBootstrap.mockResolvedValue(bootstrapPayload({ deviceRetention: RETENTION }))

    await pullBootstrap()

    expect((await getSettings()).deviceRetention).toEqual(RETENTION)
  })

  it('lands in the same write as the other blocks, without either overwriting the other', async () => {
    fetchBootstrap.mockResolvedValue(
      bootstrapPayload({
        attachmentLimits: LIMITS,
        mobilePolicy: { imageAnnotationEnabled: false, nfcStrictSerialMatch: true, nfcManualEntryEnabled: true },
        deviceRetention: RETENTION
      })
    )

    await pullBootstrap()

    const settings = await getSettings()
    expect(settings.attachmentLimits).toEqual(LIMITS)
    expect(settings.imageAnnotationEnabled).toBe(false)
    expect(settings.nfcManualEntryEnabled).toBe(true)
    expect(settings.deviceRetention).toEqual(RETENTION)
  })

  it('leaves the stored retention alone when an older server sends no block', async () => {
    await saveSettings({ ...DEFAULT_SETTINGS, deviceRetention: RETENTION })
    fetchBootstrap.mockResolvedValue(bootstrapPayload({ attachmentLimits: LIMITS }))

    await pullBootstrap()

    expect((await getSettings()).deviceRetention).toEqual(RETENTION)
  })

  it('treats a null block like no block', async () => {
    await saveSettings({ ...DEFAULT_SETTINGS, deviceRetention: RETENTION })
    fetchBootstrap.mockResolvedValue(bootstrapPayload({ deviceRetention: null }))

    await pullBootstrap()

    expect((await getSettings()).deviceRetention).toEqual(RETENTION)
  })

  it('keeps a device that never had a policy on the shipped constants when the server sends none', async () => {
    fetchBootstrap.mockResolvedValue(bootstrapPayload({ attachmentLimits: LIMITS }))

    await pullBootstrap()

    expect((await getSettings()).deviceRetention).toBeUndefined()
  })

  it('leaves the stored retention alone when the pull fails', async () => {
    await saveSettings({ ...DEFAULT_SETTINGS, deviceRetention: RETENTION })
    fetchBootstrap.mockRejectedValue(new Error('offline'))

    await pullBootstrap()

    expect((await getSettings()).deviceRetention).toEqual(RETENTION)
  })

  it('clamps out-of-range values before storing them', async () => {
    fetchBootstrap.mockResolvedValue(
      bootstrapPayload({
        deviceRetention: { syncedRetentionHours: 9999, unsyncedPurgeEnabled: true, unsyncedRetentionHours: 3 }
      })
    )

    await pullBootstrap()

    expect((await getSettings()).deviceRetention).toEqual({
      syncedRetentionHours: 720,
      unsyncedPurgeEnabled: true,
      unsyncedRetentionHours: 72,
      // Absent from that block, as from a server older than V77: off.
      maxDataAgeEnabled: false,
      maxDataAgeDays: 30
    })
  })

  it('never switches the purge of undelivered rounds on for anything but exactly true', async () => {
    fetchBootstrap.mockResolvedValue(
      bootstrapPayload({
        deviceRetention: { syncedRetentionHours: 24, unsyncedPurgeEnabled: 'true', unsyncedRetentionHours: 168 }
      })
    )

    await pullBootstrap()

    expect((await getSettings()).deviceRetention?.unsyncedPurgeEnabled).toBe(false)
  })

  it('turns the purge off again when the administrator does', async () => {
    await saveSettings({
      ...DEFAULT_SETTINGS,
      deviceRetention: { ...RETENTION, unsyncedPurgeEnabled: true, unsyncedRetentionHours: 72 }
    })
    fetchBootstrap.mockResolvedValue(bootstrapPayload({ deviceRetention: RETENTION }))

    await pullBootstrap()

    expect((await getSettings()).deviceRetention?.unsyncedPurgeEnabled).toBe(false)
  })

  it('leaves the device-owned settings untouched', async () => {
    await saveSettings({ ...DEFAULT_SETTINGS, serverUrl: 'https://plant.example', syncIntervalMs: 45_000 })
    fetchBootstrap.mockResolvedValue(bootstrapPayload({ deviceRetention: RETENTION }))

    await pullBootstrap()

    const settings = await getSettings()
    expect(settings.serverUrl).toBe('https://plant.example')
    expect(settings.syncIntervalMs).toBe(45_000)
  })
})

// =============================================================================================
// Backend V28 — the offline-session ceiling, and the staleness check on the server's clock
// =============================================================================================

describe('the offline-session ceiling over bootstrap', () => {
  it('a device that was never told has none, and so never locks', async () => {
    expect((await getSettings()).offlineSessionLimit).toBeUndefined()
  })

  it('adopts the plant ceiling, clamped, and keeps it when a later server says nothing', async () => {
    fetchBootstrap.mockResolvedValue(bootstrapPayload({ offlineSession: { limitEnabled: true, limitHours: 2 } }))
    await pullBootstrap()
    // A server before V55 sends no token-expiry fields: the lock at token expiry stays off.
    const adopted = { enabled: true, hours: 8, endAtTokenExpiry: false, tokenGraceMinutes: 60 }
    expect((await getSettings()).offlineSessionLimit).toEqual(adopted)
    expect(useAppStore.getState().settings.offlineSessionLimit).toEqual(adopted)

    fetchBootstrap.mockResolvedValue(bootstrapPayload())
    await pullBootstrap()
    expect((await getSettings()).offlineSessionLimit).toEqual(adopted)
  })

  it('adopts the lock at token expiry and its grace (V55), clamped', async () => {
    fetchBootstrap.mockResolvedValue(bootstrapPayload({
      offlineSession: { limitEnabled: false, limitHours: 24, endAtTokenExpiry: true, tokenGraceMinutes: 30 }
    }))
    await pullBootstrap()
    expect((await getSettings()).offlineSessionLimit)
      .toEqual({ enabled: false, hours: 24, endAtTokenExpiry: true, tokenGraceMinutes: 30 })

    fetchBootstrap.mockResolvedValue(bootstrapPayload({
      offlineSession: { limitEnabled: false, limitHours: 24, endAtTokenExpiry: 'true', tokenGraceMinutes: -5 }
    }))
    await pullBootstrap()
    expect((await getSettings()).offlineSessionLimit)
      .toEqual({ enabled: false, hours: 24, endAtTokenExpiry: false, tokenGraceMinutes: 60 })
  })

  it('turns it off again when the plant does', async () => {
    fetchBootstrap.mockResolvedValue(bootstrapPayload({ offlineSession: { limitEnabled: true, limitHours: 24 } }))
    await pullBootstrap()
    fetchBootstrap.mockResolvedValue(bootstrapPayload({ offlineSession: { limitEnabled: false, limitHours: 24 } }))
    await pullBootstrap()
    expect((await getSettings()).offlineSessionLimit)
      .toEqual({ enabled: false, hours: 24, endAtTokenExpiry: false, tokenGraceMinutes: 60 })
  })

  it('a malformed switch is off — a value nobody chose must not lock anybody out', async () => {
    fetchBootstrap.mockResolvedValue(bootstrapPayload({ offlineSession: { limitEnabled: 'yes', limitHours: 'x' } }))
    await pullBootstrap()
    expect((await getSettings()).offlineSessionLimit)
      .toEqual({ enabled: false, hours: 72, endAtTokenExpiry: false, tokenGraceMinutes: 60 })
  })
})

describe('the staleness check is on the server clock', () => {
  it('a device clock running hours behind still refreshes once the server hour has passed', async () => {
    const { recordServerTimeSample, resetServerClockForTests } = await import('@/services/clock/serverClock')
    const deviceNow = Date.now()
    // The device runs three hours behind the server; the last pull was two hours ago, server time.
    recordServerTimeSample(deviceNow + 3 * 3_600_000, deviceNow, deviceNow)
    await db.syncMeta.put({ key: 'lastBootstrapAt', value: deviceNow + 3_600_000 })
    fetchBootstrap.mockResolvedValue(bootstrapPayload())

    await pullBootstrapIfStale(60 * 60 * 1000)

    expect(fetchBootstrap).toHaveBeenCalledOnce()
    resetServerClockForTests()
  })
})

describe('several callers at sign-in', () => {
  it('shares the request already in flight with everyone who only needs a fresh-enough copy', async () => {
    let answer: (value: unknown) => void = () => {}
    fetchBootstrap.mockReturnValue(new Promise(resolve => { answer = resolve }))

    const forced = pullBootstrapIfStale(0)
    await vi.waitFor(() => expect(fetchBootstrap).toHaveBeenCalledTimes(1))
    const joined = [pullBootstrapIfStale(3_600_000), pullBootstrapIfStale(3_600_000)]
    await new Promise(resolve => setTimeout(resolve, 20))
    answer(bootstrapPayload({ attachmentLimits: LIMITS }))

    expect((await forced).success).toBe(true)
    for (const result of await Promise.all(joined)) expect(result.success).toBe(true)
    expect(fetchBootstrap).toHaveBeenCalledTimes(1)
    expect((await getSettings()).attachmentLimits).toEqual(LIMITS)
  })

  it('never joins a request another session started', async () => {
    let answerOld: (value: unknown) => void = () => {}
    fetchBootstrap.mockReturnValueOnce(new Promise(resolve => { answerOld = resolve }))
    fetchBootstrap.mockResolvedValue(bootstrapPayload())
    await db.syncMeta.put({ key: 'authSession', value: { accessToken: 'a', expiresAt: 1 } })
    const old = pullBootstrapIfStale(0)
    await vi.waitFor(() => expect(fetchBootstrap).toHaveBeenCalledTimes(1))

    await db.syncMeta.put({ key: 'authSession', value: { accessToken: 'b', expiresAt: 1 } })
    expect((await pullBootstrapIfStale(3_600_000)).success).toBe(true)
    expect(fetchBootstrap).toHaveBeenCalledTimes(2)

    answerOld(bootstrapPayload())
    expect((await old).success).toBe(false)
  })
})
