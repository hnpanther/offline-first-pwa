import type { LogSheet } from '@/types'
import type { FieldDefinition } from '@/types/sync'
import { askedFields } from '@/utils/fieldDependencies'
import { entryLimitError } from '@/utils/fieldValidation'
import { isFieldValueBlank } from '@/utils/formDataValidation'

/**
 * What stops a round's own questions from being completed as they stand.
 *
 * A required question normally holds only its own save button, never the round. On a round raised
 * with `requireRoundAnswers` (backend V79) it holds the completion too, and the server refuses it
 * for the same reason, so it is asked here first: while the operator is at the equipment, with or
 * without a connection.
 */
export interface RoundQuestionProblems {
  /** Labels of the required questions left unanswered; empty when this round does not insist. */
  missing: string[]
  /** «label: why», for a number the server refuses whatever the round asks. */
  refused: string[]
}

const isActive = (question: FieldDefinition) => !question.deleted && question.dataType !== 'calculated'
const labelOf = (question: FieldDefinition) => question.label?.trim() || question.key

/**
 * @param answers    what the round will be completed with
 * @param unfinished «پایان ناتمام با دلیل»: a question may stay open, a wrong value may not
 */
export function roundQuestionProblems(
  sheet: Pick<LogSheet, 'sheetFieldDefinitions' | 'requireRoundAnswers'>,
  answers: Record<string, unknown> | undefined,
  unfinished = false
): RoundQuestionProblems {
  const questions = askedFields((sheet.sheetFieldDefinitions ?? []).filter(q => !q.deleted), answers).filter(isActive)
  const missing = sheet.requireRoundAnswers && !unfinished
    ? questions.filter(q => q.required && isFieldValueBlank(answers?.[q.key], q.dataType)).map(labelOf)
    : []
  const refused = questions.flatMap(question => {
    const value = answers?.[question.key]
    if (question.dataType !== 'number' || isFieldValueBlank(value, 'number') || !Number.isFinite(Number(value))) return []
    const problem = entryLimitError(value, question.validation)
    return problem ? [`${labelOf(question)}: ${problem}`] : []
  })
  return { missing, refused }
}
