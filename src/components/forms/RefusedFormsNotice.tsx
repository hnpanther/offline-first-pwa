import { Alert, Button } from '@mui/material'
import { useNavigate } from 'react-router-dom'
import { t } from '@/i18n'

/** Says that finished filings were refused, on the pages an operator opens: they sit in history. */
export function RefusedFormsNotice({ count }: { count: number }) {
  const navigate = useNavigate()
  return (
    <Alert
      severity="error"
      sx={{ mb: 2 }}
      action={
        <Button color="inherit" size="small" onClick={() => navigate('/forms/history')}>
          {t.forms.refusedOpen}
        </Button>
      }
    >
      {t.forms.refusedNotice(count)}
    </Alert>
  )
}
