import { Body, Controller, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Patch, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth } from '@nestjs/swagger';
import { AuthGuard } from '../auth/auth.guard';
import type { AuthenticatedRequest } from '../auth/auth.guard';
import { SuperadminGuard } from '../auth/superadmin.guard';
import { RenewRecordDto } from './dto/renew-record.dto';
import { SaveRecordDto } from './dto/save-record.dto';
import { SetRecordStatusDto } from './dto/set-record-status.dto';
import { RecordsService } from './records.service';

/** A malformed ID can't match anything, so it is reported as not found. */
const Id = (name: string) => Param(name, new ParseUUIDPipe({ errorHttpStatusCode: HttpStatus.NOT_FOUND }));

/** Lets the superadmin manage the records of any project. Project users have their own routes, in RecordsController. */
@Controller('projects/:projectId')
@ApiBearerAuth()
@UseGuards(AuthGuard, SuperadminGuard)
export class ProjectRecordsController {
  constructor(private readonly records: RecordsService) {}

  @Get('item-types')
  async listItemTypes(@Id('projectId') projectId: string) {
    await this.records.findProject(projectId);
    return this.records.listItemTypes(projectId);
  }

  @Get('records')
  async list(@Id('projectId') projectId: string) {
    await this.records.findProject(projectId);
    return this.records.list(projectId);
  }

  @Post('records')
  async create(@Id('projectId') projectId: string, @Req() { user }: AuthenticatedRequest, @Body() dto: SaveRecordDto) {
    await this.records.findProject(projectId);
    return this.records.create(projectId, user.id, dto);
  }

  @Get('records/:id')
  get(@Id('projectId') projectId: string, @Id('id') id: string) {
    return this.records.get(projectId, id);
  }

  @Patch('records/:id')
  update(
    @Id('projectId') projectId: string,
    @Id('id') id: string,
    @Req() { user }: AuthenticatedRequest,
    @Body() dto: SaveRecordDto,
  ) {
    return this.records.update(projectId, user.id, id, dto);
  }

  /** Makes the record active or inactive. An inactive record sends no reminders. */
  @Patch('records/:id/status')
  setStatus(
    @Id('projectId') projectId: string,
    @Id('id') id: string,
    @Req() { user }: AuthenticatedRequest,
    @Body() dto: SetRecordStatusDto,
  ) {
    return this.records.setStatus(projectId, user.id, id, dto.isActive);
  }

  /** Moves the expiry date forward, and keeps the previous one with what was paid. */
  @Post('records/:id/renew')
  @HttpCode(HttpStatus.OK)
  renew(
    @Id('projectId') projectId: string,
    @Id('id') id: string,
    @Req() { user }: AuthenticatedRequest,
    @Body() dto: RenewRecordDto,
  ) {
    return this.records.renew(projectId, user.id, id, dto);
  }

  /** Emails a reminder to the record's recipients straight away. */
  @Post('records/:id/send-reminder')
  @HttpCode(HttpStatus.OK)
  async sendReminder(@Id('projectId') projectId: string, @Id('id') id: string) {
    return this.records.sendReminder(await this.records.findProject(projectId), id);
  }
}
