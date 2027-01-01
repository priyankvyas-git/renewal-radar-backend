import { ApiProperty } from '@nestjs/swagger';
import { IsEmail, MaxLength } from 'class-validator';
import { IsNewPassword } from '../password-rules';
import { IsItemName, IsPersonName } from './name-rules';
import { NormalizeEmail } from './transforms';

export class SignupDto {
  @ApiProperty({ example: 'Acme Website', minLength: 2, maxLength: 80 })
  @IsItemName('Project name', 80)
  projectName: string;

  @ApiProperty({ example: 'Asha Patel', minLength: 2, maxLength: 80 })
  @IsPersonName()
  name: string;

  @ApiProperty({ example: 'asha@example.com', format: 'email' })
  @NormalizeEmail()
  @IsEmail({}, { message: 'Enter a valid email address.' })
  @MaxLength(100, { message: 'Email must be 100 characters or fewer.' })
  email: string;

  @ApiProperty({ example: 'A-long-passw0rd', format: 'password', minLength: 8, maxLength: 64 })
  @IsNewPassword('Password')
  password: string;
}
