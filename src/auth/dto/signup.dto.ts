import { ApiProperty } from '@nestjs/swagger';
import { IsEmail, IsString, Length, MaxLength } from 'class-validator';
import { NormalizeEmail, Trim } from './transforms';

export class SignupDto {
  @ApiProperty({ example: 'Acme Website', minLength: 2, maxLength: 120 })
  @Trim()
  @IsString()
  @Length(2, 120, { message: 'Project name must be between 2 and 120 characters.' })
  projectName: string;

  @ApiProperty({ example: 'Asha Patel', minLength: 2, maxLength: 120 })
  @Trim()
  @IsString()
  @Length(2, 120, { message: 'Name must be between 2 and 120 characters.' })
  name: string;

  @ApiProperty({ example: 'asha@example.com', format: 'email' })
  @NormalizeEmail()
  @IsEmail({}, { message: 'Enter a valid email address.' })
  @MaxLength(254)
  email: string;

  @ApiProperty({ example: 'a-long-password', format: 'password', minLength: 8, maxLength: 128 })
  @IsString()
  @Length(8, 128, { message: 'Password must be between 8 and 128 characters.' })
  password: string;
}
