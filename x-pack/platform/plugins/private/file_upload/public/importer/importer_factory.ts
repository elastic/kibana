/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { FILE_FORMATS } from '@kbn/file-upload-common/src/constants';
import type { ImportFactoryOptions } from '@kbn/file-upload-common';
import { MessageImporter } from './message_importer';
import { NdjsonImporter } from './ndjson_importer';
import { TikaImporter } from './tika_importer';
import { createPdfOcrImporterDeps, PdfOcrImporter } from './pdf_ocr/pdf_ocr_importer';

export function importerFactory(format: string, options: ImportFactoryOptions) {
  switch (format) {
    // delimited and semi-structured text are both handled by splitting the
    // file into messages, then sending these to ES for further processing
    // in an ingest pipeline in documents containing a single "message"
    // field (like Filebeat does)
    case FILE_FORMATS.DELIMITED:
    case FILE_FORMATS.SEMI_STRUCTURED_TEXT:
      return new MessageImporter(options);
    case FILE_FORMATS.NDJSON:
      return new NdjsonImporter();
    case FILE_FORMATS.TIKA:
      return options.ocrInferenceId !== undefined
        ? new PdfOcrImporter(createPdfOcrImporterDeps(options.ocrInferenceId))
        : new TikaImporter();
    default:
      throw new Error('Importer not found for format');
  }
}
