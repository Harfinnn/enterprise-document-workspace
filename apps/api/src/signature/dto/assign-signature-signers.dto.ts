
import {
  ArrayNotEmpty,
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';

import { SignatureSignerPlacementDto } from './signature-placement.dto.js';

export class AssignSignatureSignersDto {
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(10)
  @ArrayUnique()
  @IsUUID('4', { each: true })
  signerUserIds!: string[];

  @IsArray()
  @ArrayNotEmpty()
  @ValidateNested({ each: true })
  @Type(() => SignatureSignerPlacementDto)
  signerPlacements!: SignatureSignerPlacementDto[];

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  reason?: string;
}
