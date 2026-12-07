
import { IsOptional, IsString, MaxLength } from 'class-validator';

export class ApproveStepDto {
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  comments?: string;
}
