import { Injectable } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import type { Prisma } from '../generated/prisma/client';
import { UpdateReminderSettingsDto } from './dto/update-reminder-settings.dto';
import { fromTime, toTime } from './reminder-time';

/** What a new record starts with. Each record then has its own. */
export interface ReminderSettingsView {
  /** No longer used, not even for new records. */
  daysBefore: number[];
  remindAfterExpiry: boolean;
  /** India time, such as "09:30". The expiry-day reminder is always sent at 00:00 instead. */
  reminderTime: string;
}

/** What to load for a project's reminder settings. */
export const reminderSettingsSelect = {
  remindAfterExpiry: true,
  reminderTime: true,
  reminderDays: { where: { isActive: true }, select: { daysBefore: true }, orderBy: { daysBefore: 'desc' } },
} satisfies Prisma.ProjectSelect;

export function toReminderSettingsView(
  project: Prisma.ProjectGetPayload<{ select: typeof reminderSettingsSelect }>,
): ReminderSettingsView {
  return {
    daysBefore: project.reminderDays.map((day) => day.daysBefore),
    remindAfterExpiry: project.remindAfterExpiry,
    reminderTime: fromTime(project.reminderTime),
  };
}

@Injectable()
export class RemindersService {
  constructor(private readonly prisma: PrismaService) {}

  async get(projectId: string): Promise<ReminderSettingsView> {
    const project = await this.prisma.project.findUniqueOrThrow({
      where: { id: projectId },
      select: reminderSettingsSelect,
    });
    return toReminderSettingsView(project);
  }

  async update(projectId: string, userId: string, dto: UpdateReminderSettingsDto): Promise<ReminderSettingsView> {
    await this.prisma.$transaction(async (tx) => {
      // Updating the project first also locks it, so two changes at once can't mix their days.
      await tx.project.update({
        where: { id: projectId },
        data: {
          remindAfterExpiry: dto.remindAfterExpiry,
          reminderTime: toTime(dto.reminderTime),
        },
      });
      if (dto.daysBefore) {
        await tx.reminderDay.deleteMany({ where: { projectId } });
        await tx.reminderDay.createMany({
          data: dto.daysBefore.map((daysBefore) => ({ projectId, daysBefore, createdBy: userId, updatedBy: userId })),
        });
      }
    });
    return this.get(projectId);
  }
}
