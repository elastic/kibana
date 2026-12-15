/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiButton, EuiLink, EuiSpacer, EuiText } from '@elastic/eui';
import { FormattedMessage } from '@kbn/i18n-react';
import type { ReactNode } from 'react';
import React, { useState } from 'react';
import type { IngestPipeline } from '@kbn/file-upload-common';
import { STATUS } from '../../../file_upload_manager';
import type { CombinedField } from './combined_fields';
import { CombinedFieldsForm } from './combined_fields';
import { FileClashWarning } from './file_clash_warning';
import { FilePicker } from './file_picker';
import { FileStatus } from './file_status';
import { Mappings } from './file_status/mappings';
import { OverallUploadStatus } from './overall_upload_status';
import { ImportErrors } from './import_errors';
import { UploadImage } from './upload_image';
import { IndexSelection } from './index_selection';
import { useFileUploadContext } from '../../use_file_upload';

export interface FileUploadLiteContentProps {
  /** Replaces the default description shown before the import starts. */
  description?: ReactNode;
  /** Shows the Preview tab for each file. */
  showFileContentPreview?: boolean;
  /** Limits the rows in each file's Preview tab. */
  maxPreviewDocs?: number;
  /** Renders the file picker as a large drop zone. */
  largeFilePicker?: boolean;
  /**
   * Shows the buttons for adding semantic text and geo point fields, and the editor for the
   * combined mappings used for the import, after the files are analyzed.
   */
  showCombinedFields?: boolean;
}

export const FileUploadLiteContent = ({
  description,
  showFileContentPreview,
  maxPreviewDocs,
  largeFilePicker = false,
  showCombinedFields = false,
}: FileUploadLiteContentProps): JSX.Element => {
  const {
    fileUploadManager,
    filesStatus,
    uploadStatus,
    fileClashes,
    fullFileUpload,
    uploadStarted,
    abortImport,
    mappings,
    pipelines,
  } = useFileUploadContext();
  const [combinedFields, setCombinedFields] = useState<CombinedField[]>([]);

  const existingIndexName = fileUploadManager.getExistingIndexName();

  return (
    <>
      {uploadStatus.overallImportStatus === STATUS.NOT_STARTED ? (
        <>
          <EuiText>
            <p>
              {description ? (
                description
              ) : (
                <>
                  <FormattedMessage
                    id="xpack.fileUpload.uploadView.uploadFileLiteDescription"
                    defaultMessage="Upload your file, analyze its data, and import the data into an Elasticsearch index. The data can also be automatically vectorized using semantic text."
                  />

                  {existingIndexName === null ? (
                    <>
                      <br />

                      <FormattedMessage
                        id="xpack.fileUpload.uploadView.uploadFileDescriptionLink"
                        defaultMessage="If you need to customize the file upload process, the full version is available {fullToolLink}."
                        values={{
                          fullToolLink: (
                            <EuiLink onClick={fullFileUpload}>
                              <FormattedMessage
                                id="xpack.fileUpload.uploadView.uploadFileDescriptionLinkText"
                                defaultMessage="here"
                              />
                            </EuiLink>
                          ),
                        }}
                      />
                    </>
                  ) : null}
                </>
              )}
            </p>
          </EuiText>

          <EuiSpacer />

          <FilePicker
            fileUploadManager={fileUploadManager}
            fullWidth={true}
            large={largeFilePicker}
          />

          <EuiSpacer />
        </>
      ) : null}

      {uploadStatus.overallImportStatus === STATUS.NOT_STARTED ? (
        <>
          {filesStatus.map((status, i) => (
            <FileStatus
              key={i}
              index={i}
              lite={true}
              showFileContentPreview={showFileContentPreview}
              maxPreviewDocs={maxPreviewDocs}
              showOverrideButton={false}
            />
          ))}

          {fileClashes ? <FileClashWarning /> : null}
          <EuiSpacer />
        </>
      ) : null}

      {uploadStatus.overallImportStatus === STATUS.NOT_STARTED &&
      filesStatus.length > 0 &&
      uploadStatus.analysisStatus !== STATUS.NOT_STARTED ? (
        <>
          {showCombinedFields && uploadStatus.analysisStatus === STATUS.COMPLETED ? (
            <>
              <CombinedFieldsForm
                mappings={mappings.json}
                onMappingsChange={(m) => fileUploadManager.updateMappings(m)}
                pipelines={pipelines as IngestPipeline[]}
                onPipelinesChange={(p) => fileUploadManager.updatePipelines(p)}
                combinedFields={combinedFields}
                onCombinedFieldsChange={setCombinedFields}
                isDisabled={false}
                filesStatus={filesStatus}
              />
              <EuiSpacer />
              <Mappings
                mappings={mappings.json}
                setMappings={(m) => fileUploadManager.updateMappings(m)}
                showTitle={true}
                fileCount={filesStatus.length}
                showBorder={true}
              />
              <EuiSpacer />
            </>
          ) : null}

          {fileUploadManager.isExistingIndexUpload() === false ? (
            <IndexSelection allowExistingIndices={false} />
          ) : null}
        </>
      ) : null}
      {uploadStarted ? (
        <>
          <UploadImage />

          <EuiSpacer size="xl" />

          <OverallUploadStatus />

          {uploadStatus.overallImportStatus === STATUS.FAILED ? <ImportErrors /> : null}

          {uploadStatus.overallImportStatus === STATUS.STARTED ? (
            <>
              <EuiSpacer />

              <EuiButton onClick={() => abortImport()}>
                <FormattedMessage
                  id="xpack.fileUpload.uploadView.cancelButton"
                  defaultMessage="Cancel"
                />
              </EuiButton>
            </>
          ) : null}
        </>
      ) : null}
    </>
  );
};
