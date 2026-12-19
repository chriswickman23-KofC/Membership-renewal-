import { RENEWAL_GRACE_DAYS } from "./config";
import { db } from "./db";
import { addDays } from "./format";

export interface StatusUpdateResult {
  pastDue: number;
  expired: number;
}

/**
 * Zeffy charges renewals; this only keeps local statuses current. An auto-renewing
 * member whose expiry has passed is "past due" while we wait for Zeffy's renewal
 * payment, and expires after the grace period. Members without auto-renew expire
 * on their expiry date. Safe to run as often as you like (e.g. daily).
 */
export function updateMemberStatuses(now = new Date()): StatusUpdateResult {
  const nowIso = now.toISOString();
  const graceStart = addDays(nowIso, -RENEWAL_GRACE_DAYS);
  const updated = new Date().toISOString();

  const pastDue = db()
    .prepare(
      `UPDATE members SET status = 'past_due', updated_at = ?
       WHERE status = 'active' AND auto_renew = 1 AND expires_at <= ? AND expires_at > ?`,
    )
    .run(updated, nowIso, graceStart);

  const expired = db()
    .prepare(
      `UPDATE members SET status = 'expired', updated_at = ?
       WHERE (status = 'active' AND auto_renew = 0 AND expires_at <= ?)
          OR (status IN ('active', 'past_due') AND expires_at <= ?)`,
    )
    .run(updated, nowIso, graceStart);

  return { pastDue: Number(pastDue.changes), expired: Number(expired.changes) };
}
