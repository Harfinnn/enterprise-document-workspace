import {
  ArrayNotEmpty,
  IsArray,
  IsOptional,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import {
  SignatureQrPlacementDto,
  SignatureSignerPlacementDto,
} from './signature-placement.dto.js';

export class SaveSignaturePlacementsDto {
  @IsArray()
  @ArrayNotEmpty()
  @ValidateNested({ each: true })
  @Type(() => SignatureSignerPlacementDto)
  signerPlacements!: SignatureSignerPlacementDto[];

  // Optional compatibility payload for the legacy PDF document-verification QR.
  // DOCX signer QR identity and placement are handled by the Working Copy flow.
  @IsOptional()
  @ValidateNested()
  @Type(() => SignatureQrPlacementDto)
  qrPlacement?: SignatureQrPlacementDto;
}
