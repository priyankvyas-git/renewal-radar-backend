import { Body, Controller, Get, HttpStatus, Param, ParseUUIDPipe, Patch, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth } from '@nestjs/swagger';
import { AuthGuard } from '../auth/auth.guard';
import type { AuthenticatedRequest } from '../auth/auth.guard';
import { SignupDto } from '../auth/dto/signup.dto';
import { SuperadminGuard } from '../auth/superadmin.guard';
import { UpdateReminderSettingsDto } from '../reminders/dto/update-reminder-settings.dto';
import { UpdateProjectUserDto } from './dto/update-project-user.dto';
import { UpdateProjectDto } from './dto/update-project.dto';
import { ProjectsService } from './projects.service';

/** A malformed ID can't match anything, so it is reported as not found. */
const Id = (name: string) => Param(name, new ParseUUIDPipe({ errorHttpStatusCode: HttpStatus.NOT_FOUND }));

@Controller('projects')
@ApiBearerAuth()
@UseGuards(AuthGuard, SuperadminGuard)
export class ProjectsController {
  constructor(private readonly projects: ProjectsService) {}

  @Get()
  list() {
    return this.projects.list();
  }

  /** Totals and the latest updates across every project. Must stay above `:id`, which would match it too. */
  @Get('overview')
  overview() {
    return this.projects.overview();
  }

  @Post()
  create(@Body() dto: SignupDto) {
    return this.projects.create(dto);
  }

  @Get(':id')
  get(@Id('id') id: string) {
    return this.projects.get(id);
  }

  @Patch(':id')
  update(@Id('id') id: string, @Body() dto: UpdateProjectDto) {
    return this.projects.update(id, dto);
  }

  @Patch(':id/reminder-settings')
  updateReminderSettings(
    @Id('id') id: string,
    @Req() { user }: AuthenticatedRequest,
    @Body() dto: UpdateReminderSettingsDto,
  ) {
    return this.projects.updateReminderSettings(id, user.id, dto);
  }

  @Patch(':id/users/:userId')
  updateUser(@Id('id') id: string, @Id('userId') userId: string, @Body() dto: UpdateProjectUserDto) {
    return this.projects.updateUser(id, userId, dto);
  }
}
