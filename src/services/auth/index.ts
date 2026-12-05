import { v4 as uuidv4 } from 'uuid'
import { db } from '@/services/storage/db'
import type { AuthSession, LoginResponse } from '@/types/auth'
import { isSessionValid } from '@/types/auth'
import { useAppStore } from '@/store'
import { serverNow } from '@/services/clock/serverClock'
const AUTH_KEY = 'authSession'

export async function getAuthSession(): Promise<AuthSession | null> {
  const row = await db.syncMeta.get(AUTH_KEY)
  const value = row?.value as AuthSession | undefined
  if (!value?.accessToken) return null
  if (!isSessionValid(value, serverNow(), useAppStore.getState().serverReachable)) {
    if (useAppStore.getState().serverReachable === true) {
      await clearAuthSession()
      return null
    }
    return value
  }
  return value
}

/** Raw session from IndexedDB (ignores expiry) — for restore on startup. */
export async function peekAuthSession(): Promise<AuthSession | null> {
  const row = await db.syncMeta.get(AUTH_KEY)
  const value = row?.value as AuthSession | undefined
  if (!value?.accessToken) return null
  return value
}

export async function saveAuthSession(response: LoginResponse): Promise<AuthSession> {
  const session: AuthSession = {
    generation: uuidv4(),
    accessToken: response.accessToken,
    tokenType: response.tokenType,
    expiresAt: response.expiresAt,
    username: response.username,
    fullName: response.fullName,
    roles: response.roles,
    permissions: response.permissions
  }
  await db.syncMeta.put({ key: AUTH_KEY, value: session })
  return session
}

export async function clearAuthSession(): Promise<void> {
  await db.syncMeta.delete(AUTH_KEY)
}

export async function getAccessToken(): Promise<string | null> {
  const session = await getAuthSession()
  return session?.accessToken ?? null
}
