import { Body, Controller, Get, Patch, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth } from '@nestjs/swagger';
import { AuthGuard } from '../auth/auth.guard';
import { ProjectUserGuard } from '../auth/project-user.guard';
import type { ProjectUserRequest } from '../auth/project-user.guard';
import { UpdateReminderSettingsDto } from './dto/update-reminder-settings.dto';
import { RemindersService } from './reminders.service';

/** The project always comes from the logged-in user, never from the request. */
@Controller('reminder-settings')
@ApiBearerAuth()
@UseGuards(AuthGuard, ProjectUserGuard)
export class RemindersController {
  constructor(private readonly reminders: RemindersService) {}

  @Get()
  get(@Req() { user }: ProjectUserRequest) {
    return this.reminders.get(user.project.id);
  }

  @Patch()
  update(@Req() { user }: ProjectUserRequest, @Body() dto: UpdateReminderSettingsDto) {
    return this.reminders.update(user.project.id, user.id, dto);
  }
}
