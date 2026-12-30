import { ApiProperty } from '@nestjs/swagger';
import { IsString, Length } from 'class-validator';

export class ChangePasswordDto {
  @ApiProperty({ example: 'a-long-password', format: 'password', maxLength: 128 })
  @IsString()
  @Length(1, 128, { message: 'Enter your current password.' })
  currentPassword: string;

  @ApiProperty({ example: 'another-long-password', format: 'password', minLength: 8, maxLength: 128 })
  @IsString()
  @Length(8, 128, { message: 'New password must be between 8 and 128 characters.' })
  newPassword: string;
}
