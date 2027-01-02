/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import { EuiButton, EuiFlexItem, EuiPanel, EuiText } from '@elastic/eui';
import type { FileUploadResults } from '@kbn/file-upload-common';
import { i18n } from '@kbn/i18n';
import {
  INDEX_MANAGEMENT_LOCATOR_ID,
  type IndexManagementLocatorParams,
} from '@kbn/index-management-shared-types';
import { FileUploader } from '../components/upload_file/file_uploader';
import { IndexSearch } from '../components/index_search/index_search';
import { ApiKeySplitButton } from '../components/api_key_split_button';
import { useHomeServices, useTelemetryId } from '../context';
import { WizardPage } from './wizard_page';
import type { WizardDocumentationEntry, WizardStep } from './wizard_page';
import { UPLOAD_FILE_WIZARD_TITLE } from './translations';

const WIZARD_ID = 'uploadFile';

const UPLOAD_FILE_DOCUMENTATION: readonly WizardDocumentationEntry[] = [
  {
    id: 'elasticsearchHomeUploadFileDocsIngest',
    title: i18n.translate('xpack.elasticsearchHome.uploadFileWizard.docs.ingestTitle', {
      defaultMessage: 'Ingest for search use cases',
    }),
    description: i18n.translate('xpack.elasticsearchHome.uploadFileWizard.docs.ingestDescription', {
      defaultMessage:
        'Your choice of ingestion method depends on where your content lives and how you need to access it. Explore the methods for ingesting data into Elasticsearch.',
    }),
    href: (links) => links.serverlessSearch.gettingStartedIngest,
  },
  {
    id: 'elasticsearchHomeUploadFileDocsApis',
    title: i18n.translate('xpack.elasticsearchHome.uploadFileWizard.docs.apisTitle', {
      defaultMessage: 'Ingestion APIs',
    }),
    description: i18n.translate('xpack.elasticsearchHome.uploadFileWizard.docs.apisDescription', {
      defaultMessage:
        'After the file is loaded, use the ingestion APIs to keep the index current from your own application.',
    }),
    href: (links) => links.enterpriseSearch.ingestionApis,
  },
];

export const UploadFileWizard = () => {
  const { share } = useHomeServices();
  const getTelemetryId = useTelemetryId();
  const [uploadedResults, setUploadedResults] = useState<FileUploadResults | null>(null);
  const isUploaded = uploadedResults !== null;
  const indexManagementLocator = share.url.locators.get<IndexManagementLocatorParams>(
    INDEX_MANAGEMENT_LOCATOR_ID
  );

  const pageTelemetryPrefix = getTelemetryId(WIZARD_ID);

  const steps: WizardStep[] = [
    {
      title: i18n.translate('xpack.elasticsearchHome.uploadFileWizard.addFileTitle', {
        defaultMessage: 'Add your data',
      }),
      status: isUploaded ? 'complete' : 'current',
      children: <FileUploader onAllDocsSearchable={setUploadedResults} />,
    },
    {
      title: i18n.translate('xpack.elasticsearchHome.uploadFileWizard.searchTitle', {
        defaultMessage: 'Search your data',
      }),
      status: isUploaded ? 'current' : 'incomplete',
      children: uploadedResults ? (
        <IndexSearch
          index={uploadedResults.index}
          mappings={uploadedResults.mappings}
          pipelines={uploadedResults.pipelines}
          requestFooter={<ApiKeySplitButton telemetryPrefix={getTelemetryId('uploadFile')} />}
          testSubjPrefix="elasticsearchHomeUploadFileSearch"
          telemetryPrefix={`${pageTelemetryPrefix}-search`}
        />
      ) : (
        <EuiPanel
          color="subdued"
          hasShadow={false}
          paddingSize="l"
          data-test-subj="elasticsearchHomeUploadFileSearchPlaceholder"
        >
          <EuiText size="s" textAlign="center" color="subdued">
            <p>
              {i18n.translate(
                'xpack.elasticsearchHome.uploadFileWizard.searchPlaceholderDescription',
                { defaultMessage: 'Finish uploading a file to see your search options' }
              )}
            </p>
          </EuiText>
        </EuiPanel>
      ),
    },
  ];

  return (
    <WizardPage
      wizardId={WIZARD_ID}
      title={UPLOAD_FILE_WIZARD_TITLE}
      intro={
        <EuiText color="subdued" grow={false}>
          <p>
            {i18n.translate('xpack.elasticsearchHome.uploadFileWizard.pageDescription', {
              defaultMessage:
                'Upload CSV, TSV, PDF, Newline-delimited JSON, plain text and log files and we create the index from them. Review the fields, then search your data.',
            })}
          </p>
        </EuiText>
      }
      steps={steps}
      footerActions={
        uploadedResults && indexManagementLocator ? (
          <EuiFlexItem grow={false}>
            <EuiButton
              fill
              onClick={() =>
                indexManagementLocator.navigate({
                  page: 'index_details',
                  indexName: uploadedResults.index,
                })
              }
              data-test-subj="elasticsearchHomeUploadFileViewIndexButton"
              data-telemetry-id={`${pageTelemetryPrefix}-viewIndex`}
            >
              {i18n.translate('xpack.elasticsearchHome.uploadFileWizard.viewIndexButtonLabel', {
                defaultMessage: 'View index',
              })}
            </EuiButton>
          </EuiFlexItem>
        ) : undefined
      }
      documentation={UPLOAD_FILE_DOCUMENTATION}
    />
  );
};
