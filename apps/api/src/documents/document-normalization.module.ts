import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { DocumentNormalizationService } from './document-normalization.service.js';
import { DOCX_TO_PDF_CONVERTER, LibreOfficeDocxConverter } from './libreoffice-docx.converter.js';

@Module({
  imports: [ConfigModule],
  providers: [
    DocumentNormalizationService,
    LibreOfficeDocxConverter,
    { provide: DOCX_TO_PDF_CONVERTER, useExisting: LibreOfficeDocxConverter },
  ],
  exports: [DocumentNormalizationService, DOCX_TO_PDF_CONVERTER],
})
export class DocumentNormalizationModule {}
