import type { DBCore, DBCoreMutateRequest, Middleware } from 'dexie'

/**
 * A counter that moves whenever this tab writes to a store holding the operator's work
 * (issue R-21).
 *
 * The backlog report runs at the end of every sync tick, every 30 s. It read every round and
 * counted six stores to build the pre-wipe inventory even when nothing had changed. With this
 * counter it rebuilds only when something was written, the session changed, or a deadline or the
 * hourly resend is due (`services/sync/backlogReport.ts`).
 *
 * Bookkeeping in `syncMeta` (the server clock, the last report itself, cursors) does not move it,
 * or the report would rebuild itself forever. Unsaved editor input does move it: it is in the
 * inventory. Another tab's writes are not seen here. That tab's own sync pass reports them, and
 * the hourly resend bounds the rest.
 */
let version = 0

const WORK_STORES = new Set([
  'logSheets',
  'logSheetUserArchives',
  'formSubmissions',
  'attachments',
  'nfcFaultReports'
])

const EDITOR_RECOVERY_PREFIX = 'form-editor:'

export function localWorkVersion(): number {
  return version
}

function namesEditorRecovery(key: unknown): boolean {
  return typeof key === 'string' && key.startsWith(EDITOR_RECOVERY_PREFIX)
}

/** Whether a `syncMeta` write touches unsaved editor input. A range delete is assumed to. */
export function touchesEditorRecovery(request: DBCoreMutateRequest): boolean {
  switch (request.type) {
    case 'add':
    case 'put':
      return request.values.some(value =>
        namesEditorRecovery((value as { key?: unknown } | null)?.key)) ||
        (request.keys ?? []).some(namesEditorRecovery)
    case 'delete':
      return request.keys.some(namesEditorRecovery)
    case 'deleteRange':
      return true
  }
}

export const localWorkVersionMiddleware: Middleware<DBCore> = {
  stack: 'dbcore',
  name: 'localWorkVersion',
  create(down) {
    return {
      ...down,
      table(name) {
        const table = down.table(name)
        if (!WORK_STORES.has(name) && name !== 'syncMeta') return table
        return {
          ...table,
          mutate(request) {
            if (name !== 'syncMeta' || touchesEditorRecovery(request)) version++
            return table.mutate(request)
          }
        }
      }
    }
  }
}
