import { ApiProperty } from '@nestjs/swagger';
import { IsDateString, IsString, MaxLength, MinLength } from 'class-validator';

export class CreateCustomerEventDto {
  @ApiProperty({
    description: 'Name of the event (for example Birthday, Anniversary, Party)',
    example: 'Birthday',
    minLength: 1,
    maxLength: 80,
  })
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  name!: string;

  @ApiProperty({
    description: 'Date of the event (YYYY-MM-DD)',
    example: '2026-09-15',
  })
  @IsDateString()
  eventDate!: string;
}
