import { ApiProperty } from '@nestjs/swagger';
import { IsEmail, MaxLength } from 'class-validator';
import { IsPersonName } from '../../auth/dto/name-rules';
import { NormalizeEmail } from '../../auth/dto/transforms';

export class UpdateProjectUserDto {
  @ApiProperty({ example: 'Asha Patel', minLength: 2, maxLength: 80 })
  @IsPersonName()
  name: string;

  @ApiProperty({ example: 'asha@example.com', format: 'email' })
  @NormalizeEmail()
  @IsEmail({}, { message: 'Enter a valid email address.' })
  @MaxLength(100, { message: 'Email must be 100 characters or fewer.' })
  email: string;
}
