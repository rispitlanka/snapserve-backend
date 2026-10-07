import { ApiProperty } from '@nestjs/swagger';
import { DefaultBillPrintType } from '@prisma/client';
import { IsEnum } from 'class-validator';

export class UpdatePosSettingsDto {
  @ApiProperty({
    enum: DefaultBillPrintType,
    description:
      'Default bill print behavior after payment: HARDCOPY, SOFTCOPY, or ASK_EVERY_TIME',
    example: DefaultBillPrintType.HARDCOPY,
  })
  @IsEnum(DefaultBillPrintType)
  defaultBillPrintType!: DefaultBillPrintType;
}
