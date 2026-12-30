import { ApiProperty } from '@nestjs/swagger';
import { IsBoolean } from 'class-validator';

export class SetRecordStatusDto {
  @ApiProperty({ description: 'False stops all reminders for the record until it is made active again.' })
  @IsBoolean()
  isActive: boolean;
}
