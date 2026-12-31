import {
  fetchRecordActions,
  pressRecordAction,
  type ActionQuestionDto,
  type ActionRequestDto,
  type RecordActionsDto
} from '@/services/api/recordActions'
import { ApiError } from '@/services/api/client'
import { v4 as uuidv4 } from 'uuid'

/** Reading the buttons of each kind of record; a press has its own permission, judged by the server. */
export const PERM_FORM_ACTIONS = 'GET:/api/form-submissions/{id}/actions'
export const PERM_ROUND_ACTIONS = 'GET:/api/log-sheets/{id}/actions'
export const PERM_ROUND_ASSET_ACTIONS = 'GET:/api/log-sheets/{id}/assets/{assetId}/actions'

/** Key → problem, for what the person can put right here. The server judges everything again. */
export function answerProblems(questions: ActionQuestionDto[], answers: Record<string, string>): Record<string, string> {
  const problems: Record<string, string> = {}
  for (const question of questions) {
    const value = (answers[question.key] ?? '').trim()
    if (!value) {
      if (question.required) problems[question.key] = 'این مورد را پر کنید.'
    } else if (question.maxLength && value.length > question.maxLength) {
      problems[question.key] = `حداکثر ${question.maxLength} نویسه.`
    }
  }
  return problems
}

/**
 * Presses whose answer never came, by record and button. Kept outside the component: the operator may
 * leave the page and come back, and a second press must still be the same request, not a second one.
 */
const unanswered = new Map<string, string>()

export type PressOutcome = { request: ActionRequestDto; alreadyMade: boolean }

/**
 * One press is one request, whatever the network does. The id is made once and kept until the server
 * answers; when an earlier press got no answer, the record is read first, because that press may have
 * been made with other answers than the ones on the screen now.
 *
 * @throws the server's refusal, after which the next press is a new one; or an error that leaves it
 *         unknown whether the request was made, after which it is not
 */
export async function pressOnce(
  path: string,
  actionId: number | string,
  answers: Record<string, string>,
  signal?: AbortSignal
): Promise<PressOutcome> {
  const key = `${path}/${actionId}`
  const earlier = unanswered.get(key)
  if (earlier) {
    const view: RecordActionsDto = await fetchRecordActions(path, signal)
    const made = view.requests.find(request => request.id === earlier)
    if (made) {
      unanswered.delete(key)
      return { request: made, alreadyMade: true }
    }
  }
  const requestId = earlier ?? uuidv4()
  unanswered.set(key, requestId)
  try {
    const request = await pressRecordAction(path, actionId, { requestId, answers }, signal)
    unanswered.delete(key)
    return { request, alreadyMade: false }
  } catch (err) {
    // Only a refusal says for certain that nothing was made.
    if (err instanceof ApiError && err.status >= 400 && err.status < 500) unanswered.delete(key)
    throw err
  }
}

const STATE_COLOR: Record<string, 'default' | 'info' | 'success' | 'error' | 'warning'> = {
  QUEUED: 'info', SENT: 'info', ACCEPTED: 'success', COMPLETED: 'success', REJECTED: 'error', FAILED: 'error'
}

export function requestStateColor(state: string) {
  return STATE_COLOR[state] ?? 'default'
}
