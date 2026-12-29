import { ApiProperty } from '@nestjs/swagger';
import { IsEmail, IsString, Length } from 'class-validator';
import { NormalizeEmail } from './transforms';

export class LoginDto {
  @ApiProperty({ example: 'asha@example.com', format: 'email' })
  @NormalizeEmail()
  @IsEmail({}, { message: 'Enter a valid email address.' })
  email: string;

  @ApiProperty({ example: 'a-long-password', format: 'password', maxLength: 128 })
  @IsString()
  @Length(1, 128, { message: 'Enter your password.' })
  password: string;
}
