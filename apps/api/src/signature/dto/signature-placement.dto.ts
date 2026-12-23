
import {
  IsEnum,
  IsInt,
  IsNumber,
  IsObject,
  IsOptional,
  IsUUID,
  Matches,
  Min,
  IsIn,
  ValidateIf,
} from 'class-validator';

export enum SignaturePlacementModeDto {
  OVERLAY = 'OVERLAY',
  APPENDIX = 'APPENDIX',
}

export enum SignatureQrPlacementModeDto {
  MANUAL = 'MANUAL',
}

export class SignatureSignerPlacementDto {
  @IsUUID('4')
  signerUserId!: string;

  @IsEnum(SignaturePlacementModeDto)
  placementMode!: SignaturePlacementModeDto;

  @IsInt()
  @Min(1)
  visualOrder!: number;

  @Matches(/^[a-f0-9]{64}$/)
  sourceSnapshotChecksum!: string;

  @IsInt()
  @IsIn([1])
  coordinateVersion!: number;

  @ValidateIf((o) => o.placementMode === 'OVERLAY')
  @IsInt()
  @Min(0)
  pageIndex?: number;

  @ValidateIf((o) => o.placementMode === 'OVERLAY')
  @IsNumber()
  @Min(0)
  x?: number;

  @ValidateIf((o) => o.placementMode === 'OVERLAY')
  @IsNumber()
  @Min(0)
  y?: number;

  @ValidateIf((o) => o.placementMode === 'OVERLAY')
  @IsNumber()
  @Min(0.01)
  width?: number;

  @ValidateIf((o) => o.placementMode === 'OVERLAY')
  @IsNumber()
  @Min(0.01)
  height?: number;

  @ValidateIf((o) => o.placementMode === 'OVERLAY')
  @IsNumber()
  @Min(0.01)
  pageWidth?: number;

  @ValidateIf((o) => o.placementMode === 'OVERLAY')
  @IsNumber()
  @Min(0.01)
  pageHeight?: number;

  @ValidateIf((o) => o.placementMode === 'OVERLAY')
  @IsInt()
  @IsIn([0, 90, 180, 270])
  pageRotation?: number;

  @IsOptional()
  @IsObject()
  cropBox?: Record<string, unknown>;
}

export class SignatureQrPlacementDto {
  @IsEnum(SignatureQrPlacementModeDto)
  placementMode!: SignatureQrPlacementModeDto;

  @Matches(/^[a-f0-9]{64}$/)
  sourceSnapshotChecksum!: string;

  @IsInt()
  @IsIn([1])
  coordinateVersion!: number;

  @IsInt()
  @Min(0)
  pageIndex!: number;

  @IsNumber()
  @Min(0)
  x!: number;

  @IsNumber()
  @Min(0)
  y!: number;

  @IsNumber()
  @Min(0.01)
  width!: number;

  @IsNumber()
  @Min(0.01)
  height!: number;

  @IsNumber()
  @Min(0.01)
  pageWidth!: number;

  @IsNumber()
  @Min(0.01)
  pageHeight!: number;

  @IsInt()
  @IsIn([0, 90, 180, 270])
  pageRotation!: number;

  @IsOptional()
  @IsObject()
  cropBox?: Record<string, unknown>;
}
