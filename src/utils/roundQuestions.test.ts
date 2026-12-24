import { describe, expect, it } from 'vitest'
import { roundQuestionProblems } from './roundQuestions'
import type { FieldDefinition } from '@/types/sync'

/** «الزام پاسخ به پرسش‌ها برای تکمیل» (backend V79): what stops a completion, and what never does. */

function question(key: string, overrides: Partial<FieldDefinition> = {}): FieldDefinition {
  return { id: key, key, label: `پرسش ${key}`, dataType: 'text', required: true, order: 1, ...overrides } as FieldDefinition
}

const round = (questions: FieldDefinition[], requireRoundAnswers?: boolean) =>
  ({ sheetFieldDefinitions: questions, requireRoundAnswers })

describe('roundQuestionProblems', () => {
  const questions = [
    question('safe'),
    question('note', { required: false }),
    question('old', { deleted: true }),
    question('sum', { dataType: 'calculated' }),
    question('photo', { dataType: 'image' }),
    question('checked', { dataType: 'checkbox' })
  ]

  it('names every required question left open, and only those', () => {
    const { missing } = roundQuestionProblems(round(questions, true), { safe: '  ', checked: false })
    expect(missing).toEqual(['پرسش safe', 'پرسش photo', 'پرسش checked'])
  })

  it('asks for nothing once they are answered', () => {
    const answers = { safe: 'بله', checked: true, photo: ['a1'] }
    expect(roundQuestionProblems(round(questions, true), answers)).toEqual({ missing: [], refused: [] })
  })

  it('never holds a round whose template does not insist, nor one from an older server', () => {
    expect(roundQuestionProblems(round(questions, false), {}).missing).toEqual([])
    expect(roundQuestionProblems(round(questions), undefined).missing).toEqual([])
  })

  it('lets a round be finished in part with a question open', () => {
    expect(roundQuestionProblems(round(questions, true), {}, true).missing).toEqual([])
  })

  it('stops a number the server refuses, whatever the round asks', () => {
    const limited = [question('t', { dataType: 'number', required: false, validation: { entryRange: { min: 0, max: 10 } } })]
    expect(roundQuestionProblems(round(limited), { t: 11 }, true).refused).toEqual(['پرسش t: مقدار باید بین 0 و 10 باشد.'])
    expect(roundQuestionProblems(round(limited), { t: 10 }).refused).toEqual([])
    // Not a number at all: the server decides, the device never blocks on a guess.
    expect(roundQuestionProblems(round(limited), { t: 'x' }).refused).toEqual([])
  })
})
