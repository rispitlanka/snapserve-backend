import { IsNotEmpty, IsOptional, IsString } from 'class-validator';

export class UpdateAssetItemDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  name?: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  categoryId?: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  locationId?: string;
}
