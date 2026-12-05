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
import { GUIDED_API_WIZARD_TITLE } from './wizard_titles';

const GUIDED_API_DOCUMENTATION: readonly WizardDocumentationEntry[] = [
  {
    id: 'elasticsearchHomeGuidedApiDocsSemanticText',
    title: i18n.translate('xpack.elasticsearchHome.guidedApiWizard.docs.semanticTextTitle', {
      defaultMessage: 'Set up and configure semantic_text fields',
    }),
    description: i18n.translate(
      'xpack.elasticsearchHome.guidedApiWizard.docs.semanticTextDescription',
      {
        defaultMessage:
          'The semantic_text field type automatically generates embeddings using built-in Jina models. No additional configuration or external inference services required.',
      }
    ),
    href: (links) => links.enterpriseSearch.semanticTextFieldSetupConfiguration,
  },
  {
    id: 'elasticsearchHomeGuidedApiDocsIngest',
    title: i18n.translate('xpack.elasticsearchHome.guidedApiWizard.docs.ingestTitle', {
      defaultMessage: 'Ingest for search use cases',
    }),
    description: i18n.translate('xpack.elasticsearchHome.guidedApiWizard.docs.ingestDescription', {
      defaultMessage:
        'Your choice of ingestion method depends on where your content lives and how you need to access it. Explore the methods for ingesting data into Elasticsearch.',
    }),
    href: (links) => links.serverlessSearch.gettingStartedIngest,
  },
];

export const GuidedApiWizard = () => {
  const steps: WizardStep[] = [
    {
      title: i18n.translate('xpack.elasticsearchHome.guidedApiWizard.addDataTitle', {
        defaultMessage: 'Add data',
      }),
      children: (
        <WizardStepPlaceholder
          message={i18n.translate('xpack.elasticsearchHome.guidedApiWizard.addDataPlaceholder', {
            defaultMessage: 'This step is coming soon.',
          })}
          data-test-subj="elasticsearchHomeGuidedApiAddDataPlaceholder"
        />
      ),
    },
    {
      title: i18n.translate('xpack.elasticsearchHome.guidedApiWizard.searchTitle', {
        defaultMessage: 'Search your data',
      }),
      children: (
        <WizardStepPlaceholder
          message={i18n.translate('xpack.elasticsearchHome.guidedApiWizard.searchPlaceholder', {
            defaultMessage: 'This step is coming soon.',
          })}
          data-test-subj="elasticsearchHomeGuidedApiSearchPlaceholder"
        />
      ),
    },
  ];

  return (
    <WizardPage
      wizardId="guidedApi"
      title={GUIDED_API_WIZARD_TITLE}
      intro={
        <EuiText color="subdued" grow={false}>
          <p>
            {i18n.translate('xpack.elasticsearchHome.guidedApiWizard.pageDescription', {
              defaultMessage:
                'Start learning the Elasticsearch API by setting up an index and ingesting content. Then search using the strategies that make sense for your data.',
            })}
          </p>
        </EuiText>
      }
      steps={steps}
      documentation={GUIDED_API_DOCUMENTATION}
    />
  );
};
