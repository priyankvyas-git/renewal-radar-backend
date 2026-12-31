import { ApiProperty } from '@nestjs/swagger';
import { IsBoolean, Matches, ValidateIf } from 'class-validator';
import { IsReminderDays } from './reminder-days';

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
  @Matches(/^(([01]\d|2[0-2]):[0-5]\d|23:00)$/, { message: 'Choose a reminder time from 12:00 am to 11:00 pm.' })
  reminderTime: string;
}
