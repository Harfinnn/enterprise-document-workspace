
import {
  IsNotEmpty,
  IsString,
  MaxLength,
} from 'class-validator';

export class RejectStepDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  comments!: string;
}
