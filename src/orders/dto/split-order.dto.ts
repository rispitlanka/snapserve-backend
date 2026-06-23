import { ApiProperty } from '@nestjs/swagger';
import { ArrayMinSize, IsArray, IsOptional, IsString } from 'class-validator';

export class SplitOrderDto {
  @ApiProperty({
    type: [String],
    description: 'Line ids to move into new split bill',
  })
  @IsArray()
  @ArrayMinSize(1)
  @IsString({ each: true })
  orderLineIds!: string[];

  @ApiProperty({
    required: false,
    description: 'Optional destination table id for split bill',
  })
  @IsOptional()
  @IsString()
  tableId?: string;
}
