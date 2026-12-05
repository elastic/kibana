/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import { HOME_PATHS } from '../../common/constants';
import type { WizardDocumentationEntry, WizardHomeCard } from './types';

export const UPLOAD_FILE_HOME_CARD: WizardHomeCard = {
  key: 'uploadFile',
  path: HOME_PATHS.uploadFile,
  title: i18n.translate('xpack.elasticsearchHome.wizards.uploadFile.title', {
    defaultMessage: 'Upload a file',
  }),
  getDescription: () =>
    i18n.translate('xpack.elasticsearchHome.integratedHome.wizardCards.uploadFile', {
      defaultMessage: 'Start searching quickly by uploading a file directly to an index.',
    }),
};

export const UPLOAD_FILE_DOCUMENTATION: readonly WizardDocumentationEntry[] = [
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
