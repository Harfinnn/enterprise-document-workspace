import { IsUUID } from 'class-validator';

export class CompareDocumentVersionsDto {
  @IsUUID('4')
  fromVersionId!: string;

  @IsUUID('4')
  toVersionId!: string;
}
