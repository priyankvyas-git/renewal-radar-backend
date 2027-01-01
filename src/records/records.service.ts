import { BadRequestException, HttpException, HttpStatus, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import type { Prisma } from '../generated/prisma/client';
import { MailService, PartialDeliveryException } from '../mail/mail.service';
import { indiaTime } from '../reminders/india-time';
import { reminderEmail } from '../reminders/reminder-email';
import { fromTime, toTime } from '../reminders/reminder-time';
import { findActivity, type ActivityView } from './activity';
import { claimRecordName } from './claim-record-name';
import { RenewRecordDto } from './dto/renew-record.dto';
import { SaveRecordDto } from './dto/save-record.dto';

/** Dates are plain calendar dates, such as "2027-03-31". */
export interface RecordView {
  id: string;
  name: string;
  itemType: string;
  expiryDate: string;
  notes: string | null;
  provider: string | null;
  issueDate: string | null;
  /** The person in charge, who is one of the recipients. */
  responsibleEmail: string | null;
  /** The expected cost in rupees. */
  renewalCost: number | null;
  /** The provider renews it by itself. Reminders are still sent. */
  autoRenew: boolean;
  renewalUrl: string | null;
  /** Who receives the reminders. Empty only for records added before recipients existed. */
  recipients: string[];
  /** Days before expiry when reminders are sent, largest first. One is also always sent on the expiry day itself. */
  daysBefore: number[];
  /** India time, such as "09:30". The expiry-day reminder is always sent at 00:00 instead. */
  reminderTime: string;
  /** Whether a reminder is sent every day after expiry. */
  remindAfterExpiry: boolean;
  oneTimeReminderDate: string | null;
  /** An inactive record stays listed and can be changed, but sends no reminders. */
  isActive: boolean;
  /** When the record was added, as a full timestamp. */
  createdAt: string;
}

export interface RecordDetailView extends RecordView {
  lastManualReminderAt: string | null;
  /** Changes to the expiry date, newest first. */
  history: {
    id: string;
    previousExpiryDate: string;
    newExpiryDate: string;
    changedAt: string;
    /** In rupees. This and the invoice number are only known for "Mark as renewed". */
    amountPaid: number | null;
    invoiceNumber: string | null;
  }[];
}

const recordSelect = {
  id: true,
  name: true,
  expiryDate: true,
  notes: true,
  provider: true,
  issueDate: true,
  responsibleEmail: true,
  renewalCost: true,
  autoRenew: true,
  renewalUrl: true,
  itemType: { select: { name: true } },
  reminderTime: true,
  remindAfterExpiry: true,
  oneTimeReminderDate: true,
  isActive: true,
  createdAt: true,
  recipients: { where: { isActive: true }, select: { email: true }, orderBy: { email: 'asc' } },
  reminderDays: { where: { isActive: true }, select: { daysBefore: true }, orderBy: { daysBefore: 'desc' } },
} satisfies Prisma.RecordSelect;

const fromDate = (date: Date) => date.toISOString().slice(0, 10);
const toDate = (date: string) => new Date(`${date}T00:00:00Z`);

/** How long to wait between two "Send now" emails for the same record. */
const RESEND_WAIT_MS = 60_000;

/** How far ahead a new expiry date has to be. The web app uses the same number. */
const MIN_EXPIRY_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

/** An unchanged date may be sooner or past, so that it doesn't block other changes. */
function checkExpiryDate(date: string, current?: Date): Date {
  const expiryDate = toDate(date);
  const earliest = toDate(indiaTime(new Date()).date).getTime() + MIN_EXPIRY_DAYS * DAY_MS;
  if (expiryDate.getTime() !== current?.getTime() && expiryDate.getTime() < earliest) {
    throw new BadRequestException(`The expiry date must be at least ${MIN_EXPIRY_DAYS} days from today.`);
  }
  return expiryDate;
}

/** An unchanged date may be in the past, so that it doesn't block other changes. */
function checkOneTimeReminder(dto: SaveRecordDto, current?: string): Date | null {
  const date = dto.oneTimeReminderDate;
  if (!date) return null;
  if (date >= dto.expiryDate) throw new BadRequestException('The other reminder date must be before the expiry date.');
  if (date !== current && date < indiaTime(new Date()).date) {
    throw new BadRequestException('The other reminder date can’t be in the past.');
  }
  return toDate(date);
}

function checkIssueDate(issueDate: Date | null, expiryDate: Date): Date | null {
  if (issueDate && issueDate > expiryDate) throw new BadRequestException('The issue date can’t be after the expiry date.');
  return issueDate;
}

function checkResponsible(dto: SaveRecordDto, current: string | null = null): string | null {
  const email = dto.responsibleEmail;
  // Not mentioned in the request, so it stays, unless that person no longer receives the reminders.
  if (email === undefined) return current && dto.recipients.includes(current) ? current : null;
  if (email && !dto.recipients.includes(email)) {
    throw new BadRequestException('Choose the responsible person from the reminder emails.');
  }
  return email;
}

function toRecordView(record: Prisma.RecordGetPayload<{ select: typeof recordSelect }>): RecordView {
  return {
    id: record.id,
    name: record.name,
    itemType: record.itemType.name,
    expiryDate: fromDate(record.expiryDate),
    notes: record.notes,
    provider: record.provider,
    issueDate: record.issueDate && fromDate(record.issueDate),
    responsibleEmail: record.responsibleEmail,
    renewalCost: record.renewalCost && record.renewalCost.toNumber(),
    autoRenew: record.autoRenew,
    renewalUrl: record.renewalUrl,
    recipients: record.recipients.map(({ email }) => email),
    daysBefore: record.reminderDays.map(({ daysBefore }) => daysBefore),
    reminderTime: fromTime(record.reminderTime),
    remindAfterExpiry: record.remindAfterExpiry,
    oneTimeReminderDate: record.oneTimeReminderDate && fromDate(record.oneTimeReminderDate),
    isActive: record.isActive,
    createdAt: record.createdAt.toISOString(),
  };
}

@Injectable()
export class RecordsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: MailService,
  ) {}

  /** For the superadmin, whose requests name the project. Refuses one that doesn't exist. */
  async findProject(id: string): Promise<{ id: string; name: string }> {
    const project = await this.prisma.project.findUnique({ where: { id }, select: { id: true, name: true } });
    if (!project) throw new NotFoundException('Project not found.');
    return project;
  }

  /** The names of the built-in types and the project's own. */
  async listItemTypes(projectId: string): Promise<string[]> {
    const types = await this.prisma.itemType.findMany({
      where: { isActive: true, OR: [{ projectId: null }, { projectId }] },
      select: { name: true },
    });
    // Sorted here, because the database's order depends on its locale.
    return types.map((type) => type.name).sort((a, b) => a.localeCompare(b, 'en'));
  }

  /** The project's records, soonest expiry first, with the inactive ones at the end. */
  async list(projectId: string): Promise<RecordView[]> {
    const records = await this.prisma.record.findMany({
      where: { projectId },
      select: recordSelect,
      orderBy: [{ isActive: 'desc' }, { expiryDate: 'asc' }, { name: 'asc' }, { id: 'asc' }],
    });
    return records.map(toRecordView);
  }

  /** The latest things that happened to the project's records, newest first. */
  async activity(projectId: string): Promise<ActivityView[]> {
    const rows = await findActivity(this.prisma, projectId);
    return rows.map(({ projectId: _id, projectName: _name, ...activity }) => activity);
  }

  async get(projectId: string, id: string): Promise<RecordDetailView> {
    const record = await this.prisma.record.findUnique({
      where: { id, projectId },
      select: { ...recordSelect, lastManualReminderAt: true, history: { orderBy: { createdAt: 'desc' } } },
    });
    if (!record) throw new NotFoundException('Service not found.');
    return {
      ...toRecordView(record),
      lastManualReminderAt: record.lastManualReminderAt?.toISOString() ?? null,
      history: record.history.map((change) => ({
        id: change.id,
        previousExpiryDate: fromDate(change.previousExpiryDate),
        newExpiryDate: fromDate(change.newExpiryDate),
        changedAt: change.createdAt.toISOString(),
        amountPaid: change.amountPaid && change.amountPaid.toNumber(),
        invoiceNumber: change.invoiceNumber,
      })),
    };
  }

  async create(projectId: string, userId: string, dto: SaveRecordDto): Promise<RecordDetailView> {
    const oneTimeReminderDate = checkOneTimeReminder(dto);
    const expiryDate = checkExpiryDate(dto.expiryDate);
    const issueDate = checkIssueDate(dto.issueDate ? toDate(dto.issueDate) : null, expiryDate);
    const responsibleEmail = checkResponsible(dto);
    // Left out for a draft, whose details are saved before its reminder is set.
    const daysBefore = dto.daysBefore ?? [];
    const { id } = await this.prisma.$transaction(async (tx) => {
      const itemTypeId = await this.findOrAddItemType(tx, projectId, userId, dto.itemType);
      await claimRecordName(tx, projectId, itemTypeId, dto.name);
      const defaults = await tx.project.findUniqueOrThrow({
        where: { id: projectId },
        select: { reminderTime: true, remindAfterExpiry: true },
      });
      return tx.record.create({
        data: {
          projectId,
          itemTypeId,
          name: dto.name,
          expiryDate,
          notes: dto.notes,
          provider: dto.provider,
          issueDate,
          responsibleEmail,
          renewalCost: dto.renewalCost,
          autoRenew: dto.autoRenew,
          renewalUrl: dto.renewalUrl,
          reminderTime: dto.reminderTime === undefined ? defaults.reminderTime : toTime(dto.reminderTime),
          remindAfterExpiry: dto.remindAfterExpiry ?? defaults.remindAfterExpiry,
          oneTimeReminderDate,
          recipients: { create: dto.recipients.map((email) => ({ email, createdBy: userId, updatedBy: userId })) },
          reminderDays: { create: daysBefore.map((days) => ({ daysBefore: days, createdBy: userId, updatedBy: userId })) },
          createdBy: userId,
          updatedBy: userId,
        },
        select: { id: true },
      });
    });
    return this.get(projectId, id);
  }

  /** Saves the changes and, if the expiry date moved, keeps the previous one as history. */
  async update(projectId: string, userId: string, id: string, dto: SaveRecordDto): Promise<RecordDetailView> {
    await this.prisma.$transaction(async (tx) => {
      // Locked, so two changes at once can't both record the same previous date.
      await tx.$queryRaw`SELECT id FROM records WHERE id = ${id}::uuid AND project_id = ${projectId}::uuid FOR UPDATE`;
      const record = await tx.record.findUnique({
        where: { id, projectId },
        select: { name: true, itemTypeId: true, expiryDate: true, oneTimeReminderDate: true, issueDate: true, responsibleEmail: true },
      });
      if (!record) throw new NotFoundException('Service not found.');

      const itemTypeId = await this.findOrAddItemType(tx, projectId, userId, dto.itemType);
      // Only a new name or type is checked, so that records which already shared both can still be changed.
      if (dto.name.toLowerCase() !== record.name.toLowerCase() || itemTypeId !== record.itemTypeId) {
        await claimRecordName(tx, projectId, itemTypeId, dto.name, id);
      }

      const expiryDate = checkExpiryDate(dto.expiryDate, record.expiryDate);
      const oneTimeReminderDate = checkOneTimeReminder(
        dto,
        record.oneTimeReminderDate ? fromDate(record.oneTimeReminderDate) : undefined,
      );
      const issueDate = checkIssueDate(
        dto.issueDate === undefined ? record.issueDate : dto.issueDate ? toDate(dto.issueDate) : null,
        expiryDate,
      );
      await tx.record.update({
        where: { id },
        data: {
          itemTypeId,
          name: dto.name,
          expiryDate,
          notes: dto.notes,
          provider: dto.provider,
          issueDate,
          responsibleEmail: checkResponsible(dto, record.responsibleEmail),
          renewalCost: dto.renewalCost,
          autoRenew: dto.autoRenew,
          renewalUrl: dto.renewalUrl,
          // Prisma leaves out what is undefined, so these stay if the request doesn't mention them.
          reminderTime: dto.reminderTime === undefined ? undefined : toTime(dto.reminderTime),
          remindAfterExpiry: dto.remindAfterExpiry,
          oneTimeReminderDate,
          updatedBy: userId,
        },
      });
      await tx.recordRecipient.deleteMany({ where: { recordId: id, email: { notIn: dto.recipients } } });
      await tx.recordRecipient.createMany({
        data: dto.recipients.map((email) => ({ recordId: id, email, createdBy: userId, updatedBy: userId })),
        skipDuplicates: true,
      });
      // Not mentioned in the request, so they stay.
      if (dto.daysBefore) {
        await tx.recordReminderDay.deleteMany({ where: { recordId: id, daysBefore: { notIn: dto.daysBefore } } });
        await tx.recordReminderDay.createMany({
          data: dto.daysBefore.map((daysBefore) => ({ recordId: id, daysBefore, createdBy: userId, updatedBy: userId })),
          skipDuplicates: true,
        });
      }
      if (record.expiryDate.getTime() !== expiryDate.getTime()) {
        await tx.expiryHistory.create({
          data: {
            recordId: id,
            previousExpiryDate: record.expiryDate,
            newExpiryDate: expiryDate,
            createdBy: userId,
            updatedBy: userId,
          },
        });
      }
    });
    return this.get(projectId, id);
  }

  /**
   * Moves the expiry date forward and keeps what was paid with the previous date. A one-time reminder that was still
   * waiting was about the previous date, so it is cleared.
   */
  async renew(projectId: string, userId: string, id: string, dto: RenewRecordDto): Promise<RecordDetailView> {
    await this.prisma.$transaction(async (tx) => {
      // Locked, so a double click can't renew twice: the second one no longer moves the date forward.
      await tx.$queryRaw`SELECT id FROM records WHERE id = ${id}::uuid AND project_id = ${projectId}::uuid FOR UPDATE`;
      const record = await tx.record.findUnique({
        where: { id, projectId },
        select: { expiryDate: true, issueDate: true },
      });
      if (!record) throw new NotFoundException('Service not found.');

      if (toDate(dto.expiryDate) <= record.expiryDate) {
        throw new BadRequestException('The new expiry date must be after the current one.');
      }
      const expiryDate = checkExpiryDate(dto.expiryDate);
      const issueDate = checkIssueDate(dto.issueDate ? toDate(dto.issueDate) : record.issueDate, expiryDate);
      await tx.record.update({
        where: { id },
        data: { expiryDate, issueDate, oneTimeReminderDate: null, updatedBy: userId },
      });
      await tx.expiryHistory.create({
        data: {
          recordId: id,
          previousExpiryDate: record.expiryDate,
          newExpiryDate: expiryDate,
          amountPaid: dto.amountPaid,
          invoiceNumber: dto.invoiceNumber,
          createdBy: userId,
          updatedBy: userId,
        },
      });
    });
    return this.get(projectId, id);
  }

  /** Reminders missed while a record was inactive are not sent later, so a one-time date that has passed is cleared. */
  async setStatus(projectId: string, userId: string, id: string, isActive: boolean): Promise<RecordDetailView> {
    await this.prisma.$transaction(async (tx) => {
      // Matches only a real change, so making an active record active again leaves its one-time date alone.
      const { count } = await tx.record.updateMany({
        where: { id, projectId, isActive: !isActive },
        data: { isActive, updatedBy: userId },
      });
      if (count && isActive) {
        await tx.record.updateMany({
          where: { id, oneTimeReminderDate: { lt: toDate(indiaTime(new Date()).date) } },
          data: { oneTimeReminderDate: null },
        });
      }
    });
    return this.get(projectId, id);
  }

  /** Emails the record's recipients now, whatever its reminder days are. */
  async sendReminder(project: { id: string; name: string }, id: string): Promise<RecordDetailView> {
    const record = await this.get(project.id, id);
    if (!record.isActive) throw new BadRequestException('This service is inactive. Make it active to send reminders.');
    if (!record.recipients.length) throw new BadRequestException('Add a reminder email to this service first.');

    // Claimed before sending, so a double click or a second user can't send the same email twice.
    const now = new Date();
    const { count } = await this.prisma.record.updateMany({
      where: {
        id,
        OR: [{ lastManualReminderAt: null }, { lastManualReminderAt: { lt: new Date(now.getTime() - RESEND_WAIT_MS) } }],
      },
      data: { lastManualReminderAt: now },
    });
    if (!count) {
      throw new HttpException(
        'A reminder was just sent. Please wait a minute before sending another.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const { subject, text } = reminderEmail({ ...record, projectName: project.name }, indiaTime(now).date);
    try {
      await this.mail.send(record.recipients, subject, text);
    } catch (error) {
      // Someone did receive it, so the wait still applies. Otherwise each retry would email them again.
      if (error instanceof PartialDeliveryException) throw error;
      // Nothing to show as sent, and the user may try again at once.
      await this.prisma.record.updateMany({
        where: { id, lastManualReminderAt: now },
        data: { lastManualReminderAt: record.lastManualReminderAt },
      });
      throw error;
    }
    return this.get(project.id, id);
  }

  /** Finds a built-in type or one of the project's own by name, ignoring case, or adds it to the project. */
  private async findOrAddItemType(
    tx: Prisma.TransactionClient,
    projectId: string,
    userId: string,
    name: string,
  ): Promise<string> {
    const find = async () => {
      const types = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM item_types
        WHERE (project_id IS NULL OR project_id = ${projectId}::uuid) AND lower(name) = lower(${name})
        ORDER BY project_id NULLS FIRST
        LIMIT 1`;
      return types[0]?.id;
    };
    const existing = await find();
    if (existing) return existing;
    // Skips the insert if another request has just added the same name.
    await tx.itemType.createMany({
      data: [{ projectId, name, createdBy: userId, updatedBy: userId }],
      skipDuplicates: true,
    });
    return (await find())!;
  }
}
