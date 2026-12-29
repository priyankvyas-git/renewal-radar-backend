import { ApiProperty } from '@nestjs/swagger';
import { IsString, Length } from 'class-validator';
import { Trim } from '../../auth/dto/transforms';

export class UpdateProjectDto {
  @ApiProperty({ example: 'Acme Website', minLength: 2, maxLength: 120 })
  @Trim()
  @IsString()
  @Length(2, 120, { message: 'Project name must be between 2 and 120 characters.' })
  name: string;
}
