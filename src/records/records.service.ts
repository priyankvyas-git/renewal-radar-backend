import { BadRequestException, HttpException, HttpStatus, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import type { Prisma } from '../generated/prisma/client';
import { MailService, PartialDeliveryException } from '../mail/mail.service';
import { indiaTime } from '../reminders/india-time';
import { reminderEmail } from '../reminders/reminder-email';
import { findActivity, type ActivityView } from './activity';
import { SaveRecordDto } from './dto/save-record.dto';

/** Dates are plain calendar dates, such as "2027-03-31". */
export interface RecordView {
  id: string;
  name: string;
  itemType: string;
  expiryDate: string;
  notes: string | null;
  /** Who receives the reminders. Empty only for records added before recipients existed. */
  recipients: string[];
  oneTimeReminderDate: string | null;
  /** An inactive record stays listed and can be changed, but sends no reminders. */
  isActive: boolean;
}

export interface RecordDetailView extends RecordView {
  lastManualReminderAt: string | null;
  /** Changes to the expiry date, newest first. */
  history: { id: string; previousExpiryDate: string; newExpiryDate: string; changedAt: string }[];
}

const recordSelect = {
  id: true,
  name: true,
  expiryDate: true,
  notes: true,
  itemType: { select: { name: true } },
  oneTimeReminderDate: true,
  isActive: true,
  recipients: { where: { isActive: true }, select: { email: true }, orderBy: { email: 'asc' } },
} satisfies Prisma.RecordSelect;

const fromDate = (date: Date) => date.toISOString().slice(0, 10);
const toDate = (date: string) => new Date(`${date}T00:00:00Z`);

/** How long to wait between two "Send now" emails for the same record. */
const RESEND_WAIT_MS = 60_000;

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

function toRecordView(record: Prisma.RecordGetPayload<{ select: typeof recordSelect }>): RecordView {
  return {
    id: record.id,
    name: record.name,
    itemType: record.itemType.name,
    expiryDate: fromDate(record.expiryDate),
    notes: record.notes,
    recipients: record.recipients.map(({ email }) => email),
    oneTimeReminderDate: record.oneTimeReminderDate && fromDate(record.oneTimeReminderDate),
    isActive: record.isActive,
  };
}

@Injectable()
export class RecordsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: MailService,
  ) {}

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
      })),
    };
  }

  async create(projectId: string, userId: string, dto: SaveRecordDto): Promise<RecordDetailView> {
    const oneTimeReminderDate = checkOneTimeReminder(dto);
    const { id } = await this.prisma.$transaction(async (tx) =>
      tx.record.create({
        data: {
          projectId,
          itemTypeId: await this.findOrAddItemType(tx, projectId, userId, dto.itemType),
          name: dto.name,
          expiryDate: toDate(dto.expiryDate),
          notes: dto.notes,
          oneTimeReminderDate,
          recipients: { create: dto.recipients.map((email) => ({ email, createdBy: userId, updatedBy: userId })) },
          createdBy: userId,
          updatedBy: userId,
        },
        select: { id: true },
      }),
    );
    return this.get(projectId, id);
  }

  /** Saves the changes and, if the expiry date moved, keeps the previous one as history. */
  async update(projectId: string, userId: string, id: string, dto: SaveRecordDto): Promise<RecordDetailView> {
    await this.prisma.$transaction(async (tx) => {
      // Locked, so two changes at once can't both record the same previous date.
      await tx.$queryRaw`SELECT id FROM records WHERE id = ${id}::uuid AND project_id = ${projectId}::uuid FOR UPDATE`;
      const record = await tx.record.findUnique({
        where: { id, projectId },
        select: { expiryDate: true, oneTimeReminderDate: true },
      });
      if (!record) throw new NotFoundException('Service not found.');

      const expiryDate = toDate(dto.expiryDate);
      const oneTimeReminderDate = checkOneTimeReminder(
        dto,
        record.oneTimeReminderDate ? fromDate(record.oneTimeReminderDate) : undefined,
      );
      await tx.record.update({
        where: { id },
        data: {
          itemTypeId: await this.findOrAddItemType(tx, projectId, userId, dto.itemType),
          name: dto.name,
          expiryDate,
          notes: dto.notes,
          oneTimeReminderDate,
          updatedBy: userId,
        },
      });
      await tx.recordRecipient.deleteMany({ where: { recordId: id, email: { notIn: dto.recipients } } });
      await tx.recordRecipient.createMany({
        data: dto.recipients.map((email) => ({ recordId: id, email, createdBy: userId, updatedBy: userId })),
        skipDuplicates: true,
      });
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
