import {
  IsEnum,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  IsDateString,
} from 'class-validator';

export enum RevisionType {
  MINOR = 'MINOR',
  MAJOR = 'MAJOR',
}

export class UploadRevisionDto {
  @IsEnum(RevisionType)
  revisionType!: RevisionType;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(1000)
  changeNotes?: string;

  @IsDateString()
  @IsNotEmpty()
  documentDate!: string;

  @IsOptional()
  @IsDateString()
  expiredAt?: string;
}
