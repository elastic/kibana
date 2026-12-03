/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiFlexGroup, EuiFlexItem, EuiPanel, EuiSpacer, EuiText } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { useHomeServices } from '../context';
import { WizardPage } from './wizard_page';
import type { WizardDocumentationEntry, WizardStep } from './wizard_page';
import { WizardStepPlaceholder } from './wizard_step_placeholder';
import {
  SAMPLE_APP_CLUSTER_DESCRIPTION,
  SAMPLE_APP_PROJECT_DESCRIPTION,
  SAMPLE_APP_WIZARD_TITLE,
} from './translations';

const SAMPLE_APP_FEATURES = [
  i18n.translate('xpack.elasticsearchHome.sampleAppWizard.workingAppDescription', {
    defaultMessage: 'Working app running locally in minutes',
  }),
  i18n.translate('xpack.elasticsearchHome.sampleAppWizard.exampleQueriesDescription', {
    defaultMessage: 'Example queries for various search strategies and use cases',
  }),
  i18n.translate('xpack.elasticsearchHome.sampleAppWizard.swappableDataDescription', {
    defaultMessage: 'Swappable data to customize to your needs',
  }),
];

const SAMPLE_APP_DOCUMENTATION: readonly WizardDocumentationEntry[] = [
  {
    id: 'elasticsearchHomeSampleAppDocsRepo',
    title: i18n.translate('xpack.elasticsearchHome.sampleAppWizard.docs.repoTitle', {
      defaultMessage: 'Search reference repo',
    }),
    description: i18n.translate('xpack.elasticsearchHome.sampleAppWizard.docs.repoDescription', {
      defaultMessage: 'Source for the demos on GitHub. Read it, fork it, point it at your index.',
    }),
    href: (links) => links.enterpriseSearch.searchLabsRepo,
  },
  {
    id: 'elasticsearchHomeSampleAppDocsMultimodal',
    title: i18n.translate('xpack.elasticsearchHome.sampleAppWizard.docs.multimodalTitle', {
      defaultMessage: 'Multimodal search',
    }),
    description: i18n.translate(
      'xpack.elasticsearchHome.sampleAppWizard.docs.multimodalDescription',
      { defaultMessage: 'Search images, audio, video and PDFs by meaning.' }
    ),
    href: (links) => links.enterpriseSearch.vectorSearch,
  },
  {
    id: 'elasticsearchHomeSampleAppDocsSemantic',
    title: i18n.translate('xpack.elasticsearchHome.sampleAppWizard.docs.semanticTitle', {
      defaultMessage: 'Semantic search',
    }),
    description: i18n.translate(
      'xpack.elasticsearchHome.sampleAppWizard.docs.semanticDescription',
      { defaultMessage: 'Find results by meaning with semantic_text.' }
    ),
    href: (links) => links.enterpriseSearch.semanticSearch,
  },
  {
    id: 'elasticsearchHomeSampleAppDocsHybrid',
    title: i18n.translate('xpack.elasticsearchHome.sampleAppWizard.docs.hybridTitle', {
      defaultMessage: 'Hybrid search',
    }),
    description: i18n.translate('xpack.elasticsearchHome.sampleAppWizard.docs.hybridDescription', {
      defaultMessage: 'Blend keyword and vector rankings into one result list.',
    }),
    href: (links) => links.enterpriseSearch.hybridSemanticText,
  },
];

export const SampleAppWizard = () => {
  const { docLinks } = useHomeServices();
  const elasticsearchUrl = useSnippetElasticsearchUrl();
  const [selectedDemoId, setSelectedDemoId] = useState<DemoId>('multimodal');
  const { enterpriseSearch } = docLinks.links;
  const repoUrl = enterpriseSearch.searchLabsRepo.replace(/\/$/, '');
  const selectedDemo = SAMPLE_DEMOS[selectedDemoId];
  const envSnippet = buildEnvSnippet(elasticsearchUrl);

  const steps: WizardStep[] = [
    {
      title: i18n.translate('xpack.elasticsearchHome.sampleAppWizard.pickDemoTitle', {
        defaultMessage: 'Pick a demo',
      }),
      children: (
        <WizardStepPlaceholder
          message={i18n.translate('xpack.elasticsearchHome.sampleAppWizard.pickDemoPlaceholder', {
            defaultMessage: 'This step is coming soon.',
          })}
          data-test-subj="elasticsearchHomeSampleAppPickDemoPlaceholder"
        />
      ),
    },
    {
      title: i18n.translate('xpack.elasticsearchHome.sampleAppWizard.makeItYoursTitle', {
        defaultMessage: 'Make it yours',
      }),
      children: (
        <WizardStepPlaceholder
          message={i18n.translate(
            'xpack.elasticsearchHome.sampleAppWizard.makeItYoursPlaceholder',
            {
              defaultMessage: 'This step is coming soon.',
            }
          )}
          data-test-subj="elasticsearchHomeSampleAppMakeItYoursPlaceholder"
        />
      ),
    },
  ];

  const intro = (
    <EuiFlexGroup alignItems="stretch" gutterSize="xl">
      <EuiFlexItem>
        <EuiText color="subdued" grow={false}>
          <p>
            {cloud?.isServerlessEnabled
              ? SAMPLE_APP_PROJECT_DESCRIPTION
              : SAMPLE_APP_CLUSTER_DESCRIPTION}
          </p>
        </EuiText>
        <EuiSpacer size="m" />
        <EuiText size="s">
          <ul>
            {SAMPLE_APP_FEATURES.map((feature) => (
              <li key={feature}>{feature}</li>
            ))}
          </ul>
        </EuiText>
      </EuiFlexItem>
      <EuiFlexItem>
        <EuiPanel
          color="subdued"
          hasShadow={false}
          paddingSize="m"
          data-test-subj="elasticsearchHomeSampleAppScreenshot"
        >
          <EuiText size="s" color="subdued">
            <p>
              {i18n.translate('xpack.elasticsearchHome.sampleAppWizard.screenshotPlaceholder', {
                defaultMessage: 'Screenshot coming soon',
              })}
            </p>
          </EuiText>
        </EuiPanel>
      </EuiFlexItem>
    </EuiFlexGroup>
  );

  return (
    <WizardPage
      wizardId="sampleApp"
      title={SAMPLE_APP_WIZARD_TITLE}
      intro={intro}
      steps={steps}
      documentation={SAMPLE_APP_DOCUMENTATION}
    />
  );
};
