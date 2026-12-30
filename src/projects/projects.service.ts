import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { AuthService } from '../auth/auth.service';
import { SignupDto } from '../auth/dto/signup.dto';
import { PrismaService } from '../database/prisma.service';
import { isUniqueViolation } from '../database/unique-violation';
import type { Prisma } from '../generated/prisma/client';
import { UpdateReminderSettingsDto } from '../reminders/dto/update-reminder-settings.dto';
import {
  RemindersService,
  reminderSettingsSelect,
  toReminderSettingsView,
  type ReminderSettingsView,
} from '../reminders/reminders.service';
import { UpdateProjectUserDto } from './dto/update-project-user.dto';
import { UpdateProjectDto } from './dto/update-project.dto';

export interface ProjectView {
  id: string;
  name: string;
  createdAt: string;
  users: { id: string; name: string; email: string }[];
  reminderSettings: ReminderSettingsView;
}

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

  async get(id: string): Promise<ProjectView> {
    const project = await this.prisma.project.findUnique({ where: { id }, select: projectSelect });
    if (!project) throw new NotFoundException('Project not found.');
    return toProjectView(project);
  }

  async update(id: string, { name }: UpdateProjectDto): Promise<ProjectView> {
    await this.prisma.project.updateMany({ where: { id }, data: { name } });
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
