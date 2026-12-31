import { Alert } from '@mui/material'
import type { LogSheetEntryData } from '@/types'
import { rejectedReading, rejectionText } from '@/utils/readingRejection'

/** Says why an asset that was already read is empty again. */
export function RejectedReadingNote({ entry }: { entry: LogSheetEntryData }) {
  const rejection = rejectedReading(entry)
  if (!rejection) return null
  return (
    <Alert severity="warning" sx={{ mt: 1.5, mb: 1.5, overflowWrap: 'anywhere' }}>
      {rejectionText(rejection)}
    </Alert>
  )
}
