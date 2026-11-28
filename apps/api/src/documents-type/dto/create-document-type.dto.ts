
import {
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  Matches,
} from 'class-validator';

export class CreateDocumentTypeDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  @Matches(/^[A-Za-z0-9_-]+$/, {
    message: 'Kode tipe dokumen hanya boleh berisi huruf, angka, _ dan -.',
  })
  code: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(150)
  @Matches(/\S/, {
    message: 'Nama tipe dokumen tidak boleh kosong.',
  })
  name: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;
}
