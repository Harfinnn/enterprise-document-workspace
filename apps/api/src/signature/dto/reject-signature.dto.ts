import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

export class RejectSignatureDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  reason!: string;
}