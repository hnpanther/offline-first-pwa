import { Box, Typography } from '@mui/material'
import type { FilingNeed } from '@/types'
import { needStateFa } from '@/utils/filingNeeds'

const COLOURS: Record<string, string> = { IN_PROGRESS: 'info.main', DONE: 'success.main', CANCELLED: 'text.secondary' }

/** What became of a filing, for whoever filed it: one line for each need it raised, as of the last contact. */
export function FilingNeedResults({ needs }: { needs?: FilingNeed[] }) {
  if (!needs?.length) return null
  return (
    <Box sx={{ mt: 0.75, ps: 1, borderInlineStart: 3, borderColor: 'divider' }} data-testid="filing-needs">
      {needs.map(need => (
        <Typography key={need.id} variant="body2" component="div" sx={{ overflowWrap: 'anywhere' }}>
          {need.typeLabel}:{' '}
          <Box component="span" sx={{ fontWeight: 600, color: COLOURS[need.state] ?? 'text.primary' }}>{needStateFa(need)}</Box>
          {need.changedAt != null && (
            <Typography variant="caption" color="text.secondary">
              {' '}({new Date(need.changedAt).toLocaleString('fa-IR', { timeZone: 'Asia/Tehran', dateStyle: 'short', timeStyle: 'short' })})
            </Typography>
          )}
          {need.closeNote && <Typography variant="body2" color="text.secondary">{need.closeNote}</Typography>}
        </Typography>
      ))}
    </Box>
  )
}
