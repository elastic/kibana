/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { screen } from '@testing-library/react';
import { renderWithI18n } from '@kbn/test-jest-helpers';
import type { TextExtraction } from '@kbn/file-upload-common';
import { STATUS } from '../../../file_upload_manager';
import { useFileUploadContext } from '../../use_file_upload';
import { OverallUploadStatus } from './overall_upload_status';

jest.mock('../../use_file_upload', () => ({
  useFileUploadContext: jest.fn(),
}));

jest.mock('./file_status', () => ({
  FileStatus: () => null,
}));

const OCR: TextExtraction = { method: 'ocr', ocrInferenceId: '.jina-ocr-v1-chat_completion' };
const ATTACHMENT: TextExtraction = { method: 'attachment', ocrInferenceId: null };

const renderStatus = (
  textExtractions: TextExtraction[],
  existingIndexName: string | null = null
) => {
  jest.mocked(useFileUploadContext).mockReturnValue({
    filesStatus: textExtractions.map((textExtraction) => ({ textExtraction })),
    uploadStatus: {
      modelDeployed: STATUS.NA,
      indexCreated: STATUS.COMPLETED,
      pipelineCreated: STATUS.COMPLETED,
      indexSearchable: false,
      fileImport: STATUS.STARTED,
      dataViewCreated: STATUS.NA,
      overallImportStatus: STATUS.STARTED,
      allDocsSearchable: false,
    },
    existingIndexName,
    indexName: 'my-index',
  } as unknown as ReturnType<typeof useFileUploadContext>);

  renderWithI18n(<OverallUploadStatus />);
};

describe('OverallUploadStatus', () => {
  it('says the files are being uploaded when no file uses OCR', () => {
    renderStatus([ATTACHMENT]);

    expect(screen.getByText('Uploading files')).toBeInTheDocument();
    expect(screen.queryByText('Parsing and uploading files')).not.toBeInTheDocument();
  });

  it('says the files are being parsed and uploaded when any file uses OCR', () => {
    renderStatus([ATTACHMENT, OCR]);

    expect(screen.getByText('Parsing and uploading files')).toBeInTheDocument();
  });

  it('names the existing index when uploading to one', () => {
    renderStatus([OCR], 'existing-index');

    expect(screen.getByText('Parsing and uploading files to existing-index')).toBeInTheDocument();
  });
});
