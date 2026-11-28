
import { IsBoolean } from 'class-validator';

export class UpdateDocumentTypeStatusDto {
  @IsBoolean()
  isActive: boolean;
}
