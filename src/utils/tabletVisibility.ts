import type { AppSettings, AssetCard, LogSheet } from '@/types'
import type { AuthSession } from '@/types/auth'
import { hasPermission } from '@/types/auth'

/** Backend capabilities (V83). */
export const CAP_TABLET_ASSET_HISTORY = 'CAP:TABLET_ASSET_HISTORY'
export const CAP_TABLET_DOCUMENTS = 'CAP:TABLET_DOCUMENTS'

export interface TabletVisibility {
  /** Past rounds and forms of an asset, «سوابق بیشتر», and a field's previous reading. */
  assetHistory: boolean
  /** Reference documents of a template, an asset, a class or a form. */
  documents: boolean
}

/** The server's answer for one user: the site's switch and the user's capability, combined. */
export interface StoredTabletVisibility extends TabletVisibility {
  userId: string
}

const SHOW_ALL: TabletVisibility = { assetHistory: true, documents: true }

/** `undefined` when the server sent no usable block, which keeps what the device has. */
export function normalizeTabletVisibility(raw: unknown, userId: string): StoredTabletVisibility | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const { assetHistory, documents } = raw as Record<string, unknown>
  if (typeof assetHistory !== 'boolean' || typeof documents !== 'boolean') return undefined
  return { userId, assetHistory, documents }
}

/**
 * What the signed-in user may see. A server older than V83 never sends an answer, and then both
 * show, as they always did. An answer sent for somebody else on a shared tablet says only that the
 * server knows the rule; until this user's own arrives, the capabilities of their sign-in decide.
 */
export function tabletVisibility(
  settings: Pick<AppSettings, 'tabletVisibility'>,
  session: AuthSession | null | undefined,
  userId: string | null | undefined
): TabletVisibility {
  const stored = settings.tabletVisibility
  if (!stored) return SHOW_ALL
  if (userId != null && stored.userId === String(userId)) return stored
  return {
    assetHistory: hasPermission(session ?? null, CAP_TABLET_ASSET_HISTORY),
    documents: hasPermission(session ?? null, CAP_TABLET_DOCUMENTS)
  }
}

/** The card without past rounds and forms; alarms, needs and condition stay. */
export function cardWithoutHistory(card: AssetCard): AssetCard {
  const { recentRounds: _rounds, recentFilings: _filings, ...rest } = card
  return { ...rest, historyMaxRounds: 0 }
}

/** The round without what is hidden, or `null` when it holds none of it. Answers are never touched. */
export function withoutHidden(sheet: LogSheet, visible: TabletVisibility): LogSheet | null {
  let changed = false
  const next: LogSheet = { ...sheet }
  if (!visible.documents && (sheet.referenceDocuments?.length ?? 0) > 0) {
    next.referenceDocuments = []
    changed = true
  }
  if (!visible.assetHistory) {
    next.entries = (sheet.entries ?? []).map(entry => {
      const card = entry.assetCard
      const cardHasHistory = card != null && (card.recentRounds != null || card.recentFilings != null)
      if (!cardHasHistory && entry.previousReadings == null) return entry
      changed = true
      const { previousReadings: _previous, ...rest } = entry
      return card ? { ...rest, assetCard: cardWithoutHistory(card) } : rest
    })
  }
  return changed ? next : null
}
