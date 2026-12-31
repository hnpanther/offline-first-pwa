import 'fake-indexeddb/auto'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { useForm } from 'react-hook-form'
import { beforeEach, describe, expect, it } from 'vitest'
import { DynamicClassForm } from '@/components/forms/DynamicClassForm'
import { removeUnaskedFiles } from '@/services/storage/attachments'
import { db } from '@/services/storage/db'
import { createLocalFormDraft, getFormSubmission, saveAndFinalizeForm } from '@/services/storage/formSubmissions'
import type { FieldDefinition, FieldDependency } from '@/types/sync'
import type { LocalAttachment, LogSheetEntryData } from '@/types'
import { evaluateEntryCompletion } from './entryCompletion'
import { askedAnswers, askedFields, dependencyReasonFa, dependencySourceKeys } from './fieldDependencies'
import { findSubmitBlockingIssues } from './formDataValidation'
import { findFormSubmitBlockingIssues } from './formSubmissionValidation'
import { roundQuestionProblems } from './roundQuestions'

/** What the tablet does with the rule; the rule itself is held by the shared cases of `fieldRuleVectors.test.ts`. */
const when = (effect: FieldDependency['effect'], field: string, op = 'in', values: string[] = ['خاموش']) =>
  ({ dependsOn: { v: 1, effect, match: 'ALL', when: [{ field, op, values }] } })
const field = (key: string, label: string, dataType: string, order: number, extra: object = {}) =>
  ({ key, label, dataType, order, required: false, ...extra }) as unknown as FieldDefinition

const state = field('state', 'وضعیت', 'select', 1, { validation: { options: ['روشن', 'خاموش'] } })
const reason = field('reason', 'علت', 'text', 2, { required: true, validation: when('SHOW', 'state') })
const photo = field('photo', 'عکس', 'image', 3, { validation: when('SHOW', 'state') })
const flow = field('flow', 'دبی', 'number', 4,
  { validation: { entryRange: { max: 10 }, ...when('ENABLE', 'state', 'in', ['روشن']) } })
const page = [state, reason, photo, flow]

describe('the checks before a save or a submit', () => {
  const sheet = (formData: Record<string, unknown>) => ({
    entries: [{ assetId: '1', classId: '9', assetName: 'پمپ', formData } as unknown as LogSheetEntryData],
    fieldDefinitions: page.map(f => ({ ...f, classId: '9' }))
  })

  it('a required field nobody is asked for holds nothing, and one that opened does', () => {
    expect(findSubmitBlockingIssues(sheet({ state: 'روشن' }) as never, page)).toEqual([])
    expect(findSubmitBlockingIssues(sheet({ state: 'خاموش' }) as never, page).map(i => i.fieldLabel)).toEqual(['علت'])
    expect(findFormSubmitBlockingIssues(page, { state: 'روشن' })).toEqual([])
    expect(findFormSubmitBlockingIssues(page, { state: 'خاموش' }).map(i => i.fieldKey)).toEqual(['reason'])
    const round = { requireRoundAnswers: true, sheetFieldDefinitions: page } as never
    expect(roundQuestionProblems(round, { state: 'روشن' }).missing).toEqual([])
    expect(roundQuestionProblems(round, { state: 'خاموش' }).missing).toEqual(['علت'])
  })

  it('a number out of its limit in a closed field is not refused: the save drops it', () => {
    expect(findFormSubmitBlockingIssues(page, { state: 'روشن', flow: 99 }).map(i => i.fieldKey)).toEqual(['flow'])
    expect(findFormSubmitBlockingIssues(page, { state: 'خاموش', reason: 'تعمیر', flow: 99 })).toEqual([])
  })

  it('counts only the fields that are asked toward «x / y»', () => {
    const entry = { formData: { state: 'روشن', flow: 5 } } as unknown as LogSheetEntryData
    expect(evaluateEntryCompletion(entry, page)).toMatchObject({ filledCount: 2, totalCount: 2, isComplete: true })
  })
})

