import { ApiProperty } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength } from 'class-validator';
import { EmptyToNull, IsCalendarDate, IsRupees } from './fields';

export class RenewRecordDto {
  @ApiProperty({ example: '2028-03-31', format: 'date', description: 'Must be after the current expiry date, and at least 7 days from today.' })
  @IsCalendarDate('Enter a valid new expiry date between 2000 and 2099.')
  expiryDate: string;

  @ApiProperty({
    required: false, nullable: true, type: String, format: 'date', example: '2027-03-31',
    description: 'Empty keeps the current issue date.',
  })
  @EmptyToNull()
  @IsOptional()
  @IsCalendarDate('Enter a valid issue date between 2000 and 2099.')
  issueDate?: string | null;

  @ApiProperty({ required: false, nullable: true, type: Number, example: 2000, description: 'In rupees.' })
  @IsOptional()
  @IsRupees('Amount paid')
  amountPaid?: number | null;

  @ApiProperty({ required: false, nullable: true, type: String, example: 'INV-1024', maxLength: 50 })
  @EmptyToNull()
  @IsOptional()
  @IsString()
  @MaxLength(50, { message: 'Invoice number must be 50 characters or fewer.' })
  invoiceNumber?: string | null;
}
