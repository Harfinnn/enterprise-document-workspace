import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

export class ReturnSignatureRequestDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  reason!: string;
}