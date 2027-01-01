import { ApiProperty } from '@nestjs/swagger';
import { IsString, Length } from 'class-validator';
import { IsNewPassword } from '../password-rules';

export class ChangePasswordDto {
  @ApiProperty({ example: 'a-long-password', format: 'password', maxLength: 128 })
  @IsString()
  @Length(1, 128, { message: 'Enter your current password.' })
  currentPassword: string;

  @ApiProperty({ example: 'An0ther-long-password', format: 'password', minLength: 8, maxLength: 64 })
  @IsNewPassword('New password')
  newPassword: string;
}
