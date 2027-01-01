import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsEmail, IsOptional, IsString, IsUrl, MaxLength,
  ValidateIf,
} from 'class-validator';
import { IsItemName } from '../../auth/dto/name-rules';
import { NormalizeEmail } from '../../auth/dto/transforms';
import { IsReminderDays } from '../../reminders/dto/reminder-days';
import { IsReminderTime } from '../../reminders/dto/reminder-time';
import { EmptyToNull, IsCalendarDate, IsRupees } from './fields';

/** Used both to add a record and to change one. */
export class SaveRecordDto {
  @ApiProperty({ example: 'example.com', minLength: 2, maxLength: 100 })
  @IsItemName('Name', 100)
  name: string;

  @ApiProperty({
    example: 'Domain',
    minLength: 2,
    maxLength: 50,
    description: 'The name of a type. A name the project does not have yet is added to its types.',
  })
  @IsItemName('Type', 50)
  itemType: string;

  @ApiProperty({ example: '2027-03-31', format: 'date', description: 'At least 7 days from today, unless a change leaves it as it is.' })
  @IsCalendarDate('Enter a valid expiry date between 2000 and 2099.')
  expiryDate: string;

  @ApiProperty({ required: false, nullable: true, type: String, maxLength: 500, description: 'Empty clears the notes.' })
  @EmptyToNull()
  @IsOptional()
  @IsString()
  @MaxLength(500, { message: 'Notes must be 500 characters or fewer.' })
  notes?: string | null;

  @ApiProperty({ example: ['asha@example.com'], type: [String], description: 'Who receives the reminders.' })
  @Transform(({ value }) =>
    Array.isArray(value)
      ? [...new Set(value.map((email) => (typeof email === 'string' ? email.trim().toLowerCase() : email)))]
      : value,
  )
  @IsArray()
  @ArrayMinSize(1, { message: 'Enter at least one reminder email.' })
  @ArrayMaxSize(10, { message: 'Enter 10 reminder emails or fewer.' })
  @IsEmail({}, { each: true, message: 'Enter valid reminder emails, separated by commas.' })
  @MaxLength(100, { each: true, message: 'Each reminder email must be 100 characters or fewer.' })
  recipients: string[];

  @ApiProperty({
    required: false, example: [15, 7, 1], type: [Number],
    description: 'Days before expiry to send reminders. A new record without them is a draft. If left out of a change, they stay as they are.',
  })
  // Unlike IsOptional, this refuses null.
  @ValidateIf((_, value) => value !== undefined)
  @IsReminderDays()
  daysBefore?: number[];

  @ApiProperty({
    required: false, example: '10:00',
    description: 'India time, from 00:00 to 23:00. The expiry-day reminder is always sent at 00:00 instead. If left out, a new record starts with its project’s, and a change leaves it as it is.',
  })
  @ValidateIf((_, value) => value !== undefined)
  @IsReminderTime()
  reminderTime?: string;

  @ApiProperty({
    required: false,
    description: 'Whether to send a reminder every day after expiry. If left out, it works as for the reminder time.',
  })
  @ValidateIf((_, value) => value !== undefined)
  @IsBoolean()
  remindAfterExpiry?: boolean;

  @ApiProperty({
    required: false,
    nullable: true,
    type: String,
    format: 'date',
    example: '2027-02-10',
    description: 'An extra reminder, sent once on this date. Must be before the expiry date. Empty clears it.',
  })
  @EmptyToNull()
  @IsOptional()
  @IsCalendarDate('Enter a valid date for the other reminder.')
  oneTimeReminderDate?: string | null;

  @ApiProperty({ required: false, nullable: true, type: String, example: "Let's Encrypt", maxLength: 80 })
  @EmptyToNull()
  @IsOptional()
  @IsString()
  @MaxLength(80, { message: 'Provider must be 80 characters or fewer.' })
  provider?: string | null;

  @ApiProperty({
    required: false, nullable: true, type: String, format: 'date', example: '2026-03-31',
    description: 'Must not be after the expiry date.',
  })
  @EmptyToNull()
  @IsOptional()
  @IsCalendarDate('Enter a valid issue date between 2000 and 2099.')
  issueDate?: string | null;

  @ApiProperty({
    required: false, nullable: true, type: String, example: 'asha@example.com',
    description: 'The person in charge. Must be one of the recipients.',
  })
  @NormalizeEmail()
  @EmptyToNull()
  @IsOptional()
  @IsEmail({}, { message: 'Choose the responsible person from the reminder emails.' })
  responsibleEmail?: string | null;

  @ApiProperty({ required: false, nullable: true, type: Number, example: 2000, description: 'Expected cost in rupees.' })
  @IsOptional()
  @IsRupees('Renewal cost')
  renewalCost?: number | null;

  @ApiProperty({ required: false, description: 'Whether the provider renews it by itself. Reminders are still sent.' })
  @IsOptional()
  @IsBoolean()
  autoRenew?: boolean;

  @ApiProperty({ required: false, nullable: true, type: String, example: 'https://example.com/renew', maxLength: 500 })
  @EmptyToNull()
  @IsOptional()
  @IsUrl({ protocols: ['http', 'https'], require_protocol: true }, {
    message: 'Enter a full renewal link, starting with https://.',
  })
  @MaxLength(500, { message: 'Renewal link must be 500 characters or fewer.' })
  renewalUrl?: string | null;
}
