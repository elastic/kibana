/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render } from '@testing-library/react';
import type { FileUploadResults } from '@kbn/file-upload-common';
import { STATUS } from '../../../file_upload_manager';
import type { FileUploadStartDependencies } from '../kibana_context';
import { useFileUploadLiteContextValue } from './file_upload_lite';
import { FileUploadLiteEmbedded } from './file_upload_lite_embedded';

jest.mock('./file_upload_lite', () => ({
  useFileUploadLiteContextValue: jest.fn(),
}));

jest.mock('./file_upload_lite_content', () => ({
  FileUploadLiteContent: () => null,
}));

const mockUseFileUploadLiteContextValue = useFileUploadLiteContextValue as jest.Mock;

const results: FileUploadResults = {
  index: 'parks',
  files: [{ fileName: 'parks.csv', docCount: 3, fileFormat: 'delimited', documentType: 'csv' }],
  importedDocCount: 3,
};

const setContext = ({
  importResults,
  allDocsSearchable,
}: {
  importResults: FileUploadResults | null;
  allDocsSearchable: boolean;
}) =>
  mockUseFileUploadLiteContextValue.mockReturnValue({
    importResults,
    uploadStatus: { allDocsSearchable, overallImportStatus: STATUS.COMPLETED },
    onImportClick: jest.fn(),
    canImport: false,
  });

const onAllDocsSearchable = jest.fn();

const renderEmbedded = (
  callback: (uploadResults: FileUploadResults) => void = onAllDocsSearchable
) => (
  <FileUploadLiteEmbedded
    dependencies={{} as FileUploadStartDependencies}
    props={{ location: 'test' }}
    onAllDocsSearchable={callback}
  />
);

describe('FileUploadLiteEmbedded', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('waits until every imported document is searchable before reporting the results', () => {
    setContext({ importResults: results, allDocsSearchable: false });
    const { rerender } = render(renderEmbedded());
    expect(onAllDocsSearchable).not.toHaveBeenCalled();

    setContext({ importResults: results, allDocsSearchable: true });
    rerender(renderEmbedded());
    expect(onAllDocsSearchable).toHaveBeenCalledTimes(1);
    expect(onAllDocsSearchable).toHaveBeenCalledWith(results);
  });

  it('reports each import once, even when the host passes a new callback', () => {
    setContext({ importResults: results, allDocsSearchable: true });
    const { rerender } = render(renderEmbedded());
    expect(onAllDocsSearchable).toHaveBeenCalledTimes(1);

    rerender(renderEmbedded((uploadResults) => onAllDocsSearchable(uploadResults)));
    expect(onAllDocsSearchable).toHaveBeenCalledTimes(1);
  });

  it('does not report before the import has returned its results', () => {
    setContext({ importResults: null, allDocsSearchable: true });
    render(renderEmbedded());

    expect(onAllDocsSearchable).not.toHaveBeenCalled();
  });
});
