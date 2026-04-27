import { IsNotEmpty, IsString } from 'class-validator';

export class CreateAssetLocationDto {
  @IsString()
  @IsNotEmpty()
  name: string;
}
