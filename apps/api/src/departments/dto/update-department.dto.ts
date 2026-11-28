
import {
  IsOptional,
  IsString,
  MaxLength,
  Matches,
} from 'class-validator';

export class UpdateDepartmentDto {
  @IsOptional()
  @IsString()
  @MaxLength(50)
  @Matches(/^[A-Za-z0-9_-]+$/, {
    message: 'Kode departemen hanya boleh berisi huruf, angka, _ dan -.',
  })
  code?: string;

  @IsOptional()
  @IsString()
  @MaxLength(150)
  @Matches(/\S/, {
    message: 'Nama departemen tidak boleh kosong.',
  })
  name?: string;
}
