import { apiClient } from './client'

/**
 * Buttons to other systems on a record the server holds (backend V89). Online only: nothing here is
 * stored on the device or queued, and the tablet never speaks to the other system itself.
 */

export type ActionQuestionKind = 'SHORT_TEXT' | 'LONG_TEXT' | 'NUMBER' | 'CHOICE' | 'DATE'

export interface ActionQuestionDto {
  key: string
  label: string
  kind: ActionQuestionKind
  required: boolean
  maxLength?: number | null
  /** What the person picks; the server knows the code behind each. */
  choices?: string[]
}

export interface ActionRequestDto {
  id: string
  /** The short form both the panel and the other system's people quote. */
  number: string
  label: string
  targetName: string
  state: 'QUEUED' | 'SENT' | 'ACCEPTED' | 'REJECTED' | 'FAILED' | 'COMPLETED' | string
  stateLabel: string
  requestedAt: number
  requestedBy?: string | null
  externalId?: string | null
  message?: string | null
  /** The record's answers changed after this request was made. */
  outdated: boolean
}

export interface ActionButtonDto {
  id: number | string
  label: string
  targetName: string
  questions: ActionQuestionDto[]
  /** Labels of the record's own answers a press sends. */
  sentFields: string[]
  openRequest?: ActionRequestDto | null
}

export interface RecordActionsDto {
  recordId: number | string
  closedReason?: string | null
  buttons: ActionButtonDto[]
  requests: ActionRequestDto[]
}

export const formActionsPath = (submissionId: number | string) =>
  `/api/form-submissions/${encodeURIComponent(String(submissionId))}/actions`
export const roundActionsPath = (sheetId: number | string) =>
  `/api/log-sheets/${encodeURIComponent(String(sheetId))}/actions`
export const roundAssetActionsPath = (sheetId: number | string, assetId: number | string) =>
  `/api/log-sheets/${encodeURIComponent(String(sheetId))}/assets/${encodeURIComponent(String(assetId))}/actions`

/** @param pressed presses this tablet has no answer for; the server adds them however old they are (backend R-83) */
export function fetchRecordActions(path: string, signal?: AbortSignal, pressed: string[] = []): Promise<RecordActionsDto> {
  const query = pressed.map(id => `pressed=${encodeURIComponent(id)}`).join('&')
  return apiClient.get<RecordActionsDto>(query ? `${path}?${query}` : path, signal)
}

export function pressRecordAction(
  path: string,
  actionId: number | string,
  body: { requestId: string; answers: Record<string, string> },
  signal?: AbortSignal
): Promise<ActionRequestDto> {
  return apiClient.post<ActionRequestDto>(`${path}/${encodeURIComponent(String(actionId))}`, body, signal)
}
