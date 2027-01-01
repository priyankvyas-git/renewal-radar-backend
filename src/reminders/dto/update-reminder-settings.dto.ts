import { ApiProperty } from '@nestjs/swagger';
import { IsBoolean, ValidateIf } from 'class-validator';
import { IsReminderDays } from './reminder-days';
import { IsReminderTime } from './reminder-time';

/** What a new record starts with. Records that already exist keep their own. */
export class UpdateReminderSettingsDto {
  @ApiProperty({
    required: false, example: [15, 7, 1], type: [Number],
    description: 'No longer used, because each record has its own days. If left out, they stay as they are.',
  })
  @ValidateIf((_, value) => value !== undefined)
  @IsReminderDays()
  daysBefore?: number[];

  @ApiProperty({ description: 'Whether to send a reminder every day after expiry.' })
  @IsBoolean()
  remindAfterExpiry: boolean;

  @ApiProperty({
    example: '10:00',
    description: 'India time, from 00:00 to 23:00. The expiry-day reminder is always sent at 00:00 instead.',
  })
  @IsReminderTime()
  reminderTime: string;
}
