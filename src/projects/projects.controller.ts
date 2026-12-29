import { Body, Controller, Get, HttpStatus, Param, ParseUUIDPipe, Patch, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth } from '@nestjs/swagger';
import { AuthGuard } from '../auth/auth.guard';
import { SignupDto } from '../auth/dto/signup.dto';
import { SuperadminGuard } from '../auth/superadmin.guard';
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

  @Patch(':id/users/:userId')
  updateUser(@Id('id') id: string, @Id('userId') userId: string, @Body() dto: UpdateProjectUserDto) {
    return this.projects.updateUser(id, userId, dto);
  }
}
