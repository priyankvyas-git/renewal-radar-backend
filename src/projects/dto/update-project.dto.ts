import { ApiProperty } from '@nestjs/swagger';
import { IsItemName } from '../../auth/dto/name-rules';

export class UpdateProjectDto {
  @ApiProperty({ example: 'Acme Website', minLength: 2, maxLength: 80 })
  @IsItemName('Project name', 80)
  name: string;
}
