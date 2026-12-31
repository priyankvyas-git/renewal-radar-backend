import { ApiProperty } from '@nestjs/swagger';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsInt, Matches, Max, Min } from 'class-validator';

const DAYS_MESSAGE = 'Reminder days must be whole numbers from 1 to 365.';

export class UpdateReminderSettingsDto {
  @ApiProperty({ example: [15, 7, 1], type: [Number], description: 'Days before expiry.' })
  @IsArray()
  @ArrayMinSize(1, { message: 'Enter at least one reminder day.' })
  @ArrayMaxSize(10, { message: 'Enter 10 reminder days or fewer.' })
  @IsInt({ each: true, message: DAYS_MESSAGE })
  @Min(1, { each: true, message: DAYS_MESSAGE })
  @Max(365, { each: true, message: DAYS_MESSAGE })
  daysBefore: number[];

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
