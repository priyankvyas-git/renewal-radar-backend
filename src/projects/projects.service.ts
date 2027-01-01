import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { AuthService } from '../auth/auth.service';
import { SignupDto } from '../auth/dto/signup.dto';
import { PrismaService } from '../database/prisma.service';
import { isUniqueViolation } from '../database/unique-violation';
import type { Prisma } from '../generated/prisma/client';
import { findActivity, type ProjectActivityView } from '../records/activity';
import { indiaTime } from '../reminders/india-time';
import { UpdateReminderSettingsDto } from '../reminders/dto/update-reminder-settings.dto';
import {
  RemindersService,
  reminderSettingsSelect,
  toReminderSettingsView,
  type ReminderSettingsView,
} from '../reminders/reminders.service';
import { claimProjectName } from './claim-project-name';
import { UpdateProjectUserDto } from './dto/update-project-user.dto';
import { UpdateProjectDto } from './dto/update-project.dto';

export interface ProjectView {
  id: string;
  name: string;
  createdAt: string;
  users: { id: string; name: string; email: string }[];
  reminderSettings: ReminderSettingsView;
}

export interface OverviewView {
  projects: number;
  users: number;
  records: number;
  /** Inactive records are not counted as expired or expiring. */
  expired: number;
  expiringSoon: number;
  /** Reminder emails from the last 7 days that have not been delivered. */
  failedReminders: number;
  /** Active records expiring from today, by month such as "2027-03". Six months from this one; empty months are left out. */
  expiryMonths: { month: string; count: number }[];
  /** Expired and expiring records, soonest first. Only the first few. */
  attention: {
    id: string;
    name: string;
    itemType: string;
    expiryDate: string;
    projectId: string;
    projectName: string;
  }[];
  activity: ProjectActivityView[];
}

/** The web app shows the same number in its text. */
const SOON_DAYS = 30;
const ATTENTION_LIMIT = 6;
const CHART_MONTHS = 6;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Loads a project with its reminder settings and its accounts, oldest first. Leaves out the password hashes. */
const projectSelect = {
  id: true,
  name: true,
  createdAt: true,
  users: { select: { id: true, name: true, email: true }, orderBy: { createdAt: 'asc' } },
  ...reminderSettingsSelect,
} satisfies Prisma.ProjectSelect;

function toProjectView(project: Prisma.ProjectGetPayload<{ select: typeof projectSelect }>): ProjectView {
  return {
    id: project.id,
    name: project.name,
    createdAt: project.createdAt.toISOString(),
    users: project.users,
    reminderSettings: toReminderSettingsView(project),
  };
}

@Injectable()
export class ProjectsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auth: AuthService,
    private readonly reminders: RemindersService,
  ) {}

  /** Same result as a self-registration, but without logging anyone in. */
  async create(dto: SignupDto): Promise<ProjectView> {
    const id = await this.auth.createProjectAccount(dto, async (_tx, user) => user.project!.id);
    return this.get(id);
  }

  /** Every project, newest first. */
  async list(): Promise<ProjectView[]> {
    const projects = await this.prisma.project.findMany({
      select: projectSelect,
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
    });
    return projects.map(toProjectView);
  }

  async overview(): Promise<OverviewView> {
    const now = new Date();
    const today = new Date(`${indiaTime(now).date}T00:00:00Z`);
    const soon = new Date(today.getTime() + SOON_DAYS * DAY_MS);
    const chartEnd = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + CHART_MONTHS, 1));
    const [projects, users, records, expired, expiringSoon, failedReminders, expiryMonths, attention, activity] = await Promise.all([
      this.prisma.project.count(),
      this.prisma.user.count({ where: { projectId: { not: null } } }),
      this.prisma.record.count(),
      this.prisma.record.count({ where: { isActive: true, expiryDate: { lt: today } } }),
      this.prisma.record.count({ where: { isActive: true, expiryDate: { gte: today, lte: soon } } }),
      this.prisma.reminderLog.count({
        where: { status: 'failed', updatedAt: { gte: new Date(now.getTime() - 7 * DAY_MS) } },
      }),
      this.prisma.$queryRaw<OverviewView['expiryMonths']>`
        SELECT to_char(expiry_date, 'YYYY-MM') AS month, count(*)::int AS count
        FROM records
        WHERE is_active AND expiry_date >= ${today.toISOString()}::date AND expiry_date < ${chartEnd.toISOString()}::date
        GROUP BY 1 ORDER BY 1`,
      this.prisma.record.findMany({
        where: { isActive: true, expiryDate: { lte: soon } },
        select: {
          id: true,
          name: true,
          expiryDate: true,
          itemType: { select: { name: true } },
          project: { select: { id: true, name: true } },
        },
        orderBy: [{ expiryDate: 'asc' }, { name: 'asc' }, { id: 'asc' }],
        take: ATTENTION_LIMIT,
      }),
      findActivity(this.prisma, null),
    ]);
    return {
      projects,
      users,
      records,
      expired,
      expiringSoon,
      failedReminders,
      expiryMonths,
      attention: attention.map(({ id, name, expiryDate, itemType, project }) => ({
        id,
        name,
        itemType: itemType.name,
        expiryDate: expiryDate.toISOString().slice(0, 10),
        projectId: project.id,
        projectName: project.name,
      })),
      activity,
    };
  }

  async get(id: string): Promise<ProjectView> {
    const project = await this.prisma.project.findUnique({ where: { id }, select: projectSelect });
    if (!project) throw new NotFoundException('Project not found.');
    return toProjectView(project);
  }

  async update(id: string, { name }: UpdateProjectDto): Promise<ProjectView> {
    await this.prisma.$transaction(async (tx) => {
      await claimProjectName(tx, name, id);
      await tx.project.updateMany({ where: { id }, data: { name } });
    });
    return this.get(id);
  }

  async updateReminderSettings(id: string, adminId: string, dto: UpdateReminderSettingsDto): Promise<ProjectView> {
    await this.get(id);
    await this.reminders.update(id, adminId, dto);
    return this.get(id);
  }

  /** The user must belong to the given project, so the superadmin's own account can't be changed here. */
  async updateUser(projectId: string, userId: string, { name, email }: UpdateProjectUserDto): Promise<ProjectView> {
    try {
      const { count } = await this.prisma.user.updateMany({ where: { id: userId, projectId }, data: { name, email } });
      if (!count) throw new NotFoundException('Account not found in this project.');
    } catch (error) {
      if (isUniqueViolation(error)) throw new ConflictException('An account with this email already exists.');
      throw error;
    }
    return this.get(projectId);
  }
}
