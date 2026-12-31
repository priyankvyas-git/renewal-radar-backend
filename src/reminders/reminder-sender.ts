import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import { MailService } from '../mail/mail.service';
import { indiaTime } from './india-time';
import { reminderEmail } from './reminder-email';

const MAX_ATTEMPTS = 5;

/** Also how long an email may stay `pending` before the worker is assumed to have stopped while sending it. */
const RETRY_WAIT_MS = 10 * 60_000;

interface DueReminder {
  recordId: string;
  name: string;
  itemType: string;
  projectName: string;
  provider: string | null;
  responsibleEmail: string | null;
  autoRenew: boolean;
  renewalUrl: string | null;
  expiryDate: string;
  email: string;
  reminderDate: string;
}

@Injectable()
export class ReminderSender {
  private readonly logger = new Logger(ReminderSender.name);

  /** Reminders already printed by `previewDue`, so that each is printed once. */
  private readonly previewed = new Set<string>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: MailService,
  ) {}

  /** Sends everything due by now that has not been sent yet. Safe to call as often as you like. */
  async sendDue(now = new Date()): Promise<void> {
    const { date: today, time } = indiaTime(now);

    for (const reminder of await this.findDue(today, time, now)) {
      try {
        await this.send(reminder, today, now);
      } catch (error) {
        // One bad reminder, such as for a service deleted meanwhile, must not stop the others.
        this.logger.error(`Could not process a reminder for service ${reminder.recordId}`, error);
      }
    }
    await this.clearSentOneTimeDates(today);
  }

  /** Prints what `sendDue` would send. Records nothing, so the reminders are still sent once email is set up. */
  async previewDue(now = new Date()): Promise<void> {
    const { date: today, time } = indiaTime(now);
    for (const reminder of await this.findDue(today, time, now)) {
      const key = `${reminder.recordId} ${reminder.email} ${reminder.reminderDate}`;
      if (this.previewed.has(key)) continue;
      this.previewed.add(key);
      this.logger.log(`NOT SENT, preview only. To ${reminder.email}: ${reminderEmail(reminder, today).subject}`);
    }
  }

  /**
   * The expiry-day reminder is due from 00:00, and the others from the time the project chose. A one-time date stays due
   * until it is sent, even on a later day. Its log keeps the original date, and a one-time date that falls on a
   * regular reminder day gives one email, not two.
   */
  private findDue(today: string, time: string, now: Date): Promise<DueReminder[]> {
    const retryBefore = new Date(now.getTime() - RETRY_WAIT_MS).toISOString();
    return this.prisma.$queryRaw<DueReminder[]>`
      SELECT r.id AS "recordId", r.name, t.name AS "itemType", p.name AS "projectName",
        r.provider, r.responsible_email AS "responsibleEmail", r.auto_renew AS "autoRenew", r.renewal_url AS "renewalUrl",
        r.expiry_date::text AS "expiryDate", rr.email, due.reminder_date::text AS "reminderDate"
      FROM records r
      JOIN projects p ON p.id = r.project_id
      JOIN item_types t ON t.id = r.item_type_id
      JOIN record_recipients rr ON rr.record_id = r.id AND rr.is_active
      CROSS JOIN LATERAL (
        SELECT ${today}::date AS reminder_date
        WHERE r.expiry_date = ${today}::date
          OR (p.reminder_time <= ${time}::time AND (
            (r.expiry_date < ${today}::date AND p.remind_after_expiry)
            OR EXISTS (
              SELECT 1 FROM record_reminder_days d
              WHERE d.record_id = r.id AND d.is_active AND d.days_before = r.expiry_date - ${today}::date
            )
          ))
        UNION
        SELECT r.one_time_reminder_date
        WHERE r.one_time_reminder_date < ${today}::date
          OR (r.one_time_reminder_date = ${today}::date AND p.reminder_time <= ${time}::time)
      ) due
      WHERE r.is_active AND NOT EXISTS (
        SELECT 1 FROM reminder_logs l
        WHERE l.record_id = r.id AND l.recipient_email = rr.email AND l.reminder_date = due.reminder_date
          AND (l.status = 'sent' OR l.attempts >= ${MAX_ATTEMPTS} OR l.updated_at > ${retryBefore}::timestamptz)
      )
      ORDER BY r.expiry_date, r.id, rr.email`;
  }

  private async send(reminder: DueReminder, today: string, now: Date): Promise<void> {
    const logId = await this.claim(reminder, now);
    if (!logId) return;

    const { subject, text } = reminderEmail(reminder, today);
    try {
      await this.mail.send([reminder.email], subject, text);
    } catch (error) {
      const { message, cause } = error as Error & { cause?: unknown };
      await this.prisma.reminderLog.updateMany({
        where: { id: logId },
        data: { status: 'failed', error: cause instanceof Error ? cause.message : message, updatedAt: now },
      });
      return;
    }
    await this.prisma.reminderLog.updateMany({
      where: { id: logId },
      data: { status: 'sent', error: null, sentAt: new Date(), updatedAt: now },
    });
  }

  /** Reserves the email in the log before sending it. Returns nothing if another worker has it already. */
  private async claim(reminder: DueReminder, now: Date): Promise<string | undefined> {
    const at = now.toISOString();
    const retryBefore = new Date(now.getTime() - RETRY_WAIT_MS).toISOString();
    const rows = await this.prisma.$queryRaw<{ id: string }[]>`
      INSERT INTO reminder_logs AS l (record_id, recipient_email, reminder_date, expiry_date, status, updated_at)
      VALUES (${reminder.recordId}::uuid, ${reminder.email}, ${reminder.reminderDate}::date,
        ${reminder.expiryDate}::date, 'pending', ${at}::timestamptz)
      ON CONFLICT (record_id, recipient_email, reminder_date) DO UPDATE
        SET status = 'pending', attempts = l.attempts + 1, expiry_date = excluded.expiry_date, updated_at = excluded.updated_at
        WHERE l.status <> 'sent' AND l.attempts < ${MAX_ATTEMPTS} AND l.updated_at <= ${retryBefore}::timestamptz
      RETURNING l.id`;
    return rows[0]?.id;
  }

  /** A one-time date is used up once everyone has received it. */
  private async clearSentOneTimeDates(today: string): Promise<void> {
    await this.prisma.$executeRaw`
      UPDATE records r SET one_time_reminder_date = NULL
      WHERE r.one_time_reminder_date <= ${today}::date
        AND EXISTS (SELECT 1 FROM record_recipients rr WHERE rr.record_id = r.id AND rr.is_active)
        AND NOT EXISTS (
          SELECT 1 FROM record_recipients rr
          WHERE rr.record_id = r.id AND rr.is_active AND NOT EXISTS (
            SELECT 1 FROM reminder_logs l
            WHERE l.record_id = r.id AND l.recipient_email = rr.email
              AND l.reminder_date = r.one_time_reminder_date AND l.status = 'sent'
          )
        )`;
  }
}
