import { Body, Controller, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Patch, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth } from '@nestjs/swagger';
import { AuthGuard } from '../auth/auth.guard';
import { ProjectUserGuard } from '../auth/project-user.guard';
import type { ProjectUserRequest } from '../auth/project-user.guard';
import { RenewRecordDto } from './dto/renew-record.dto';
import { SaveRecordDto } from './dto/save-record.dto';
import { SetRecordStatusDto } from './dto/set-record-status.dto';
import { RecordsService } from './records.service';

/** A malformed ID can't match anything, so it is reported as not found. */
const Id = () => Param('id', new ParseUUIDPipe({ errorHttpStatusCode: HttpStatus.NOT_FOUND }));

/** The project always comes from the logged-in user, never from the request. */
@Controller()
@ApiBearerAuth()
@UseGuards(AuthGuard, ProjectUserGuard)
export class RecordsController {
  constructor(private readonly records: RecordsService) {}

  @Get('item-types')
  listItemTypes(@Req() { user }: ProjectUserRequest) {
    return this.records.listItemTypes(user.project.id);
  }

  /** The latest things that happened to the project's records, newest first. */
  @Get('activity')
  activity(@Req() { user }: ProjectUserRequest) {
    return this.records.activity(user.project.id);
  }

  @Get('records')
  list(@Req() { user }: ProjectUserRequest) {
    return this.records.list(user.project.id);
  }

  @Post('records')
  create(@Req() { user }: ProjectUserRequest, @Body() dto: SaveRecordDto) {
    return this.records.create(user.project.id, user.id, dto);
  }

  @Get('records/:id')
  get(@Req() { user }: ProjectUserRequest, @Id() id: string) {
    return this.records.get(user.project.id, id);
  }

  @Patch('records/:id')
  update(@Req() { user }: ProjectUserRequest, @Id() id: string, @Body() dto: SaveRecordDto) {
    return this.records.update(user.project.id, user.id, id, dto);
  }

  /** Makes the record active or inactive. An inactive record sends no reminders. */
  @Patch('records/:id/status')
  setStatus(@Req() { user }: ProjectUserRequest, @Id() id: string, @Body() dto: SetRecordStatusDto) {
    return this.records.setStatus(user.project.id, user.id, id, dto.isActive);
  }

  /** Moves the expiry date forward, and keeps the previous one with what was paid. */
  @Post('records/:id/renew')
  @HttpCode(HttpStatus.OK)
  renew(@Req() { user }: ProjectUserRequest, @Id() id: string, @Body() dto: RenewRecordDto) {
    return this.records.renew(user.project.id, user.id, id, dto);
  }

  /** Emails a reminder to the record's recipients straight away. */
  @Post('records/:id/send-reminder')
  @HttpCode(HttpStatus.OK)
  sendReminder(@Req() { user }: ProjectUserRequest, @Id() id: string) {
    return this.records.sendReminder(user.project, id);
  }
}
