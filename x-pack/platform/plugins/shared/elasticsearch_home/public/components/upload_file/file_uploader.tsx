/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import { EuiSkeletonText } from '@elastic/eui';
import type { FileUploadStartDependencies } from '@kbn/file-upload';
import type { FileUploadResults, OpenFileUploadLiteContext } from '@kbn/file-upload-common';
import { i18n } from '@kbn/i18n';
import { dynamic } from '@kbn/shared-ux-utility';
import { useHomeServices } from '../../context';

const ADD_FILE_DESCRIPTION = i18n.translate(
  'xpack.elasticsearchHome.uploadFileWizard.addFileDescription',
  {
    defaultMessage: 'Choose a file. The first upload creates the index and loads the documents.',
  }
);

const LazyFileUploadLiteEmbedded = dynamic(
  async () => ({
    default: (await import('@kbn/file-upload')).FileUploadLiteEmbedded,
  }),
  { fallback: <EuiSkeletonText lines={4} /> }
);

const UPLOAD_PROPS: OpenFileUploadLiteContext = {
  location: 'elasticsearch-home-upload-file',
  flyoutContent: { description: ADD_FILE_DESCRIPTION, maxPreviewDocs: 5 },
};

interface FileUploaderProps {
  /** Called once the import has finished and every imported document is searchable. */
  onAllDocsSearchable: (results: FileUploadResults) => void;
}

/** The embedded file uploader, which creates an index from the file and imports its data. */
export const FileUploader = ({ onAllDocsSearchable }: FileUploaderProps): JSX.Element => {
  const services = useHomeServices();
  const dependencies = useMemo<FileUploadStartDependencies>(
    () => ({ ...services, coreStart: services }),
    [services]
  );

  return (
    <LazyFileUploadLiteEmbedded
      dependencies={dependencies}
      props={UPLOAD_PROPS}
      onAllDocsSearchable={onAllDocsSearchable}
    />
  );
};
