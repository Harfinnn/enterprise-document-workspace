
import {
  IsNotEmpty,
  IsString,
  MaxLength,
  Matches,
} from 'class-validator';

export class CreateDepartmentDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  @Matches(/^[A-Za-z0-9_-]+$/, {
    message: 'Kode departemen hanya boleh berisi huruf, angka, _ dan -.',
  })
  code: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(150)
  @Matches(/\S/, {
    message: 'Nama departemen tidak boleh kosong.',
  })
  name: string;
}
