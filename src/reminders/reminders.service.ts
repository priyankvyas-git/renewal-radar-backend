import { Injectable } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import type { Prisma } from '../generated/prisma/client';
import { UpdateReminderSettingsDto } from './dto/update-reminder-settings.dto';

export interface ReminderSettingsView {
  /** Largest first, such as 15, 7, 1. A reminder is also always due on the expiry day itself. */
  daysBefore: number[];
  remindAfterExpiry: boolean;
}

/** What to load for a project's reminder settings. */
export const reminderSettingsSelect = {
  remindAfterExpiry: true,
  reminderDays: { where: { isActive: true }, select: { daysBefore: true }, orderBy: { daysBefore: 'desc' } },
} satisfies Prisma.ProjectSelect;

export function toReminderSettingsView(
  project: Prisma.ProjectGetPayload<{ select: typeof reminderSettingsSelect }>,
): ReminderSettingsView {
  return {
    daysBefore: project.reminderDays.map((day) => day.daysBefore),
    remindAfterExpiry: project.remindAfterExpiry,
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
      await tx.project.update({ where: { id: projectId }, data: { remindAfterExpiry: dto.remindAfterExpiry } });
      await tx.reminderDay.deleteMany({ where: { projectId } });
      await tx.reminderDay.createMany({
        data: [...new Set(dto.daysBefore)].map((daysBefore) => ({
          projectId, daysBefore, createdBy: userId, updatedBy: userId,
        })),
      });
    });
    return this.get(projectId);
  }
}
