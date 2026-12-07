
import {
  IsInt,
  IsNotEmpty,
  IsString,
  MaxLength,
  Min,
} from 'class-validator';

export class RollbackStepDto {
  @IsInt()
  @Min(1)
  targetStepOrder!: number;

  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  comments!: string;
}
