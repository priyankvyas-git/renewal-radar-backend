import type { PrismaService } from '../database/prisma.service';

export interface ActivityView {
  type: 'added' | 'expiry_changed' | 'reminder_sent' | 'reminder_failed';
  recordId: string;
  recordName: string;
  at: string;
  /** The new expiry date. Only for `expiry_changed`. */
  newExpiryDate: string | null;
  /** Who a scheduled reminder was for. Null for "Send now", whose recipients are not kept. */
  recipients: string[] | null;
}

export interface ProjectActivityView extends ActivityView {
  projectId: string;
  projectName: string;
}

const ACTIVITY_LIMIT = 8;

/**
 * The latest things that happened to records, newest first: those of one project, or of every project if none is given.
 * Scheduled reminders for the same record, day and result are one entry, however many people they went to. Only the
 * latest "Send now" of each record is known.
 */
export async function findActivity(prisma: PrismaService, projectId: string | null): Promise<ProjectActivityView[]> {
  const rows = await prisma.$queryRaw<(Omit<ProjectActivityView, 'at'> & { at: Date })[]>`
    SELECT a.type, r.id AS "recordId", r.name AS "recordName", p.id AS "projectId", p.name AS "projectName", a.at,
      a.new_expiry_date::text AS "newExpiryDate", a.recipients
    FROM records r
    JOIN projects p ON p.id = r.project_id
    CROSS JOIN LATERAL (
      SELECT 'added' AS type, r.created_at AS at, NULL::date AS new_expiry_date, NULL::text[] AS recipients
      UNION ALL
      SELECT 'expiry_changed', h.created_at, h.new_expiry_date, NULL
      FROM expiry_history h WHERE h.record_id = r.id
      UNION ALL
      SELECT 'reminder_sent', r.last_manual_reminder_at, NULL, NULL
      WHERE r.last_manual_reminder_at IS NOT NULL
      UNION ALL
      SELECT 'reminder_' || l.status, max(coalesce(l.sent_at, l.updated_at)), NULL,
        array_agg(l.recipient_email::text ORDER BY l.recipient_email)
      FROM reminder_logs l WHERE l.record_id = r.id AND l.status IN ('sent', 'failed')
      GROUP BY l.reminder_date, l.status
    ) a
    WHERE ${projectId}::uuid IS NULL OR r.project_id = ${projectId}::uuid
    ORDER BY a.at DESC, r.id, a.type
    LIMIT ${ACTIVITY_LIMIT}`;
  return rows.map((row) => ({ ...row, at: row.at.toISOString() }));
}
