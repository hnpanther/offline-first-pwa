import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { FilingNeedResults } from '@/components/forms/FilingNeedResults'
import { mergeServerForm } from '@/services/forms/mergeServerForm'
import type { FormSubmissionDto } from '@/services/api'
import { filingNeeds, needStateFa } from './filingNeeds'

const need = { id: 7, typeLabel: 'نشتی', state: 'DONE', stateLabel: 'انجام شد', changedAt: 1_767_600_000_000, closeNote: ' واشر عوض شد ' }
const filing = (more: Partial<FormSubmissionDto>): FormSubmissionDto =>
  ({ id: 5, formDefinitionId: 2, status: 'SUBMITTED', reporterUnitId: 1, subjectUnitId: 1, localId: 'a', updatedAt: 10, ...more })

describe('what became of a filing', () => {
  it('reads what the server sends and drops what it cannot read', () => {
    expect(filingNeeds([need, null, { id: 8 }, 'x'])).toEqual([{ ...need, id: '7', closeNote: 'واشر عوض شد' }])
    expect(filingNeeds(undefined)).toBeUndefined()
    expect(filingNeeds([])).toBeUndefined()
    expect(needStateFa({ id: '1', typeLabel: 'x', state: 'PAUSED', stateLabel: 'متوقف' })).toBe('متوقف')
  })

  it('follows the filing: a later state replaces the earlier one, and a reopened filing shows none', () => {
    const first = mergeServerForm(filing({ needs: [{ ...need, state: 'OPEN', closeNote: undefined }] }), undefined)!
    expect(first.needs?.[0].state).toBe('OPEN')
    // The same version of the filing: only the work moved.
    const second = mergeServerForm(filing({ needs: [need] }), first)!
    expect(second.needs).toEqual([{ ...need, id: '7', closeNote: 'واشر عوض شد' }])
    expect(mergeServerForm(filing({ status: 'DRAFT' }), second)!.needs).toBeUndefined()
  })

  it('shows the state, and the note only when there is one', () => {
    const html = renderToStaticMarkup(createElement(FilingNeedResults, { needs: filingNeeds([need]) }))
    expect(html).toContain('نشتی')
    expect(html).toContain('انجام شد')
    expect(html).toContain('واشر عوض شد')
    expect(renderToStaticMarkup(createElement(FilingNeedResults, {}))).toBe('')
  })
})
