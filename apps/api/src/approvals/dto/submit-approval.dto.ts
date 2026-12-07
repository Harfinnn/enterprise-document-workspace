
import {
  IsDateString,
  IsEnum,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';

import { RevisionType } from '../../generated/prisma/client.js';

export class SubmitApprovalDto {
  @IsDateString()
  @IsNotEmpty()
  documentDate!: string;

  @IsOptional()
  @IsDateString()
  expiredAt?: string;

  @IsEnum(RevisionType)
  revisionType!: RevisionType;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(1000)
  changeNotes?: string;
}
