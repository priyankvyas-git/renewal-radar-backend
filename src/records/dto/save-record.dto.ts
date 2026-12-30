import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsEmail, IsOptional, IsString, Length, MaxLength, ValidateBy } from 'class-validator';
import { Trim } from '../../auth/dto/transforms';

/** A real calendar date from 2000 to 2099, which catches typing mistakes such as the year 0226. */
function isCalendarDate(value: unknown): boolean {
  if (typeof value !== 'string' || !/^20\d\d-\d\d-\d\d$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  // An impossible date such as 30 February is either invalid or rolls over to another day.
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
}

const IsCalendarDate = (message: string) =>
  ValidateBy({ name: 'isCalendarDate', validator: { validate: isCalendarDate, defaultMessage: () => message } });

/** Used both to add a record and to change one. */
export class SaveRecordDto {
  @ApiProperty({ example: 'example.com', minLength: 2, maxLength: 200 })
  @Trim()
  @IsString()
  @Length(2, 200, { message: 'Name must be between 2 and 200 characters.' })
  name: string;

  @ApiProperty({
    example: 'Domain',
    minLength: 2,
    maxLength: 80,
    description: 'The name of a type. A name the project does not have yet is added to its types.',
  })
  @Trim()
  @IsString()
  @Length(2, 80, { message: 'Type must be between 2 and 80 characters.' })
  itemType: string;

  @ApiProperty({ example: '2027-03-31', format: 'date' })
  @IsCalendarDate('Enter a valid expiry date between 2000 and 2099.')
  expiryDate: string;

  @ApiProperty({ required: false, nullable: true, type: String, maxLength: 2000, description: 'Empty clears the notes.' })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() || null : value))
  @IsOptional()
  @IsString()
  @MaxLength(2000, { message: 'Notes must be 2000 characters or fewer.' })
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
  @MaxLength(254, { each: true })
  recipients: string[];

  @ApiProperty({
    required: false,
    nullable: true,
    type: String,
    format: 'date',
    example: '2027-02-10',
    description: 'An extra reminder, sent once on this date. Must be before the expiry date. Empty clears it.',
  })
  @Transform(({ value }) => (value === '' ? null : value))
  @IsOptional()
  @IsCalendarDate('Enter a valid date for the other reminder.')
  oneTimeReminderDate?: string | null;
}
