
import { Type } from 'class-transformer';
import {
  IsDefined,
  IsInt,
  Min,
} from 'class-validator';

export class LockSigningWorkingCopyDto {
  @IsDefined()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  expectedRevision: number;
}
