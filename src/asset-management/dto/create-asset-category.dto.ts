import { IsNotEmpty, IsString } from 'class-validator';

export class CreateAssetCategoryDto {
  @IsString()
  @IsNotEmpty()
  name: string;
}
