/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiText } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { WizardPage } from './wizard_page';
import type { WizardDocumentationEntry, WizardStep } from './wizard_page';
import { WizardStepPlaceholder } from './wizard_step_placeholder';
import { UPLOAD_FILE_WIZARD_TITLE } from './wizard_titles';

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
  const steps: WizardStep[] = [
    {
      title: i18n.translate('xpack.elasticsearchHome.uploadFileWizard.addFileTitle', {
        defaultMessage: 'Add your data',
      }),
      children: (
        <WizardStepPlaceholder
          message={i18n.translate('xpack.elasticsearchHome.uploadFileWizard.addFilePlaceholder', {
            defaultMessage: 'This step is coming soon.',
          })}
          data-test-subj="elasticsearchHomeUploadFileAddFilePlaceholder"
        />
      ),
    },
    {
      title: i18n.translate('xpack.elasticsearchHome.uploadFileWizard.searchTitle', {
        defaultMessage: 'Search your data',
      }),
      children: (
        <WizardStepPlaceholder
          message={i18n.translate('xpack.elasticsearchHome.uploadFileWizard.searchPlaceholder', {
            defaultMessage: 'This step is coming soon.',
          })}
          data-test-subj="elasticsearchHomeUploadFileSearchPlaceholder"
        />
      ),
    },
  ];

  return (
    <WizardPage
      wizardId="uploadFile"
      title={UPLOAD_FILE_WIZARD_TITLE}
      intro={
        <EuiText color="subdued" grow={false}>
          <p>
            {i18n.translate('xpack.elasticsearchHome.uploadFileWizard.pageDescription', {
              defaultMessage:
                'Start searching quickly by uploading a file directly to an index. Elasticsearch infers the fields, so you can search without writing a mapping.',
            })}
          </p>
        </EuiText>
      }
      steps={steps}
      documentation={UPLOAD_FILE_DOCUMENTATION}
    />
  );
};
