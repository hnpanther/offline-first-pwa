import { deviceServerUrl } from '@/services/settings/deliveryServerUrl'
import type { AuthSession } from '@/types/auth'
import { db } from '@/services/storage/db'

export interface PullScope { token?: string; user?: string; site?: string; expiresAt?: number; generation?: string }

export async function readPullScope(): Promise<PullScope> {
  const [session, owner] = await db.syncMeta.bulkGet(['authSession', 'sessionUserId'])
  const settings = await db.settings.get('app')
  const auth = session?.value as AuthSession | undefined
  return {
    site: deviceServerUrl(settings?.serverUrl),
    expiresAt: auth?.expiresAt,
    generation: auth?.generation,
    token: auth?.accessToken,
    user: owner?.value == null ? undefined : String(owner.value)
  }
}

export function sameScope(a: PullScope, b: PullScope): boolean {
  return a.token === b.token && a.user === b.user && a.site === b.site && a.generation === b.generation
}

/** Call only around local writes. Network requests must finish outside this transaction. */
export async function commitPull<T>(scope: PullScope, work: () => Promise<T>): Promise<T> {
  return db.transaction('rw', db.tables, async () => {
    if (!sameScope(scope, await readPullScope())) throw new Error('The mobile session changed during refresh.')
    return work()
  })
}
