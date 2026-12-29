import { ApiProperty } from '@nestjs/swagger';
import { IsEmail, IsString, Length, MaxLength } from 'class-validator';
import { NormalizeEmail, Trim } from '../../auth/dto/transforms';

export class UpdateProjectUserDto {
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
}
