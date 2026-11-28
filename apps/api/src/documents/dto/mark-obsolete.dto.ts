
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

export class MarkObsoleteDto {
  @IsString()
  @IsNotEmpty({ message: 'Alasan Obsolete wajib diisi.' })
  @MaxLength(1000, {
    message: 'Alasan Obsolete maksimal 1000 karakter.',
  })
  reason!: string;
}
