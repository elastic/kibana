/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiButton, EuiFlexGroup, EuiFlexItem } from '@elastic/eui';
import { FormattedMessage } from '@kbn/i18n-react';
import React, { useEffect, useRef } from 'react';
import { KibanaContextProvider } from '@kbn/kibana-react-plugin/public';
import type { FileUploadResults, OpenFileUploadLiteContext } from '@kbn/file-upload-common';
import { STATUS } from '../../../file_upload_manager';
import type { FileUploadStartDependencies } from '../kibana_context';
import { FileUploadContext, useFileUploadContext } from '../../use_file_upload';
import { useFileUploadLiteContextValue } from './file_upload_lite';
import { FileUploadLiteContent, type FileUploadLiteContentProps } from './file_upload_lite_content';

export interface FileUploadLiteEmbeddedProps {
  dependencies: FileUploadStartDependencies;
  props: OpenFileUploadLiteContext;
  /**
   * Called once the import has finished and every imported document is searchable. Searches run
   * from this point see all of the uploaded data.
   */
  onAllDocsSearchable?: (results: FileUploadResults) => void;
}

type FileUploadLiteEmbeddedViewProps = Pick<
  FileUploadLiteContentProps,
  'description' | 'showFileContentPreview' | 'maxPreviewDocs'
> &
  Pick<FileUploadLiteEmbeddedProps, 'onAllDocsSearchable'>;

const FileUploadLiteEmbeddedView = ({
  description,
  showFileContentPreview,
  maxPreviewDocs,
  onAllDocsSearchable,
}: FileUploadLiteEmbeddedViewProps): JSX.Element => {
  const { uploadStatus, onImportClick, canImport, importResults } = useFileUploadContext();
  const { allDocsSearchable, overallImportStatus } = uploadStatus;
  const notifiedResultsRef = useRef<FileUploadResults | null>(null);

  useEffect(() => {
    if (
      importResults === null ||
      allDocsSearchable === false ||
      notifiedResultsRef.current === importResults
    ) {
      return;
    }
    notifiedResultsRef.current = importResults;
    onAllDocsSearchable?.(importResults);
  }, [allDocsSearchable, importResults, onAllDocsSearchable]);

  return (
    <>
      <FileUploadLiteContent
        description={description}
        showFileContentPreview={showFileContentPreview}
        maxPreviewDocs={maxPreviewDocs}
        largeFilePicker
        showCombinedFields
      />
      {overallImportStatus === STATUS.NOT_STARTED ? (
        <EuiFlexGroup justifyContent="flexEnd">
          <EuiFlexItem grow={false}>
            <EuiButton
              fill
              disabled={canImport === false}
              onClick={onImportClick}
              data-test-subj="fileUploadLiteEmbeddedImportButton"
            >
              <FormattedMessage
                id="xpack.fileUpload.uploadView.importButton"
                defaultMessage="Import"
              />
            </EuiButton>
          </EuiFlexItem>
        </EuiFlexGroup>
      ) : null}
    </>
  );
};

export const FileUploadLiteEmbedded = ({
  dependencies,
  props,
  onAllDocsSearchable,
}: FileUploadLiteEmbeddedProps): JSX.Element => {
  const { flyoutContent } = props;
  const fileUploadContextValue = useFileUploadLiteContextValue(dependencies, props);

  return (
    <KibanaContextProvider services={{ ...dependencies }}>
      <FileUploadContext.Provider value={fileUploadContextValue}>
        <div data-test-subj="fileUploadLiteEmbedded">
          <FileUploadLiteEmbeddedView
            description={flyoutContent?.description}
            showFileContentPreview={flyoutContent?.showFileContentPreview}
            maxPreviewDocs={flyoutContent?.maxPreviewDocs}
            onAllDocsSearchable={onAllDocsSearchable}
          />
        </div>
      </FileUploadContext.Provider>
    </KibanaContextProvider>
  );
};
