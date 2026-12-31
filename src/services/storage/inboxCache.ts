import { readPullScope } from '@/services/sync/pullScope'
import { db } from '@/services/storage/db'
import { clearBundles } from '@/services/storage/inboxBundles'
import type { ServerLogSheet } from '@/services/api'

export interface InboxSnapshot {
  site?: string
  expiresAt?: number
  generation?: string
  ownerId?: string
  assigned: ServerLogSheet[]
  available: ServerLogSheet[]
  teamOpen: ServerLogSheet[]
  lastSyncAt: number
  serverTime: number
}

const INBOX_KEY = 'inboxSnapshot'

export async function saveInboxSnapshot(snapshot: InboxSnapshot): Promise<void> {
  await db.syncMeta.put({ key: INBOX_KEY, value: snapshot })
}

export async function loadInboxSnapshot(): Promise<InboxSnapshot | null> {
  const row = await db.syncMeta.get(INBOX_KEY)
  if (!row?.value || typeof row.value !== 'object') return null
  const snap = row.value as InboxSnapshot
  const scope = await readPullScope()
  return scope.token && scope.user && snap.ownerId === scope.user && snap.site === scope.site &&
    snap.expiresAt === scope.expiresAt && snap.generation === scope.generation ? snap : null
}

export async function clearInboxSnapshot(): Promise<void> {
  await db.syncMeta.delete(INBOX_KEY)
  await clearBundles()
}
