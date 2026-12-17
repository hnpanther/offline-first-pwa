/**
 * Which rounds this page delivered after a given server read began — so a bundle read *before* a
 * round's delivery cannot speak for it afterwards.
 *
 * The race it closes: the inbox pull asks the server for the operator's open rounds while the
 * sync engine is delivering one of them. The server answers the pull from before the delivery
 * (`IN_PROGRESS`, deadline still ahead), the delivery is accepted and the row becomes
 * `submitted` + `synced` + `SUBMITTED`, and then the pull's merge writes its older `IN_PROGRESS`
 * over it. That is exactly the shape of a supervisor's reopen, so History showed the delivered
 * round as «بازگشایی شده — قابل ادامه» until a later pull or opening the round corrected it.
 *
 * **A sequence, not a clock.** A round delivered after the read began is the only thing that
 * matters, and that is an ordering of two events in this page. Comparing `Date.now()` values
 * would fail when the tablet's clock is corrected backwards between them — and the failure would
 * be the bad one: a real reopen hidden until the clock caught up again.
 *
 * **Per page, in memory.** After a reload nothing is remembered, which is right: every read made
 * by the new page began after every delivery the old one made. Another tab of the app keeps its
 * own sequence, so a delivery there is not seen here — that case keeps the old behaviour (a
 * short-lived wrong label that the next pull corrects), and nothing worse.
 */

let sequence = 0
const deliveredAtMark = new Map<string, number>()

/** Taken just before a server read whose bundles will later be merged. */
export function markBeforeServerRead(): number {
  return sequence
}

/** Called when the server accepts a round's completion. */
export function noteRoundDelivered(serverId: string): void {
  sequence += 1
  deliveredAtMark.set(serverId, sequence)
}

/**
 * Whether the round was delivered after the read that produced this bundle began — in which
 * case the bundle describes the round as it was before the delivery and must not be merged.
 *
 * @param mark `markBeforeServerRead()` taken before that read; `undefined` (a caller that does
 *   not track it) never counts as older, which is the behaviour from before this guard.
 */
export function deliveredAfterRead(serverId: string, mark: number | undefined): boolean {
  if (mark == null) return false
  return (deliveredAtMark.get(serverId) ?? 0) > mark
}

/** Tests only. */
export function resetDeliveryOrderForTests(): void {
  sequence = 0
  deliveredAtMark.clear()
}
