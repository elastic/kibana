/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import type { WizardDocumentationEntry } from '../wizard_page';
import { REFERENCE_APP_REPO_URL } from '../constants';

export const REFERENCE_APP_DOCUMENTATION: readonly WizardDocumentationEntry[] = [
  {
    id: 'elasticsearchHomeReferenceAppDocsRepo',
    title: i18n.translate('xpack.elasticsearchHome.referenceAppWizard.docs.repoTitle', {
      defaultMessage: 'Search reference repo',
    }),
    description: i18n.translate('xpack.elasticsearchHome.referenceAppWizard.docs.repoDescription', {
      defaultMessage: 'Source for the demos on GitHub. Read it, fork it, point it at your index.',
    }),
    href: () => REFERENCE_APP_REPO_URL,
  },
  {
    id: 'elasticsearchHomeReferenceAppDocsMultimodal',
    title: i18n.translate('xpack.elasticsearchHome.referenceAppWizard.docs.multimodalTitle', {
      defaultMessage: 'Multimodal search',
    }),
    description: i18n.translate(
      'xpack.elasticsearchHome.referenceAppWizard.docs.multimodalDescription',
      { defaultMessage: 'Search images, audio, video and PDFs by meaning.' }
    ),
    href: (links) => links.enterpriseSearch.vectorSearch,
  },
  {
    id: 'elasticsearchHomeReferenceAppDocsSemantic',
    title: i18n.translate('xpack.elasticsearchHome.referenceAppWizard.docs.semanticTitle', {
      defaultMessage: 'Semantic search',
    }),
    description: i18n.translate(
      'xpack.elasticsearchHome.referenceAppWizard.docs.semanticDescription',
      { defaultMessage: 'Find results by meaning with semantic_text.' }
    ),
    href: (links) => links.enterpriseSearch.semanticSearch,
  },
  {
    id: 'elasticsearchHomeReferenceAppDocsHybrid',
    title: i18n.translate('xpack.elasticsearchHome.referenceAppWizard.docs.hybridTitle', {
      defaultMessage: 'Hybrid search',
    }),
    description: i18n.translate(
      'xpack.elasticsearchHome.referenceAppWizard.docs.hybridDescription',
      { defaultMessage: 'Blend keyword and vector rankings into one result list.' }
    ),
    href: (links) => links.enterpriseSearch.hybridSemanticText,
  },
];
