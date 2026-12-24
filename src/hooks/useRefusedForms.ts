import { useEffect, useState } from 'react'
import { useAppStore } from '@/store'
import { getRefusedForms } from '@/services/storage/formSubmissions'

/** How many finished filings of this operator the server refused, read again after each sync. */
export function useRefusedForms(userId: string | null): number {
  const lastSyncAt = useAppStore(s => s.lastSyncAt)
  const [count, setCount] = useState(0)

  useEffect(() => {
    let current = true
    void getRefusedForms(userId).then(rows => { if (current) setCount(rows.length) }).catch(() => {})
    return () => { current = false }
  }, [userId, lastSyncAt])

  return count
}
