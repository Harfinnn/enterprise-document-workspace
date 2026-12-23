import { IsOptional, IsString, MaxLength } from 'class-validator';

export class ResubmitSignatureRequestDto {
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  requestNote?: string;
}