
import {
  IsNotEmpty,
  IsString,
  MaxLength,
} from 'class-validator';

export class ReturnStepDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  comments!: string;
}
