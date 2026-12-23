
import {
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  IsArray,
  ArrayMaxSize,
  ArrayUnique,
} from 'class-validator';

export class SubmitSignatureRequestDto {
  @IsUUID()
  documentId!: string;

  @IsUUID()
  documentVersionId!: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  requestNote?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10, {
    message: 'Maksimal 10 calon signatory dapat dipilih.',
  })
  @ArrayUnique({
    message: 'Calon signatory tidak boleh duplikat.',
  })
  @IsUUID('all', { each: true })
  proposedSignerUserIds?: string[];
}