describe('what the page reads and says', () => {
  it('watches only the answers something waits for, and the gates of a severity', () => {
    const temp = field('Temp', 'دما', 'number', 1,
      { validation: { danger: { max: 80 }, conditions: [{ when: { field: 'state', op: 'answered' } }] } })
    const why = field('why', 'چرا', 'text', 2, { validation: when('SHOW', 'temp', 'severity', ['DANGER']) })
    expect(dependencySourceKeys([temp, why, state, flow])).toEqual(['Temp', 'state'])
    expect(dependencyReasonFa(why, [temp, why])).toBe('فقط وقتی دما در وضعیت خطر')
    expect(dependencyReasonFa(flow, page)).toBe('فقط وقتی وضعیت یکی از: روشن')
  })

  it('returns the very same lists when nothing waits', () => {
    const plain = [state]
    const answers = { state: 'روشن' }
    expect(askedFields(plain, answers)).toBe(plain)
    expect(askedAnswers(answers, plain)).toBe(answers)
  })

  const Fill = ({ values, readOnly = false }: { values: Record<string, unknown>; readOnly?: boolean }) => {
    const { control } = useForm({ defaultValues: values })
    return createElement(DynamicClassForm, { fields: page, control, readOnly, readOnlyValues: readOnly ? values : undefined })
  }
  const html = (values: Record<string, unknown>, readOnly = false) =>
    renderToStaticMarkup(createElement(Fill, { values, readOnly }))

  it('draws no hidden field, keeps a closed one in its place with the reason, and names what a save drops', () => {
    const stopped = html({ state: 'خاموش', flow: 7 })
    expect(stopped).toContain('علت')
    expect(stopped).toMatch(/data-testid="waiting-field">.*inert="" aria-disabled="true"/)
    expect(stopped).toContain('فقط وقتی وضعیت یکی از: روشن')
    expect(stopped).toMatch(/unasked-answers.*«دبی»/s)
    const running = html({ state: 'روشن', flow: 7 })
    expect(running).not.toContain('علت')
    expect(running).not.toContain('waiting-field')
    expect(running).not.toContain('unasked-answers')
  })

  it('says «پرسیده نشد» on a delivered record, not «—»', () => {
    expect(html({ state: 'روشن', flow: 7 }, true).match(/پرسیده نشد/g)).toHaveLength(2)
  })
})

describe('what a save keeps on this device', () => {
  beforeEach(async () => {
    if (!db.isOpen()) await db.open()
    await Promise.all([db.formSubmissions.clear(), db.attachments.clear(), db.syncMeta.clear()])
    await db.syncMeta.put({ key: 'sessionUserId', value: 7 })
  })
  const file = (id: string, owner: string, more: object = {}) => db.attachments.add({
    id, fieldKey: 'photo', kind: 'IMAGE', createdByUserId: owner, createdAt: 1, syncStatus: 'pending',
    sizeBytes: 1, mimeType: 'image/png', ...more
  } as LocalAttachment)
  const ref = (...ids: string[]) => ({ type: 'attachment', ids })

  it('a form keeps no answer nobody was asked for, and lets its photograph go with it', async () => {
    const draft = await createLocalFormDraft({
      formDefinitionId: '1', reporterUnitId: '1', subjectUnitId: '1', fieldDefinitionsSnapshot: page,
      formData: { state: 'خاموش', reason: 'تعمیر', photo: ref('p'), flow: 3 }
    })
    expect(Object.keys(draft.formData)).toEqual(['state', 'reason', 'photo'])
    await file('p', '7', { formSubmissionLocalId: draft.localId })
    const sent = await saveAndFinalizeForm(draft.localId, { ...draft.formData, state: 'روشن' }, '1', 1, undefined, draft)
    expect(sent).toMatchObject({ status: 'submitted', formData: { state: 'روشن' } })
    expect((await getFormSubmission(draft.localId))!.formData).toEqual({ state: 'روشن' })
    expect(await db.attachments.count()).toBe(0)
  })

  it('a round removes only the files this operator captured here', async () => {
    await file('mine', '7')
    await file('sent', '7', { logSheetServerId: '4' })
    await file('theirs', '8')
    await removeUnaskedFiles({ state: 'روشن', photo: ref('mine', 'sent', 'theirs', 'server') }, { state: 'روشن' }, '7')
    const left = await db.attachments.toArray()
    expect(left.map(row => [row.id, !!row.pendingDelete]).sort()).toEqual([['sent', true], ['theirs', false]])
  })
})
