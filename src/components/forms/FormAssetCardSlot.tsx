import { Button, CircularProgress, Typography } from '@mui/material'
import { useEffect, useMemo, useState } from 'react'
import { AssetCardPanel } from '@/components/logsheet/AssetCardPanel'
import { fetchFormAssetCard, fetchFormAssetHistory } from '@/services/api'
import { ApiError } from '@/services/api/client'
import { useAppStore } from '@/store'
import { canReachServer } from '@/utils/connectivity'
import { cardAssetId, cardFailure } from '@/utils/formAssetCard'
import type { FormAssetCard } from '@/types'

interface FormAssetCardSlotProps {
  formId: string
  fieldKey: string
  value: unknown
}

/** What the server says about the equipment just chosen in a form (backend V92). Filling never waits for it. */
export function FormAssetCardSlot({ formId, fieldKey, value }: FormAssetCardSlotProps) {
  const assetId = cardAssetId(value)
  // A new choice is a new card: the answer and the pages of the equipment chosen before go with the old one.
  return assetId ? <ChosenAsset key={assetId} formId={formId} fieldKey={fieldKey} assetId={assetId} /> : null
}

function ChosenAsset({ formId, fieldKey, assetId }: { formId: string; fieldKey: string; assetId: string }) {
  const reachable = useAppStore(s => canReachServer(s.isOnline, s.serverReachable))
  const [answer, setAnswer] = useState<FormAssetCard | null>(null)
  const [failure, setFailure] = useState<'hidden' | 'failed' | null>(null)
  const [attempt, setAttempt] = useState(0)
  const loaded = answer !== null

  useEffect(() => {
    if (!reachable || loaded) return
    const controller = new AbortController()
    setFailure(null)
    fetchFormAssetCard(formId, fieldKey, assetId, controller.signal)
      .then(found => { if (!controller.signal.aborted) setAnswer(found) })
      .catch(error => {
        if (!controller.signal.aborted) setFailure(cardFailure(error instanceof ApiError ? error.status : undefined))
      })
    return () => controller.abort()
  }, [formId, fieldKey, assetId, reachable, loaded, attempt])

  const form = useMemo(() => answer && {
    showsState: answer.showsState,
    showsHistory: answer.showsHistory,
    loadHistory: (cursor: Parameters<typeof fetchFormAssetHistory>[3], source: 'ALL' | 'ROUND' | 'FORM', signal: AbortSignal) =>
      fetchFormAssetHistory(formId, fieldKey, assetId, cursor, source, signal)
  }, [answer, formId, fieldKey, assetId])

  if (failure === 'hidden') return null
  if (answer && form) {
    return (
      <>
        {answer.elsewhere && (
          <Note>این تجهیز در محدودهٔ واحدهای شما نیست؛ فقط خلاصهٔ وضعیت آن نشان داده می‌شود.</Note>
        )}
        {(answer.showsState || answer.showsHistory) && (
          <AssetCardPanel card={answer.card} fields={answer.parameters ?? []} assetId={assetId} form={form} />
        )}
      </>
    )
  }
  if (!reachable) return <Note>سابقه فقط هنگام اتصال به سرور نمایش داده می‌شود.</Note>
  if (failure) {
    return (
      <Note>
        وضعیت این تجهیز دریافت نشد؛ پر کردن فرم به آن نیاز ندارد.{' '}
        <Button size="small" onClick={() => setAttempt(n => n + 1)}>تلاش دوباره</Button>
      </Note>
    )
  }
  return <Note><CircularProgress size={12} /> در حال دریافت وضعیت تجهیز…</Note>
}

function Note({ children }: { children: React.ReactNode }) {
  return (
    <Typography variant="caption" color="text.secondary" component="div" sx={{ mt: 0.5, mb: 1 }} role="status">
      {children}
    </Typography>
  )
}
