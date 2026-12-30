
import {
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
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

class CreateWorkflowStepDto {
  @IsInt()
  @Min(1)
  stepOrder: number;

  @IsString()
  name: string;

  @IsEnum(ApprovalActionType)
  actionType: ApprovalActionType;

  @IsOptional()
  @IsUUID()
  approverRoleId?: string;

  @IsUUID()
  assignedUserId: string;

  @IsOptional()
  @IsEnum(WorkflowDepartmentScope)
  departmentScope?: WorkflowDepartmentScope;

  @IsOptional()
  @IsUUID()
  specificDepartmentId?: string;
}

export class CreateWorkflowDto {
  @IsString()
  name: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsBoolean()
  appliesToAllDocumentTypes: boolean = true;

  @IsArray()
  @ArrayMinSize(1)
  @IsEnum(DocumentClassification, { each: true })
  classifications: DocumentClassification[];

  @ValidateIf((dto: CreateWorkflowDto) => dto.appliesToAllDocumentTypes === false)
  @IsArray()
  @ArrayMinSize(1)
  @IsUUID('4', { each: true })
  documentTypeIds: string[];

  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => CreateWorkflowStepDto)
  steps: CreateWorkflowStepDto[];
}
