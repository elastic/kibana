/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiButton,
  EuiButtonEmpty,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFlyoutBody,
  EuiFlyoutFooter,
  EuiFlyoutHeader,
  EuiLoadingSpinner,
  EuiTitle,
} from '@elastic/eui';
import { FormattedMessage } from '@kbn/i18n-react';
import type { FC } from 'react';
import React from 'react';
import { type OpenFileUploadLiteContext } from '@kbn/file-upload-common';
import type { GetAdditionalLinks, ResultLinks } from '@kbn/file-upload-common';
import { STATUS } from '../../../file_upload_manager';
import { FileUploadLiteContent } from './file_upload_lite_content';
import { useFileUploadContext } from '../../use_file_upload';

interface Props {
  resultLinks?: ResultLinks;
  getAdditionalLinks?: GetAdditionalLinks;
  props: OpenFileUploadLiteContext;
  onClose?: () => void;
}

export const FileUploadLiteView: FC<Props> = ({ props, onClose }) => {
  const { flyoutContent } = props;
  const { fileUploadManager, uploadStatus, onImportClick, canImport } = useFileUploadContext();

  const existingIndexName = fileUploadManager.getExistingIndexName();

  return (
    <>
      <EuiFlyoutHeader hasBorder>
        <EuiTitle size="s">
          <h3>
            {flyoutContent?.title ? (
              flyoutContent.title
            ) : existingIndexName ? (
              <FormattedMessage
                id="xpack.fileUpload.uploadView.uploadFileWithIndexNameTitle"
                defaultMessage="Upload files to {indexName}"
                values={{ indexName: existingIndexName }}
              />
            ) : (
              <FormattedMessage
                id="xpack.fileUpload.uploadView.uploadFilesTitle"
                defaultMessage="Upload files"
              />
            )}
          </h3>
        </EuiTitle>
      </EuiFlyoutHeader>

      <EuiFlyoutBody>
        <FileUploadLiteContent
          description={flyoutContent?.description}
          showFileContentPreview={flyoutContent?.showFileContentPreview}
          maxPreviewDocs={flyoutContent?.maxPreviewDocs}
        />
      </EuiFlyoutBody>
      <EuiFlyoutFooter>
        <EuiFlexGroup justifyContent="spaceBetween">
          <EuiFlexItem grow={false}>
            <EuiButtonEmpty iconType="cross" onClick={onClose} flush="left">
              <FormattedMessage
                id="xpack.fileUpload.uploadView.closeButton"
                defaultMessage="Close"
              />
            </EuiButtonEmpty>
          </EuiFlexItem>
          <EuiFlexItem grow={true} />
          <EuiFlexItem grow={false}>
            {uploadStatus.overallImportStatus === STATUS.STARTED ? (
              <EuiFlexGroup gutterSize="none" alignItems="center">
                <EuiFlexItem grow={false}>
                  <EuiLoadingSpinner size="m" />
                </EuiFlexItem>
                <EuiFlexItem>
                  <EuiButtonEmpty onClick={onClose} disabled={true}>
                    <FormattedMessage
                      id="xpack.fileUpload.uploadView.importingButton"
                      defaultMessage="Importing"
                    />
                  </EuiButtonEmpty>
                </EuiFlexItem>
              </EuiFlexGroup>
            ) : null}
            {uploadStatus.overallImportStatus === STATUS.NOT_STARTED ? (
              <EuiButton disabled={canImport === false} onClick={onImportClick}>
                <FormattedMessage
                  id="xpack.fileUpload.uploadView.importButton"
                  defaultMessage="Import"
                />
              </EuiButton>
            ) : null}
          </EuiFlexItem>
        </EuiFlexGroup>
      </EuiFlyoutFooter>
    </>
  );
};
