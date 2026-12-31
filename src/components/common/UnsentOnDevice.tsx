import { Alert, Card, CardContent, Table, TableBody, TableCell, TableHead, TableRow, Typography } from '@mui/material'
import { useEffect, useState } from 'react'
import { t } from '@/i18n'
import { knownUserNames, peopleWithUnsentWork, unsentByOwner } from '@/services/sync/unsentByOwner'
import { describeUnsent } from '@/utils/describeUnsent'

/** On the sign-in page, where nobody is the user yet: how many people, and nothing about them. */
export function UnsentPeopleNotice() {
  const [people, setPeople] = useState(0)
  useEffect(() => {
    let live = true
    peopleWithUnsentWork().then(count => { if (live) setPeople(count) }).catch(() => {})
    return () => { live = false }
  }, [])
  if (people === 0) return null
  return <Alert severity="info" sx={{ py: 0.25 }} data-testid="unsent-people">{t.unsent.onSignInPage(people)}</Alert>
}

/** For whoever looks after the tablets: whose work waits on this one. */
export function UnsentByOwnerCard() {
  const [rows, setRows] = useState<Array<{ owner: string; name: string; what: string }>>([])
  useEffect(() => {
    let live = true
    Promise.all([unsentByOwner(), knownUserNames()]).then(([owners, names]) => {
      if (!live) return
      setRows([...owners].map(([owner, counts]) => ({
        owner, name: names.get(owner) ?? t.unsent.unknownUser, what: describeUnsent(counts)
      })))
    }).catch(() => {})
    return () => { live = false }
  }, [])
  return (
    <Card variant="outlined" data-testid="unsent-by-owner">
      <CardContent>
        <Typography variant="subtitle1" fontWeight={700} gutterBottom>{t.unsent.cardTitle}</Typography>
        {rows.length === 0 ? <Typography variant="body2" color="text.secondary">{t.unsent.cardEmpty}</Typography> : (
          <>
            <Typography variant="body2" color="text.secondary">{t.unsent.cardHint}</Typography>
            <Table size="small">
              <TableHead>
                <TableRow><TableCell>{t.unsent.owner}</TableCell><TableCell>{t.unsent.waiting}</TableCell></TableRow>
              </TableHead>
              <TableBody>
                {rows.map(row => (
                  <TableRow key={row.owner}><TableCell>{row.name}</TableCell><TableCell>{row.what}</TableCell></TableRow>
                ))}
              </TableBody>
            </Table>
          </>
        )}
      </CardContent>
    </Card>
  )
}
