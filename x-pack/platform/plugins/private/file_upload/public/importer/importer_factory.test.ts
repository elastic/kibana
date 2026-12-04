/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { FILE_FORMATS } from '@kbn/file-upload-common/src/constants';
import { importerFactory } from './importer_factory';
import { TikaImporter } from './tika_importer';
import { PdfOcrImporter } from './pdf_ocr/pdf_ocr_importer';

describe('importerFactory', () => {
  it('returns a TikaImporter for the tika format by default', () => {
    const importer = importerFactory(FILE_FORMATS.TIKA, {});
    expect(importer).toBeInstanceOf(TikaImporter);
    expect(importer).not.toBeInstanceOf(PdfOcrImporter);
  });

  it('returns a PdfOcrImporter for the tika format when an OCR model is given', () => {
    expect(
      importerFactory(FILE_FORMATS.TIKA, { ocrInferenceId: '.jina-ocr-v1-chat_completion' })
    ).toBeInstanceOf(PdfOcrImporter);
  });
});
