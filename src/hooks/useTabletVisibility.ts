import { useAppStore } from '@/store'
import { tabletVisibility, type TabletVisibility } from '@/utils/tabletVisibility'

/** What the signed-in user's tablet shows (backend V83). */
export function useTabletVisibility(): TabletVisibility {
  const settings = useAppStore(s => s.settings)
  const session = useAppStore(s => s.authSession)
  const userId = useAppStore(s => s.sessionUserId)
  return tabletVisibility(settings, session, userId)
}
