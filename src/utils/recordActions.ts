import {
  fetchRecordActions,
  pressRecordAction,
  type ActionQuestionDto,
  type ActionRequestDto,
  type RecordActionsDto
} from '@/services/api/recordActions'
import { ApiError } from '@/services/api/client'
import { claimPress, forgetPress, pendingPresses } from '@/services/storage/pendingPresses'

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

export type PressOutcome = { request: ActionRequestDto; alreadyMade: boolean }

/**
 * One press is one request, whatever the network or the tablet does. The id is written to the device
 * before it is sent and kept until the server answers (`pendingPresses.ts`); when an earlier press got
 * no answer, the record is read first, because that press may have been made with other answers than
 * the ones on the screen now.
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
  const { requestId, earlier } = await claimPress(path, actionId)
  if (earlier) {
    const view: RecordActionsDto = await fetchRecordActions(path, signal, [requestId])
    const made = view.requests.find(request => request.id === requestId)
    if (made) {
      await forgetPress(path, actionId, requestId)
      return { request: made, alreadyMade: true }
    }
  }
  try {
    const request = await pressRecordAction(path, actionId, { requestId, answers }, signal)
    await forgetPress(path, actionId, requestId)
    return { request, alreadyMade: false }
  } catch (err) {
    // Only a refusal says for certain that nothing was made.
    if (err instanceof ApiError && err.status >= 400 && err.status < 500) await forgetPress(path, actionId, requestId)
    throw err
  }
}

/** The record as the server has it now, with whatever became of the presses this tablet has no answer for. */
export async function readRecordActions(path: string, signal?: AbortSignal): Promise<RecordActionsDto> {
  return fetchRecordActions(path, signal, [...(await pendingPresses(path)).values()])
}

/**
 * What became of this person's unanswered presses on a record just read from the server: the requests
 * that were made after all, to be told once, and the buttons whose press never arrived.
 */
export async function settlePresses(path: string, view: RecordActionsDto):
  Promise<{ made: ActionRequestDto[]; unsent: string[] }> {
  const made: ActionRequestDto[] = []
  const unsent: string[] = []
  for (const [actionId, requestId] of await pendingPresses(path)) {
    const request = view.requests.find(r => r.id === requestId)
    if (request) {
      await forgetPress(path, actionId, requestId)
      made.push(request)
    } else unsent.push(actionId)
  }
  return { made, unsent }
}

const STATE_COLOR: Record<string, 'default' | 'info' | 'success' | 'error' | 'warning'> = {
  QUEUED: 'info', SENT: 'info', ACCEPTED: 'success', COMPLETED: 'success', REJECTED: 'error', FAILED: 'error'
}

export function requestStateColor(state: string) {
  return STATE_COLOR[state] ?? 'default'
}
