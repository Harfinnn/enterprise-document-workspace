
import {
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Min,
  ValidateNested,
  ValidateIf,
} from 'class-validator';
import { Type } from 'class-transformer';

import {
  ApprovalActionType,
  DocumentClassification,
  WorkflowDepartmentScope,
} from '../../generated/prisma/enums.js';

class UpdateWorkflowStepDto {
  @IsInt()
  @Min(1)
  stepOrder: number;

  @IsString()
  @IsNotEmpty()
  name: string;

  @IsEnum(ApprovalActionType)
  actionType: ApprovalActionType;

  @IsOptional()
  @IsUUID()
  approverRoleId?: string;

  @IsOptional()
  @IsUUID()
  assignedUserId?: string;

  @IsOptional()
  @IsEnum(WorkflowDepartmentScope)
  departmentScope?: WorkflowDepartmentScope;

  @IsOptional()
  @IsUUID()
  specificDepartmentId?: string;
}

export class UpdateWorkflowDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  name?: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsBoolean()
  appliesToAllDocumentTypes?: boolean;

  @IsOptional()
  @IsArray()
  @IsEnum(DocumentClassification, { each: true })
  classifications?: DocumentClassification[];

  @ValidateIf((dto: UpdateWorkflowDto) =>
    dto.documentTypeIds !== undefined && !dto.appliesToAllDocumentTypes,
  )
  @IsArray()
  @ArrayMinSize(1)
  @IsUUID('4', { each: true })
  documentTypeIds?: string[];

  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => UpdateWorkflowStepDto)
  steps?: UpdateWorkflowStepDto[];
}
