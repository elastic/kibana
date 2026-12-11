/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import { I18nProvider } from '@kbn/i18n-react';
import { STATUS } from '../../../file_upload_manager';
import { useFileUploadContext } from '../../use_file_upload';
import { FileUploadLiteContent } from './file_upload_lite_content';

jest.mock('../../use_file_upload', () => ({
  useFileUploadContext: jest.fn(),
}));
jest.mock('./file_picker', () => ({ FilePicker: () => null }));
jest.mock('./file_status', () => ({ FileStatus: () => null }));
jest.mock('./index_selection', () => ({ IndexSelection: () => null }));
jest.mock('./combined_fields', () => ({
  CombinedFieldsForm: () => <div data-test-subj="combinedFieldsForm" />,
}));
jest.mock('./file_status/mappings', () => ({
  Mappings: ({ readonly }: { readonly?: boolean }) => (
    <div data-test-subj="combinedMappingsEditor" data-readonly={String(readonly ?? false)} />
  ),
}));

const mockUseFileUploadContext = useFileUploadContext as jest.Mock;

const setAnalysisStatus = (analysisStatus: STATUS) =>
  mockUseFileUploadContext.mockReturnValue({
    fileUploadManager: {
      getExistingIndexName: () => null,
      isExistingIndexUpload: () => false,
      updateMappings: jest.fn(),
      updatePipelines: jest.fn(),
    },
    filesStatus: [{}],
    uploadStatus: { overallImportStatus: STATUS.NOT_STARTED, analysisStatus },
    fileClashes: false,
    fullFileUpload: jest.fn(),
    uploadStarted: false,
    abortImport: jest.fn(),
    mappings: { json: {}, valid: true },
    pipelines: [],
  });

const renderContent = (showCombinedFields?: boolean) =>
  render(
    <I18nProvider>
      <FileUploadLiteContent showCombinedFields={showCombinedFields} />
    </I18nProvider>
  );

describe('FileUploadLiteContent', () => {
  it('shows the combined fields form and an editable combined mappings editor below it once analysis has completed', () => {
    setAnalysisStatus(STATUS.COMPLETED);
    renderContent(true);

    const renderedOrder = screen
      .getAllByTestId(/^(combinedFieldsForm|combinedMappingsEditor)$/)
      .map((element) => element.getAttribute('data-test-subj'));
    expect(renderedOrder).toEqual(['combinedFieldsForm', 'combinedMappingsEditor']);
    expect(screen.getByTestId('combinedMappingsEditor')).toHaveAttribute('data-readonly', 'false');
  });

  it('hides the combined fields form and mappings editor while the files are being analyzed', () => {
    setAnalysisStatus(STATUS.STARTED);
    renderContent(true);

    expect(screen.queryByTestId('combinedFieldsForm')).not.toBeInTheDocument();
    expect(screen.queryByTestId('combinedMappingsEditor')).not.toBeInTheDocument();
  });

  it('hides the combined fields form and mappings editor by default', () => {
    setAnalysisStatus(STATUS.COMPLETED);
    renderContent();

    expect(screen.queryByTestId('combinedFieldsForm')).not.toBeInTheDocument();
    expect(screen.queryByTestId('combinedMappingsEditor')).not.toBeInTheDocument();
  });
});
